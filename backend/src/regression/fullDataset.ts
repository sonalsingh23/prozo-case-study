import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { processImageFile } from "../services/processor.js";

const root = path.resolve(process.cwd(), "../test_data/case-study-1");
const files = (await fs.readdir(root)).filter((name) => /\.(jpe?g|png)$/i.test(name)).sort();
assert.equal(files.length, 262, `Expected 262 source images, found ${files.length}`);
const allowed = new Set(["SUCCESS", "PARTIAL_PARCEL", "NO_PARCEL", "MULTIPLE_PARCELS", "BLOCKED_LABEL", "UNREADABLE_LABEL", "ERROR"]);
const counts: Record<string, number> = {};
for (let index = 0; index < files.length; index += 1) {
  const name = files[index]!;
  const outcome = await processImageFile(path.join(root, name));
  assert.ok(allowed.has(outcome.status), `Unexpected status ${outcome.status} for ${name}`);
  counts[outcome.status] = (counts[outcome.status] ?? 0) + 1;
  if ((index + 1) % 10 === 0 || index + 1 === files.length) console.log(`Processed ${index + 1}/262`);
}
console.log("262-image status distribution:", counts);
