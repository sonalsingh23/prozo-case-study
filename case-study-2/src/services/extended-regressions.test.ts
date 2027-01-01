import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { amountsMatch } from "./ids.js";
import { extractPdf } from "./pdfExtract.js";
import { parsePfDocument } from "./parsePfEcr.js";
import { parseEsicDocument } from "./parseEsicEcr.js";
import { verifyCompliance } from "./verify.js";
import { toCsv, writeReport } from "./report.js";
import type { PdfDocumentText } from "./pdfExtract.js";
import type { VerificationResult, WagesheetEmployee } from "../types.js";

const employee = (overrides: Partial<WagesheetEmployee> = {}): WagesheetEmployee => ({
  rowNumber: 2, name: "AMIT KUMAR", uan: "123456789012", ipNumber: "1234567890",
  agency: "Agency", state: "UP", pfAmount: 1200, esicAmount: 90, ...overrides,
});

function textPdf(lines: string[]): PdfDocumentText {
  const pageLines = lines.map((text, index) => ({
    y: 700 - index * 20, text,
    items: [{ str: text, x: 20, y: 700 - index * 20, width: text.length * 5 }],
  }));
  return { pageCount: 1, pages: [{ pageNumber: 1, lines: pageLines, text: lines.join("\n") }], text: lines.join("\n") };
}

