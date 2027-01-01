import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { processImageFile } from "../services/processor.js";

const root = path.resolve(process.cwd(), "../test_data/case-study-1");
const files = (await fs.readdir(root)).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();
assert.equal(files.length, 262, `Expected 262 source images, found ${files.length}`);

const allowed = new Set(["SUCCESS", "PARTIAL_PARCEL", "NO_PARCEL", "MULTIPLE_PARCELS", "BLOCKED_LABEL", "UNREADABLE_LABEL", "ERROR"]);
const counts: Record<string, number> = {};
const failures: Array<{ file: string; error: string }> = [];
const durations: number[] = [];
const concurrency = Math.max(1, Math.min(2, Number(process.env.DATASET_WORKERS ?? 2)));
let nextIndex = 0;
let completed = 0;
const started = performance.now();

async function worker(): Promise<void> {
  while (true) {
    const index = nextIndex++;
    if (index >= files.length) return;
    const name = files[index]!;
    const imageStarted = performance.now();
    try {
      const outcome = await processImageFile(path.join(root, name));
      assert.ok(allowed.has(outcome.status), `Unexpected status ${outcome.status} for ${name}`);
      counts[outcome.status] = (counts[outcome.status] ?? 0) + 1;
    } catch (error) {
      failures.push({ file: name, error: error instanceof Error ? error.message : String(error) });
    } finally {
      durations.push(performance.now() - imageStarted);
      completed += 1;
      if (completed % 10 === 0 || completed === files.length) {
        console.log(`Processed ${completed}/262 in ${((performance.now() - started) / 1000).toFixed(1)}s`);
      }
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));
const elapsedSeconds = (performance.now() - started) / 1000;
const averageSeconds = durations.reduce((sum, value) => sum + value, 0) / Math.max(1, durations.length) / 1000;
console.log("262-image status distribution:", counts);
console.log(`Dataset duration: ${elapsedSeconds.toFixed(1)}s; average/image: ${averageSeconds.toFixed(2)}s; workers: ${concurrency}`);
if (failures.length) {
  console.error("Dataset failures:", failures);
  assert.equal(failures.length, 0, `${failures.length} dataset images failed processing`);
}
assert.equal(completed, 262, `Expected 262 completed images, got ${completed}`);
