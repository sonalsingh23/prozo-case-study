import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseWagesheet } from "./parseWagesheet.js";

test("wagesheet CSV preserves quoted commas, escaped quotes, and multiline employee names", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-wagesheet-csv-"));
  const file = path.join(dir, "wagesheet.csv");
  try {
    await fs.writeFile(file, [
      "Name,UAN,IP Number,ESIC @ 0.75%,PF @ 12%",
      '"Kumar, ""A""",123456789012,1234567890,75,1200',
      '"Riya',
      'Sharma",123456789013,1234567891,80,1300',
      "",
    ].join("\n"));
    const parsed = await parseWagesheet(file);
    assert.equal(parsed.employees.length, 2);
    assert.equal(parsed.employees[0]?.name, 'Kumar, "A"');
    assert.equal(parsed.employees[1]?.name, "Riya\nSharma");
    assert.equal(parsed.employees[0]?.esicAmount, 75);
    assert.equal(parsed.employees[0]?.pfAmount, 1200);
    assert.deepEqual(parsed.warnings, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("wagesheet CSV rejects an unclosed quoted field", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-wagesheet-csv-"));
  const file = path.join(dir, "wagesheet.csv");
  try {
    await fs.writeFile(file, 'Name,UAN,ESIC @ 0.75%,PF @ 12%\n"Unclosed,123456789012,75,1200');
    await assert.rejects(() => parseWagesheet(file), /unclosed quoted field/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
