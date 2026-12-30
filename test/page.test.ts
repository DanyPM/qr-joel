import assert from "node:assert/strict";
import test from "node:test";

process.env.NODE_ENV = "development";

const { renderFollowPage } = await import("../page.ts");

test("a follow page without Signal does not mention it", () => {
  const html = renderFollowPage({
    type: "people",
    label: "Jean Dupont",
    message: "Rechercher Jean Dupont",
    apps: [
      { name: "Tchap", url: "https://tchap.example/", prefilled: false },
      { name: "WhatsApp", url: "https://wa.example/", prefilled: true },
    ],
    pageUrl: "https://links.example/?name=Jean%20Dupont",
    qrPath: "/qrcode?name=Jean%20Dupont",
  });
  assert.doesNotMatch(html, /Signal/i);
  assert.match(html, /en réaction sous le message/);
});
