import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  escapeHtmlAttr,
  escapeHtmlText,
  escapeXml,
} from "../escape.ts";

describe("escapeXml", () => {
  test("encodes a bare ampersand", () => {
    // A name containing "&" made the SVG overlay malformed and the request
    // failed with a 500.
    assert.equal(escapeXml("Jean & Dupont"), "Jean &amp; Dupont");
  });

  test("prevents closing the text element", () => {
    assert.equal(escapeXml("a</text><b"), "a&lt;/text&gt;&lt;b");
  });

  test("encodes both quote characters", () => {
    assert.equal(escapeXml(`d"Arc d'Arc`), "d&quot;Arc d&apos;Arc");
  });

  test("leaves accented characters untouched", () => {
    assert.equal(escapeXml("Élisabeth Borne"), "Élisabeth Borne");
  });
});

describe("escapeHtmlText", () => {
  test("encodes markup delimiters", () => {
    assert.equal(escapeHtmlText("<img src=x>"), "&lt;img src=x&gt;");
  });

  test("encodes the ampersand first so entities are not doubled", () => {
    assert.equal(escapeHtmlText("&lt;"), "&amp;lt;");
  });
});

describe("escapeHtmlAttr", () => {
  test("encodes quotes so a value cannot escape its attribute", () => {
    assert.equal(
      escapeHtmlAttr(`" onerror="alert(1)`),
      "&quot; onerror=&quot;alert(1)",
    );
  });
});
