import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import axios, { AxiosError } from "axios";
import type { InternalAxiosRequestConfig } from "axios";

process.env.NODE_ENV = "development";
process.env.TELEGRAM_BOT_NAME ??= "joel_test_bot";

let calls: string[] = [];
let answer: { status: number; data: unknown } = { status: 200, data: [] };

// The JORFSearch client copies the axios defaults when it is loaded.
axios.defaults.adapter = (config: InternalAxiosRequestConfig) => {
  calls.push(config.url ?? "");
  const response = {
    ...answer,
    statusText: "",
    headers: {},
    config,
    request: {},
  };
  return answer.status === 200
    ? Promise.resolve(response)
    : Promise.reject(new AxiosError("failed", undefined, config, {}, response));
};

const { app } = await import("../app.ts");
const { callJORFSearchPeople, callJORFSearchTag } =
  await import("../JORFSearch.utils.ts");

let server: Server;
let base: string;

before(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      resolve();
    });
  });
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  calls = [];
});

// The circuit breaker is shared by the whole file, so the outage test that
// opens it comes last.
describe("JORFSearch lookups", () => {
  test("ask once for simultaneous and repeated requests", async () => {
    answer = { status: 200, data: [{ prenom: "Jeanne", nom: "Martin" }] };
    await Promise.all(
      Array.from({ length: 20 }, () => callJORFSearchPeople("jeanne martin")),
    );
    assert.deepEqual(await callJORFSearchPeople("Jeanne MARTIN"), [
      { prenom: "Jeanne", nom: "Martin" },
    ]);
    assert.equal(calls.length, 1);
  });

  test("keep only the name of the first person", async () => {
    answer = {
      status: 200,
      data: [{ nom: "x" }, { prenom: "A", nom: "B", grade: "C" }, {}],
    };
    assert.deepEqual(await callJORFSearchTag("prefet"), [
      { prenom: "A", nom: "B" },
    ]);
  });

  test("read a 404 as an empty result", async () => {
    answer = { status: 404, data: "" };
    assert.deepEqual(await callJORFSearchTag("unknown"), []);
    assert.equal(calls.length, 1);
  });

  test("do not remember an outage as an empty result", async () => {
    answer = { status: 500, data: "" };
    await assert.rejects(callJORFSearchPeople("Paul Durand"));
    assert.equal(calls.length, 2);

    answer = { status: 200, data: [{ prenom: "Paul", nom: "Durand" }] };
    assert.equal((await callJORFSearchPeople("Paul Durand")).length, 1);
  });

  test("answer 503 during an outage, then stop calling", async () => {
    answer = { status: 400, data: "" };
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${base}/?name=Nom%20Inconnu${String(i)}`);
      assert.equal(res.status, 503);
      assert.equal(res.headers.get("retry-after"), "60");
    }
    assert.equal(calls.length, 5);

    const res = await fetch(`${base}/qrcode?name=Autre%20Nom`);
    assert.equal(res.status, 503);
    assert.equal(calls.length, 5);

    const cached = await fetch(`${base}/?name=Jeanne%20Martin`);
    assert.equal(cached.status, 200);
  });
});
