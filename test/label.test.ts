import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { fitLabel } from "../label.ts";

describe("fitLabel", () => {
  test("keeps a short label at full size", () => {
    assert.deepEqual(fitLabel("Jeanne Martin", 960), {
      text: "Jeanne Martin",
      fontSize: 40,
    });
  });

  test("shrinks a long label without cutting it", () => {
    const label = "Régie autonome des transports parisiens (RATP)";
    const { text, fontSize } = fitLabel(label, 960);
    assert.equal(text, label);
    assert.ok(fontSize < 40 && fontSize >= 16);
  });

  test("shortens a label that cannot fit at the smallest size", () => {
    const { text, fontSize } = fitLabel("a".repeat(300), 960);
    assert.ok(text.endsWith("…"));
    assert.ok(text.length < 100);
    assert.equal(fontSize, 16);
  });
});
