import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { parseEsicDocument, parseEsicEcr } from "./parseEsicEcr.js";
import { parsePfDocument, parsePfEcr } from "./parsePfEcr.js";
import { parseWagesheet } from "./parseWagesheet.js";
import { verifyCompliance } from "./verify.js";
import type { PdfDocumentText } from "./pdfExtract.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../");

function pdf(lines: string[]): PdfDocumentText {
  const pageLines = lines.map((text, index) => ({
    y: 700 - index * 20,
    text,
    items: [{ str: text, x: 20, y: 700 - index * 20, width: text.length * 5 }],
  }));
  return { pageCount: 1, pages: [{ pageNumber: 1, lines: pageLines, text: lines.join("\n") }], text: lines.join("\n") };
}

test("duplicate UAN in PF ECR is flagged and makes matching ambiguous, never silently matched", () => {
  const pf = parsePfDocument(pdf([
    "UAN NAME AS PER ECR EE SHARE EPF WAGES",
    "123456789012 AMIT KUMAR 1200 10000",
    "123456789012 AMIT KUMAR 1200 10000",
    "Total Members 2",
    "Total EPF Contribution 2400",
  ]));
  assert.equal(pf.members.length, 1, "parser retains one representative row for stable report shape");
  assert.ok(pf.warnings.some((warning) => /Duplicate UAN 123456789012/.test(warning.message)));
  const result = verifyCompliance([{
    rowNumber: 2, name: "AMIT KUMAR", uan: "123456789012", ipNumber: "1234567890",
    agency: "", state: "", pfAmount: 1200, esicAmount: 90,
  }], pf, { members: [{ ipNumber: "1234567890", name: "AMIT KUMAR", wages: 12000, ipContribution: 90, page: 1 }], warnings: [], reconciliation: [], employerCode: "", wageMonth: "" }, []);
  assert.equal(result.employees[0]?.pf.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.match(result.employees[0]?.pf.reason ?? "", /occurs more than once/);
  assert.equal(result.pfSummary.ambiguousIdentifier, 1);
});

test("duplicate IP Number in ESIC ECR is flagged and makes matching ambiguous", () => {
  const esic = parseEsicDocument(pdf([
    "IP NUMBER IP NAME TOTAL WAGES IP CONTRIBUTION",
    "1234567890 AMIT KUMAR 12000 90",
    "1234567890 AMIT KUMAR 12000 90",
    "Total IP Contribution 180",
  ]));
  assert.equal(esic.members.length, 1);
  assert.ok(esic.warnings.some((warning) => /Duplicate IP Number 1234567890/.test(warning.message)));
  const result = verifyCompliance([{
    rowNumber: 2, name: "AMIT KUMAR", uan: "123456789012", ipNumber: "1234567890",
    agency: "", state: "", pfAmount: 1200, esicAmount: 90,
  }], { members: [{ uan: "123456789012", nameEcr: "AMIT KUMAR", nameUan: "AMIT KUMAR", eeShare: 1200, epfWages: 10000, page: 1 }], warnings: [], reconciliation: [], establishment: "", wageMonth: "" }, esic, []);
  assert.equal(result.employees[0]?.esic.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.esicSummary.ambiguousIdentifier, 1);
});

test("actual supplied August 2025 wagesheet and PF/ESIC ECRs retain expected employee-level verdicts", async () => {
  const sampleDir = path.resolve(root, "test_data/case-study-2");
  const wagesheet = await parseWagesheet(path.join(sampleDir, "Sample_Wagesheet_Aug25.xlsx"));
  const pf = await parsePfEcr(path.join(sampleDir, "PF ECR AUG-25 SAMPLE.pdf"));
  const esic = await parseEsicEcr(path.join(sampleDir, "ESIC ECR AUG-25 SAMPLE.pdf"));
  const result = verifyCompliance(wagesheet.employees, pf, esic, wagesheet.warnings);

  assert.equal(wagesheet.employees.length, 12);
  assert.equal(pf.members.length, 11);
  assert.equal(esic.members.length, 10);
  assert.deepEqual(result.pfSummary, { matched: 9, nameMismatch: 1, amountMismatch: 1, missing: 1, unverifiable: 0, ambiguousIdentifier: 0 });
  assert.deepEqual(result.esicSummary, { matched: 8, nameMismatch: 1, amountMismatch: 1, missing: 2, unverifiable: 0, ambiguousIdentifier: 0 });
  const byName = new Map(result.employees.map((employee) => [employee.name, employee]));
  assert.equal(byName.get("DINESH PRASAD")?.pf.verdict, "NAME_MISMATCH");
  assert.equal(byName.get("VIKRAM THAKUR")?.pf.verdict, "AMOUNT_MISMATCH");
  assert.equal(byName.get("REKHA SHARMA")?.esic.verdict, "NAME_MISMATCH");
  assert.equal(byName.get("NEHA MISHRA")?.esic.verdict, "AMOUNT_MISMATCH");
  assert.equal(result.employees.length, 12);
});
