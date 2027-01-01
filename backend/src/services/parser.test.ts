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
  const fields = pickBestFields(["AWB: 123456789012", "Weight: 2 kg\nDimensions: L x B x H 10 x 20 x 30 cm"]);
  assert.equal(fields.awbNumber, "123456789012");
  assert.equal(fields.weight, null);
  assert.equal(fields.length, null);
  assert.equal(fields.breadth, null);
  assert.equal(fields.height, null);
});

test("parses concatenated L-H-W overlay dimensions in millimetres", () => {
  const fields = parseShipmentText("AWB: 123456789012\nL0318XH0044XW0314 mm");
  assert.equal(fields.length, "318 mm");
  assert.equal(fields.breadth, "314 mm");
  assert.equal(fields.height, "44 mm");
});

test("parses explicit L x B x H dimensions in millimetres", () => {
  const fields = parseShipmentText("AWB: 123456789012\nDimension (LxBxH): 318 x 314 x 44 mm");
  assert.equal(fields.length, "318 mm");
  assert.equal(fields.breadth, "314 mm");
  assert.equal(fields.height, "44 mm");
});

test("parses explicit L x B x H dimensions in centimetres", () => {
  const fields = parseShipmentText("AWB: 123456789012\nL x B x H: 31.8 x 31.4 x 4.4 cm");
  assert.equal(fields.length, "31.8 cm");
  assert.equal(fields.breadth, "31.4 cm");
  assert.equal(fields.height, "4.4 cm");
});

test("rejects alphabetic OCR hallucinations as AWB values", () => {
  const fields = parseShipmentText("AWB: FROCEOOTENID\\nWeight: 0.45 kg");
  assert.equal(fields.awbNumber, null);
  assert.equal(fields.weight, "0.45 kg");
});

test("parses courier overlay dimensions when the label uses compact L-H-W notation", () => {
  const fields = parseShipmentText("Tracking No: 31049516469061\\nL038XH0044XW0314 mm");
  assert.equal(fields.awbNumber, "31049516469061");
  assert.equal(fields.length, "38 mm");
  assert.equal(fields.breadth, "314 mm");
  assert.equal(fields.height, "44 mm");
});

test("parses red and green overlay text without changing shipment values", () => {
  const fields = parseShipmentText("AWB: 77846471776\\nActual Weight: 0.45 kg\\nDimensions: 23.2 x 11.9 x 12 cm");
  assert.deepEqual(fields, {
    awbNumber: "77846471776", weight: "0.45 kg",
    length: "23.2 cm", breadth: "11.9 cm", height: "12 cm",
  });
});
