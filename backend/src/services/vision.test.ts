import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { analyzeScene } from "./vision.js";

const fixtureDir = path.resolve(process.cwd(), "../test_data/case-study-1");

async function fixture(name: string): Promise<string> {
  const filePath = path.join(fixtureDir, name);
  await fs.access(filePath);
  return filePath;
}

test("vision integration: no-shipment fixture is not accepted as a parcel", async () => {
  const result = await analyzeScene(await fixture("No Shipment ccaptured_png.rf.7xveM0Q6aPacgoxworum.png"));
  assert.equal(result.flag, "NO_PARCEL", JSON.stringify(result));
  assert.equal(result.parcelCount, 0);
});

test("vision integration: multi-shipment fixture is never accepted as a clean single parcel", async () => {
  const result = await analyzeScene(await fixture("Multiple shipment packets in single sorter images_png.rf.CItY4df8qqgsLt5AchtU.png"));
  assert.notEqual(result.flag, "OK", JSON.stringify(result));
  assert.ok(["MULTIPLE_PARCELS", "PARTIAL_PARCEL", "UNREADABLE_LABEL"].includes(result.flag));
});

test("vision integration: rotated, blurred, and cropped parcel images return a supported review state", async () => {
  const source = await fixture("Half shipment captured_png.rf.WNrelVB6aeQO3rpN0eiY.png");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-vision-"));
  try {
    const original = await fs.readFile(source);
    const variants = [
      sharp(original).rotate(90).jpeg().toBuffer(),
      sharp(original).blur(2).jpeg().toBuffer(),
      sharp(original).extract({ left: 0, top: 0, width: 400, height: 400 }).jpeg().toBuffer(),
    ];
    for (const [index, bufferPromise] of variants.entries()) {
      const output = path.join(dir, `variant-${index}.jpg`);
      await fs.writeFile(output, await bufferPromise);
      const result = await analyzeScene(output);
      assert.ok(["OK", "PARTIAL_PARCEL", "NO_PARCEL", "MULTIPLE_PARCELS", "UNREADABLE_LABEL"].includes(result.flag));
      assert.ok(Number.isFinite(result.parcelCoverage));
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("vision integration: corrupt image is rejected by image decoder", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-vision-invalid-"));
  const output = path.join(dir, "corrupt.jpg");
  try {
    await fs.writeFile(output, Buffer.from("not-an-image"));
    await assert.rejects(() => analyzeScene(output));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("vision integration: half-parcel fixture is classified exactly as PARTIAL_PARCEL", async () => {
  const result = await analyzeScene(await fixture("Half shipment captured_png.rf.WNrelVB6aeQO3rpN0eiY.png"));
  assert.equal(result.flag, "PARTIAL_PARCEL", JSON.stringify(result));
});
