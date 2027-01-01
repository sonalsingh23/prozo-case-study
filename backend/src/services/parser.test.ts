import test from "node:test";
import assert from "node:assert/strict";
import { parseShipmentText, pickBestFields } from "./parser.js";

test("extracts labeled AWB, weight and dimensions from one OCR pass", () => {
  const fields = parseShipmentText("AWB: 123456789012\nWeight: 2 kg\nDimensions: L x B x H 10 x 20 x 30 cm");
  assert.equal(fields.awbNumber, "123456789012");
  assert.equal(fields.weight, "2 kg");
  assert.equal(fields.length, "10 cm");
  assert.equal(fields.breadth, "20 cm");
  assert.equal(fields.height, "30 cm");
});

test("does not combine shipment fields from separate OCR passes", () => {
  const fields = pickBestFields([
    "AWB: 123456789012",
    "Weight: 2 kg\nDimensions: L x B x H 10 x 20 x 30 cm",
  ]);
  assert.equal(fields.awbNumber, "123456789012");
  assert.equal(fields.weight, null);
  assert.equal(fields.length, null);
  assert.equal(fields.breadth, null);
  assert.equal(fields.height, null);
});
