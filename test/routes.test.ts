import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import sharp from "sharp";

process.env.NODE_ENV = "development";
process.env.TELEGRAM_BOT_NAME ??= "joel_test_bot";
process.env.WHATSAPP_BOT_PHONE_NUMBER ??= "33000000000";
process.env.SIGNAL_CONTACT_LINK = "https://signal.example/#eu/abc";

const { app } = await import("../app.ts");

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

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
});

describe("input validation", () => {
  const rejected: [string, string][] = [
    ["markup in a name", "/qrcode?name=%3Cimg%20src%3Dx%3E%20Dupont"],
    ["markup in an unverified name", "/qrcode?name=%3Cb%3E%20Dupont&verify="],
    [
      "markup in an unverified tag",
      "/qrcode?function_tag=%3Cb%3E&verify=false",
    ],
    ["a name of one word", "/qrcode?name=Dupont"],
    ["an over-long name", `/qrcode?name=Jean%20${"a".repeat(300)}`],
    ["a malformed wikidata id", "/?organisation_id=Q1%3B%20DROP"],
    ["path traversal in a tag", "/?function_tag=..%2F..%2Fetc%2Fpasswd"],
    ["a tag with a query separator", "/?function_tag=ministre%3Fx%3D1"],
    ["a repeated name", "/?name=Dupont&name=Jean"],
  ];

  for (const [label, path] of rejected) {
    test(`rejects ${label}`, async () => {
      const res = await fetch(base + path);
      assert.equal(res.status, 400);
    });
  }

  test("does not echo the submitted value back", async () => {
    const marker = "ZZmarkerZZ";
    const res = await fetch(base + `/qrcode?name=%3C${marker}%3E%20Dupont`);
    assert.ok(!(await res.text()).includes(marker));
  });
});

describe("static files", () => {
  for (const file of [
    "server.ts",
    "app.ts",
    "package.json",
    "page.ts",
    "assets/../app.ts",
    "assets/%2e%2e/app.ts",
    "frame.png",
    "fontconfig.conf",
  ]) {
    test(`does not serve ${file}`, async () => {
      assert.equal((await fetch(`${base}/${file}`)).status, 404);
    });
  }

  for (const file of [
    "assets/page.css",
    "assets/page.js",
    "assets/tchap.svg",
    "assets/signal.svg",
    "favicon-32x32.png",
  ]) {
    test(`serves ${file}`, async () => {
      assert.equal((await fetch(`${base}/${file}`)).status, 200);
    });
  }
});

describe("security headers", () => {
  test("are set on every response", async () => {
    const { headers } = await fetch(base + "/status");
    assert.match(
      headers.get("content-security-policy") ?? "",
      /frame-ancestors 'none'/,
    );
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.equal(headers.get("x-frame-options"), "DENY");
    assert.equal(headers.get("x-powered-by"), null);
  });
});

describe("QR code generation", () => {
  const url = "/qrcode?name=Jean%20Dupont&verify=false";

  test("returns an image for a valid name", async () => {
    const res = await fetch(base + url);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
  });

  test("accepts a name with parentheses", async () => {
    const res = await fetch(
      base + "/qrcode?name=Jeanne%20Martin%20(Dupont)&verify=false",
    );
    assert.equal(res.status, 200);
  });

  test("answers 503 above the concurrency cap, then recovers", async () => {
    const statuses = await Promise.all(
      Array.from({ length: 30 }, async () => {
        const res = await fetch(base + url);
        await res.arrayBuffer();
        return res.status;
      }),
    );
    assert.ok(statuses.includes(200));
    assert.ok(statuses.includes(503));
    assert.ok(statuses.every((s) => s === 200 || s === 503));
    assert.equal((await fetch(base + url)).status, 200);
  });
});

describe("QR code dimensions", () => {
  const widthOf = async (path: string) => {
    const res = await fetch(base + path);
    assert.equal(res.status, 200);
    return (await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width;
  };
  const unframed = "/qrcode?function_tag=ministre&verify=false&frame=false";

  test("follows the requested size", async () => {
    assert.equal(await widthOf(`${unframed}&size=300`), 300);
  });

  test("caps an oversized request", async () => {
    assert.equal(await widthOf(`${unframed}&size=100000`), 1000);
  });

  test("keeps the framed QR code inside its frame", async () => {
    const res = await fetch(
      base + "/qrcode?function_tag=ministre&verify=false",
    );
    const { data, info } = await sharp(Buffer.from(await res.arrayBuffer()))
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // The bottom-left finder pattern is a solid dark bar, 7 modules wide.
    const isDark = (x: number, y: number) =>
      data[(y * info.width + x) * info.channels] < 60;
    const left = Math.round((info.width - 500) / 2);
    const bottom = Math.round(info.height * 0.45) + 500;
    let darkRows = 0;
    for (let y = bottom - 60; y < bottom; y++)
      if (isDark(left + 60, y)) darkRows++;
    assert.ok(darkRows > 5);
    assert.ok(bottom < info.height);
  });
});

describe("organisation parameter", () => {
  for (const key of ["organisation_id", "organisation"]) {
    test(`validates ${key}`, async () => {
      const res = await fetch(base + `/?${key}=nope`);
      assert.equal(res.status, 400);
      assert.match(await res.text(), /Ce lien ne fonctionne pas/);
    });
  }
});

describe("Signal with an invalid contact link", () => {
  test("is not offered", async () => {
    const html = await (await fetch(base + "/nowhere")).text();
    assert.match(html, /href="\/whatsapp"/);
    assert.doesNotMatch(html, /href="\/signal"/);
  });

  test("redirects to the main site", async () => {
    const res = await fetch(base + "/signal", { redirect: "manual" });
    assert.equal(res.headers.get("location"), "https://www.joel-officiel.fr");
  });
});

describe("error pages", () => {
  test("are written in French for people, with a status for programs", async () => {
    for (const [path, status, text] of [
      ["/?name=Dupont", 400, "Ce lien ne fonctionne pas"],
      ["/?name=Jean%20Dupont&function_tag=consul", 400, "Ce lien"],
      ["/nowhere", 404, "Page introuvable"],
    ] as const) {
      const res = await fetch(base + path);
      assert.equal(res.status, status);
      assert.match(res.headers.get("content-type") ?? "", /text\/html/);
      assert.ok((await res.text()).includes(text));
    }
  });

  test("send a visitor without a follow to the main site", async () => {
    const res = await fetch(base + "/", { redirect: "manual" });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "https://www.joel-officiel.fr");
  });
});
