import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { runInNewContext } from "node:vm";

process.env.NODE_ENV = "development";
process.env.TELEGRAM_BOT_NAME ??= "joel_test_bot";
process.env.UMAMI_HOST = "umami.example";
process.env.UMAMI_ID = "site-id";

const { app } = await import("../app.ts");

describe("page statistics", () => {
  let server: Server;
  let base: string;

  before(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });
  after(() => server.close());

  test("use the configured server, and no other", async () => {
    const res = await fetch(`${base}/nowhere`);
    const html = await res.text();
    const policy = res.headers.get("content-security-policy") ?? "";

    assert.match(policy, /script-src 'self' https:\/\/umami\.example;/);
    assert.match(policy, /connect-src 'self' https:\/\/umami\.example$/);
    assert.match(html, /src="https:\/\/umami\.example\/script\.js"/);
    assert.match(html, /data-website-id="site-id"/);
    assert.ok(
      html.indexOf("/assets/stats.js") < html.indexOf("umami.example/script"),
    );
  });

  test("never contain the name of the person", async () => {
    const code = await readFile(
      new URL("../assets/stats.js", import.meta.url),
      "utf8",
    );
    const send = (referrer?: string) =>
      runInNewContext(
        `${code}; JSON.stringify(removePersonalData("event", payload))`,
        {
          URL,
          location: { pathname: "/" },
          payload: {
            website: "site-id",
            url: "https://links.example/?name=Jeanne%20Martin",
            title: "Suivre Jeanne Martin | JOEL",
            referrer,
          },
        },
      ) as string;

    for (const referrer of [
      undefined,
      "/?name=Jeanne%20Martin",
      "https://search.example/find?q=Jeanne+Martin",
    ])
      assert.doesNotMatch(send(referrer), /Jeanne/);
    assert.match(
      send("https://search.example/find?q=x"),
      /"https:\/\/search\.example"/,
    );
  });
});
