import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { processImageFile } from "../services/processor.js";
import { shutdownOcrWorkers } from "../services/ocr.js";

const root = path.resolve(process.cwd(), "../test_data/case-study-1");
const files = (await fs.readdir(root)).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();
assert.equal(files.length, 262, `Expected 262 source images, found ${files.length}`);

const shardCount = Number(process.env.DATASET_SHARD_COUNT ?? 1);
const shardIndex = Number(process.env.DATASET_SHARD_INDEX ?? 1);
assert.ok(Number.isInteger(shardCount) && shardCount >= 1 && shardCount <= 262, "DATASET_SHARD_COUNT must be an integer between 1 and 262");
assert.ok(Number.isInteger(shardIndex) && shardIndex >= 1 && shardIndex <= shardCount, "DATASET_SHARD_INDEX must be between 1 and DATASET_SHARD_COUNT");

const shardFiles = files.filter((_, index) => index % shardCount === shardIndex - 1);
assert.ok(shardFiles.length > 0, `Shard ${shardIndex}/${shardCount} unexpectedly has no images`);
const allowed = new Set(["SUCCESS", "PARTIAL_PARCEL", "NO_PARCEL", "MULTIPLE_PARCELS", "BLOCKED_LABEL", "UNREADABLE_LABEL", "ERROR"]);\nconst overlayExpectations: Record<string, (outcome: Awaited<ReturnType<typeof processImageFile>>) => void> = {\n  "Dimensions has no LBH words_Dimensions in mm_png.rf.A6aDdlLgyOHHCkLnmfAP.png": (outcome) => { assert.ok(outcome.fields.awbNumber); assert.ok(outcome.fields.length && outcome.fields.breadth && outcome.fields.height); },\n  "Test in red color_png.rf.mhBudpH2mZ2NBKAb8Siv.png": (outcome) => { assert.equal(outcome.fields.awbNumber, "77846471776"); assert.deepEqual([outcome.fields.length, outcome.fields.breadth, outcome.fields.height], ["23.2 cm", "11.9 cm", "12 cm"]); },\n  "Shipment showing LBH values as 00_png.rf.RjUz8FS62U9fGgE7Kt4s.png": (outcome) => { assert.equal(outcome.fields.awbNumber, null, "alphabetic OCR noise must not be exported as an AWB"); },\n  "Half shipment captured_png.rf.WNrelVB6aeQO3rpN0eiY.png": (outcome) => { assert.equal(outcome.status, "PARTIAL_PARCEL"); },\n};
const counts: Record<string, number> = {};
const failures: Array<{ file: string; error: string }> = [];
const durations: number[] = [];
const configuredWorkers = Number(process.env.DATASET_WORKERS ?? 2);
const concurrency = Number.isFinite(configuredWorkers) ? Math.max(1, Math.min(2, Math.floor(configuredWorkers))) : 2;
let nextIndex = 0;
let completed = 0;
const started = performance.now();

console.log(`Starting dataset shard ${shardIndex}/${shardCount}: ${shardFiles.length} of 262 images, ${concurrency} workers`);

async function worker(): Promise<void> {
  while (true) {
    const index = nextIndex++;
    if (index >= shardFiles.length) return;
    const name = shardFiles[index]!;
    const imageStarted = performance.now();
    try {
      const outcome = await processImageFile(path.join(root, name));
      assert.ok(allowed.has(outcome.status), `Unexpected status ${outcome.status} for ${name}`);
      counts[outcome.status] = (counts[outcome.status] ?? 0) + 1;\n      overlayExpectations[name]?.(outcome);
    } catch (error) {
      failures.push({ file: name, error: error instanceof Error ? error.message : String(error) });
    } finally {
      durations.push(performance.now() - imageStarted);
      completed += 1;
      if (completed % 5 === 0 || completed === shardFiles.length) {
        console.log(`Shard ${shardIndex}/${shardCount}: processed ${completed}/${shardFiles.length} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
      }
    }
  }
}

try {
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
} finally {
  // Tesseract workers keep Node's event loop alive unless explicitly terminated.
  await shutdownOcrWorkers();
}

const elapsedSeconds = (performance.now() - started) / 1000;
const averageSeconds = durations.reduce((sum, value) => sum + value, 0) / Math.max(1, durations.length) / 1000;
console.log(`Shard ${shardIndex}/${shardCount} status distribution:`, counts);
console.log(`Shard duration: ${elapsedSeconds.toFixed(1)}s; average/image: ${averageSeconds.toFixed(2)}s; workers: ${concurrency}`);
if (failures.length) {
  console.error("Dataset failures:", failures);
  assert.equal(failures.length, 0, `${failures.length} images failed in shard ${shardIndex}/${shardCount}`);
}
assert.equal(completed, shardFiles.length, `Expected ${shardFiles.length} completed images in shard ${shardIndex}/${shardCount}, got ${completed}`);
