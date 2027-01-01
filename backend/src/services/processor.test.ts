import test from "node:test";
import assert from "node:assert/strict";
import { ImageStatus } from "@prisma/client";
import { classifyExtraction } from "./processor.js";
import { emptyFields } from "./parser.js";

const visibleParcel = { flag: "OK" as const, parcelCount: 1, parcelCoverage: 0.2, notes: "Single parcel detected" };

test("processor returns dedicated BLOCKED_LABEL when a visible parcel has no fields and low OCR confidence", () => {
  const result = classifyExtraction(visibleParcel, emptyFields(), 12, "");
  assert.equal(result.status, ImageStatus.BLOCKED_LABEL);
  assert.match(result.message ?? "", /label could not be read cleanly/i);
});

test("processor returns dedicated UNREADABLE_LABEL when parcel label OCR is not readable", () => {
  const result = classifyExtraction(visibleParcel, emptyFields(), 72, "some partial text");
  assert.equal(result.status, ImageStatus.UNREADABLE_LABEL);
  assert.match(result.message ?? "", /tracking\/AWB number could not be read/i);
});

test("processor preserves exact PARTIAL_PARCEL status and extracted fields", () => {
  const fields = { ...emptyFields(), weight: "0.5 kg" };
  const result = classifyExtraction(
    { ...visibleParcel, flag: "PARTIAL_PARCEL", notes: "Parcel cut off" },
    fields, 80, "Weight 0.5 kg",
  );
  assert.equal(result.status, ImageStatus.PARTIAL_PARCEL);
  assert.equal(result.fields.weight, "0.5 kg");
});

test("processor preserves exact SUCCESS status and all extracted shipment fields", () => {
  const fields = { awbNumber: "123456789012", weight: "2 kg", length: "30 cm", breadth: "20 cm", height: "10 cm" };
  const result = classifyExtraction(visibleParcel, fields, 96, "AWB: 123456789012");
  assert.equal(result.status, ImageStatus.SUCCESS);
  assert.deepEqual(result.fields, fields);
  assert.equal(result.confidence, 96);
  assert.equal(result.message, null);
});

test("processor preserves exact NO_PARCEL status and scene message", () => {
  const result = classifyExtraction(
    { flag: "NO_PARCEL", parcelCount: 0, parcelCoverage: 0, notes: "No parcel-sized object detected" },
    emptyFields(), 0, "",
  );
  assert.equal(result.status, ImageStatus.NO_PARCEL);
  assert.equal(result.message, "No parcel-sized object detected");
});

test("processor preserves exact MULTIPLE_PARCELS status and scene message", () => {
  const result = classifyExtraction(
    { flag: "MULTIPLE_PARCELS", parcelCount: 2, parcelCoverage: 0.4, notes: "2 parcel-like objects detected" },
    emptyFields(), 80, "",
  );
  assert.equal(result.status, ImageStatus.MULTIPLE_PARCELS);
  assert.equal(result.message, "2 parcel-like objects detected");
});
