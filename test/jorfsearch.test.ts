import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import axios, { AxiosError } from "axios";
import type { InternalAxiosRequestConfig } from "axios";

process.env.NODE_ENV = "development";
process.env.TELEGRAM_BOT_NAME ??= "joel_test_bot";
process.env.WHATSAPP_BOT_PHONE_NUMBER ??= "33000000000";
process.env.TCHAP_BOT_USERNAME ??= "joel:tchap.example";
process.env.SIGNAL_CONTACT_LINK = "https://signal.me/#eu/abc-DEF_123";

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

describe("follow pages", () => {
  const pageOf = async (path: string) => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    return res.text();
  };

  test("type the message where the app allows it", async () => {
    answer = { status: 200, data: [{ prenom: "Zoé", nom: "D'Arc" }] };
    const html = await pageOf("/?name=zo%C3%A9%20d'arc");
    assert.match(html, /<h1>Zoé D'Arc<\/h1>/);
    assert.match(html, /<code id="message">Rechercher Zoé D'Arc<\/code>/);
    assert.ok(
      html.includes(
        'href="https://wa.me/33000000000?text=Bonjour%20JOEL!%20Rechercher%20Zo%C3%A9%20D&#39;Arc"',
      ),
    );
    assert.ok(
      html.includes(
        'href="https://www.tchap.gouv.fr/#/user/@joel:tchap.example" target="_blank"',
      ),
    );
  });

  test("open Signal without the message", async () => {
    answer = { status: 200, data: [{ prenom: "Jean", nom: "Dupont" }] };
    const html = await pageOf("/?name=Jean%20Dupont");
    assert.match(
      html,
      /href="https:\/\/signal\.me\/#eu\/abc-DEF_123" target="_blank" rel="noopener" data-copy/,
    );
    assert.match(html, /Sur Signal, Tchap\s+et Matrix/);
    assert.match(html, /dans un sondage/);
    const res = await fetch(`${base}/signal`, { redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(
      res.headers.get("location"),
      "https://signal.me/#eu/abc-DEF_123",
    );
  });

  test("show the French label of a function", async () => {
    answer = { status: 200, data: [{ prenom: "A", nom: "B" }] };
    const html = await pageOf("/?function_tag=cabinet_ministeriel");
    assert.match(html, /<h1>Cabinet ministériel<\/h1>/);
    assert.match(html, />RechercherF cabinet_ministeriel</);
  });

  test("refuse a function that the bot does not know", async () => {
    answer = { status: 200, data: [{ prenom: "A", nom: "B" }] };
    const res = await fetch(`${base}/?function_tag=grade`);
    assert.equal(res.status, 404);
    assert.match(await res.text(), /href="\/whatsapp"/);
  });

  test("escape names that come from JORFSearch", async () => {
    answer = { status: 200, data: [{ name: '<b>"R&D"</b>', id: "Q42" }] };
    const html = await pageOf("/?organisation_id=q42");
    assert.match(html, /<h1>&lt;b&gt;"R&amp;D"&lt;\/b&gt;<\/h1>/);
    assert.doesNotMatch(html, /<b>/);
  });

  test("answer 404 for a person who is not cited", async () => {
    answer = { status: 200, data: [] };
    const res = await fetch(`${base}/?name=Personne%20Inconnue`);
    assert.equal(res.status, 404);
    assert.match(await res.text(), /Aucune publication trouvée/);
  });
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
