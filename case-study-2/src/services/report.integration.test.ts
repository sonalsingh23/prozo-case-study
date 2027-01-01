import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { toCsv, writeReport } from "./report.js";
import type { VerificationResult } from "../types.js";

const result = {
  employees: [{
    rowNumber: 2, name: 'Kumar, "Amit"', uan: "123456789012", ipNumber: "1234567890", agency: "Agency", state: "UP",
    pf: { verdict: "UNVERIFIABLE", reason: 'Missing "PF" amount, needs review', identifier: "123456789012", wagesheetName: "Kumar, Amit", ecrName: "Amit Kumar", deducted: null, deposited: 1200, difference: null },
    esic: { verdict: "AMBIGUOUS_IDENTIFIER", reason: "Duplicate IP Number", identifier: "1234567890", wagesheetName: "Kumar, Amit", ecrName: "Amit Kumar", deducted: 90, deposited: 90, difference: null },
  }],
  pfSummary: { matched: 0, nameMismatch: 0, amountMismatch: 0, missing: 0, unverifiable: 1, ambiguousIdentifier: 0 },
  esicSummary: { matched: 0, nameMismatch: 0, amountMismatch: 0, missing: 0, unverifiable: 0, ambiguousIdentifier: 1 },
  pfMeta: { memberCount: 1, wageMonth: "AUG-2025" },
  esicMeta: { memberCount: 1, wageMonth: "AUG2025" },
  pfReconciliation: [], esicReconciliation: [], warnings: [], extraPf: [], extraEsic: [],
} as unknown as VerificationResult;

test("CSV export escapes commas, quotes, and preserves verdict/reason values", () => {
  const csv = toCsv(result);
  assert.match(csv, /"Kumar, ""Amit"""/);
  assert.match(csv, /"Missing ""PF"" amount, needs review"/);
  assert.match(csv, /UNVERIFIABLE/);
  assert.match(csv, /AMBIGUOUS_IDENTIFIER/);
});

test("XLSX export is a readable workbook with summary and employee verdicts", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-report-"));
  const filePath = path.join(dir, "report.xlsx");
  try {
    await writeReport(result, filePath);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const summary = workbook.getWorksheet("Summary");
    const verification = workbook.getWorksheet("Verification");
    assert.ok(summary);
    assert.ok(verification);
    assert.equal(verification.getCell("A2").value, 'Kumar, "Amit"');
    assert.equal(verification.getCell("F2").value, "UNVERIFIABLE");
    assert.equal(verification.getCell("K2").value, "AMBIGUOUS_IDENTIFIER");
    assert.ok(summary.getRows(1, summary.rowCount)?.some((row) => row.getCell(1).value === "PF unverifiable"));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