function pdfBytes(pageTexts: string[], encrypted = false): Buffer {
  const objects = new Map<number, string>();
  const pageIds = pageTexts.map((_, index) => 4 + index * 2);
  objects.set(1, "<< /Type /Catalog /Pages 2 0 R >>");
  objects.set(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  objects.set(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pageTexts.forEach((text, index) => {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    const stream = text ? `BT /F1 10 Tf 40 740 Td (${text}) Tj ET` : "";
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects.set(contentId, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  const encryptId = 4 + pageTexts.length * 2;
  if (encrypted) objects.set(encryptId, `<< /Filter /Standard /V 1 /R 2 /O <${"11".repeat(32)}> /U <${"22".repeat(32)}> /P -4 >>`);
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let id = 1; id <= (encrypted ? encryptId : 3 + pageTexts.length * 2); id += 1) {
    offsets[id] = Buffer.byteLength(body);
    body += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  const size = encrypted ? encryptId + 1 : 4 + pageTexts.length * 2;
  body += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let id = 1; id < size; id += 1) body += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${size} /Root 1 0 R${encrypted ? ` /Encrypt ${encryptId} 0 R` : ""} >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, "ascii");
}

const emptySummary = () => ({ matched: 0, nameMismatch: 0, amountMismatch: 0, missing: 0, unverifiable: 0, ambiguousIdentifier: 0 });
function reportResult(count: number): VerificationResult {
  const employees = Array.from({ length: count }, (_, index) => ({
    name: `Employee ${index + 1}`, uan: String(100000000000 + index), ipNumber: String(1000000000 + index),
    agency: "Agency", state: "UP",
    pf: { verdict: "MATCHED" as const, reason: "Matched", identifier: String(100000000000 + index), wagesheetName: `Employee ${index + 1}`, ecrName: `Employee ${index + 1}`, deducted: 1200, deposited: 1200, difference: 0 },
    esic: { verdict: "MATCHED" as const, reason: "Matched", identifier: String(1000000000 + index), wagesheetName: `Employee ${index + 1}`, ecrName: `Employee ${index + 1}`, deducted: 90, deposited: 90, difference: 0 },
  }));
  return {
    employees, extraPf: [], extraEsic: [], pfSummary: { ...emptySummary(), matched: count },
    esicSummary: { ...emptySummary(), matched: count }, warnings: [],
    pfReconciliation: [{ label: "PF member count", expected: count, actual: count, ok: true }],
    esicReconciliation: [{ label: "ESIC contribution total", expected: 90 * count, actual: 90 * count, ok: true }],
    pfMeta: { establishment: "Test", wageMonth: "AUG-2025", memberCount: count },
    esicMeta: { employerCode: "123", wageMonth: "AUG2025", memberCount: count },
  };
}

test("duplicate PF UAN with conflicting names and amounts makes the wagesheet identifier ambiguous", () => {
  const pf = parsePfDocument(textPdf([
    "UAN NAME AS PER ECR EE SHARE EPF WAGES",
    "123456789012 AMIT KUMAR 1200 10000",
    "123456789012 RAHUL SHARMA 1800 15000",
  ]));
  assert.equal(pf.members.length, 1);
  assert.ok(pf.warnings.some((warning) => /Duplicate UAN 123456789012/.test(warning.message)));
  const result = verifyCompliance([employee()], pf, {
    members: [{ ipNumber: "1234567890", name: "AMIT KUMAR", wages: 12000, ipContribution: 90, page: 1 }],
    warnings: [], reconciliation: [], employerCode: "", wageMonth: "",
  }, []);
  assert.equal(result.employees[0]?.pf.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.pfSummary.ambiguousIdentifier, 1);
});

test("duplicate ESIC IP Number with conflicting employee records makes the identifier ambiguous", () => {
  const esic = parseEsicDocument(textPdf([
    "IP NUMBER IP NAME TOTAL WAGES IP CONTRIBUTION",
    "1234567890 AMIT KUMAR 12000 90",
    "1234567890 RAHUL SHARMA 16000 120",
  ]));
  assert.equal(esic.members.length, 1);
  assert.ok(esic.warnings.some((warning) => /Duplicate IP Number 1234567890/.test(warning.message)));
  const result = verifyCompliance([employee()], {
    members: [{ uan: "123456789012", nameEcr: "AMIT KUMAR", nameUan: "AMIT KUMAR", eeShare: 1200, epfWages: 10000, page: 1 }],
    warnings: [], reconciliation: [], establishment: "", wageMonth: "",
  }, esic, []);
  assert.equal(result.employees[0]?.esic.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.esicSummary.ambiguousIdentifier, 1);
});

test("duplicate wagesheet identifiers remain ambiguous even when employee names and amounts differ", () => {
  const result = verifyCompliance([
    employee(),
    employee({ rowNumber: 3, name: "RAHUL SHARMA", pfAmount: 1800, esicAmount: 120 }),
  ], {
    members: [{ uan: "123456789012", nameEcr: "AMIT KUMAR", nameUan: "AMIT KUMAR", eeShare: 1200, epfWages: 10000, page: 1 }],
    warnings: [], reconciliation: [], establishment: "", wageMonth: "",
  }, {
    members: [{ ipNumber: "1234567890", name: "AMIT KUMAR", wages: 12000, ipContribution: 90, page: 1 }],
    warnings: [], reconciliation: [], employerCode: "", wageMonth: "",
  }, []);
  assert.ok(result.employees.every((row) => row.pf.verdict === "AMBIGUOUS_IDENTIFIER"));
  assert.ok(result.employees.every((row) => row.esic.verdict === "AMBIGUOUS_IDENTIFIER"));
  assert.equal(result.pfSummary.ambiguousIdentifier, 2);
  assert.equal(result.esicSummary.ambiguousIdentifier, 2);
});

test("PF/ESIC amount tolerance includes the exact boundary and rejects values beyond it", () => {
  assert.equal(amountsMatch(100, 101, 1), true);
  assert.equal(amountsMatch(100, 101.01, 1), false);
  assert.equal(amountsMatch(0.3, 0.1 + 0.2, 1), true);
  assert.equal(amountsMatch(null, 100, 1), false);
});

test("PDF extraction surfaces malformed, password-protected, and scanned-document errors", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-pdf-errors-"));
  try {
    const malformed = path.join(dir, "malformed.pdf");
    const encrypted = path.join(dir, "encrypted.pdf");
    const scanned = path.join(dir, "scanned.pdf");
    await fs.writeFile(malformed, Buffer.from("%PDF-1.4"));
    await fs.writeFile(encrypted, pdfBytes(["Private ECR"], true));
    await fs.writeFile(scanned, pdfBytes([""]));
    await assert.rejects(() => extractPdf(malformed), /could not be opened|corrupt|password-protected/i);
    await assert.rejects(() => extractPdf(encrypted), /could not be opened|corrupt|password-protected/i);
    await assert.rejects(() => extractPdf(scanned), /no readable text|scanned image-only/i);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("PDF extraction stress: reads an actual generated 300-page PDF and preserves page text", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-pdf-stress-"));
  const filePath = path.join(dir, "300-pages.pdf");
  try {
    await fs.writeFile(filePath, pdfBytes(Array.from({ length: 300 }, (_, index) => `ECR PAGE ${index + 1}`)));
    const extracted = await extractPdf(filePath);
    assert.equal(extracted.pageCount, 300);
    assert.equal(extracted.pages.length, 300);
    assert.match(extracted.pages[0]?.text ?? "", /ECR PAGE 1/);
    assert.match(extracted.pages[299]?.text ?? "", /ECR PAGE 300/);
    assert.equal(extracted.text.split("ECR PAGE ").length - 1, 300);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("CSV and XLSX exports preserve empty schemas and large employee row counts", async () => {
  const empty = reportResult(0);
  const emptyCsv = toCsv(empty);
  assert.equal(emptyCsv.trim().split("\n").length, 1);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-large-report-"));
  const filePath = path.join(dir, "large.xlsx");
  try {
    const large = reportResult(2000);
    const csv = toCsv(large);
    assert.equal(csv.trim().split("\n").length, 2001);
    assert.match(csv, /^Name,UAN,IP Number,/);
    await writeReport(empty, path.join(dir, "empty.xlsx"));
    await writeReport(large, filePath);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const summary = workbook.getWorksheet("Summary");
    const verification = workbook.getWorksheet("Verification");
    assert.ok(summary && verification);
    assert.equal(verification.rowCount, 2001);
    assert.equal(verification.columnCount, 15);
    assert.equal(verification.getCell("A2001").value, "Employee 2000");
    for (const label of ["PF matched", "PF name mismatch", "PF amount mismatch", "PF missing", "PF unverifiable", "PF ambiguous identifier", "ESIC matched", "ESIC name mismatch", "ESIC amount mismatch", "ESIC missing", "ESIC unverifiable", "ESIC ambiguous identifier", "PF members parsed", "ESIC members parsed"]) {
      assert.ok(summary.getColumn(1).values.includes(label), `Missing summary field: ${label}`);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
