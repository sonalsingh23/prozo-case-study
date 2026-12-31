import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { compareNames } from "./services/names.js";
import { parseEsicEcr } from "./services/parseEsicEcr.js";
import { parsePfEcr } from "./services/parsePfEcr.js";
import { parseWagesheet } from "./services/parseWagesheet.js";
import { toCsv, writeReport } from "./services/report.js";
import { verifyCompliance } from "./services/verify.js";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function runSample(): Promise<void> {
  const wagesheetPath = path.join(config.sampleDir, "Sample_Wagesheet_Aug25.xlsx");
  const pfPath = path.join(config.sampleDir, "PF ECR AUG-25 SAMPLE.pdf");
  const esicPath = path.join(config.sampleDir, "ESIC ECR AUG-25 SAMPLE.pdf");

  const wagesheet = await parseWagesheet(wagesheetPath);
  const pf = await parsePfEcr(pfPath);
  const esic = await parseEsicEcr(esicPath);
  const result = verifyCompliance(wagesheet.employees, pf, esic, wagesheet.warnings);

  assert(wagesheet.employees.length === 12, `Expected 12 wagesheet employees, got ${wagesheet.employees.length}`);
  assert(pf.members.length === 11, `Expected 11 PF members, got ${pf.members.length}`);
  assert(esic.members.length === 10, `Expected 10 ESIC members, got ${esic.members.length}`);
  assert(result.pfSummary.matched === 9, `PF matched ${result.pfSummary.matched}`);
  assert(result.pfSummary.nameMismatch === 1, `PF name mismatch ${result.pfSummary.nameMismatch}`);
  assert(result.pfSummary.amountMismatch === 1, `PF amount mismatch ${result.pfSummary.amountMismatch}`);
  assert(result.pfSummary.missing === 1, `PF missing ${result.pfSummary.missing}`);
  assert(result.esicSummary.matched === 8, `ESIC matched ${result.esicSummary.matched}`);
  assert(result.esicSummary.nameMismatch === 1, `ESIC name mismatch ${result.esicSummary.nameMismatch}`);
  assert(result.esicSummary.amountMismatch === 1, `ESIC amount mismatch ${result.esicSummary.amountMismatch}`);
  assert(result.esicSummary.missing === 2, `ESIC missing ${result.esicSummary.missing}`);

  const dinesh = result.employees.find((row) => row.name === "DINESH PRASAD");
  const vikram = result.employees.find((row) => row.name === "VIKRAM THAKUR");
  const rekha = result.employees.find((row) => row.name === "REKHA SHARMA");
  const neha = result.employees.find((row) => row.name === "NEHA MISHRA");
  assert(dinesh?.pf.verdict === "NAME_MISMATCH", "DINESH PRASAD should be a PF name mismatch");
  assert(vikram?.pf.verdict === "AMOUNT_MISMATCH", "VIKRAM THAKUR should be a PF amount mismatch");
  assert(rekha?.esic.verdict === "NAME_MISMATCH", "REKHA SHARMA should be an ESIC name mismatch");
  assert(neha?.esic.verdict === "AMOUNT_MISMATCH", "NEHA MISHRA should be an ESIC amount mismatch");

  assert(compareNames("ANIL KUMAR", "KUMAR ANIL").ok, "Word order should match");
  assert(compareNames("POOJA GUPTA", "PUJA GUPTA").ok, "POOJA/PUJA should match");
  assert(!compareNames("DINESH PRASAD", "DEVENDRA PRASAD").ok, "DINESH vs DEVENDRA should not match");
  assert(!compareNames("REKHA SHARMA", "RENU SHARMA").ok, "REKHA vs RENU should not match");
  assert(compareNames("RAJESH SHARMA", "RAJESH KUMAR SHARMA").ok, "Extra middle name should match");

  const outDir = path.resolve(config.root, "../outputs/case-study-2");
  await fs.mkdir(outDir, { recursive: true });
  await writeReport(result, path.join(outDir, "sample-report.xlsx"));
  await fs.writeFile(path.join(outDir, "sample-report.csv"), toCsv(result));
  await fs.writeFile(path.join(outDir, "sample-report.json"), JSON.stringify(result, null, 2));

  console.log("Sample verification passed.");
  console.log("PF", result.pfSummary);
  console.log("ESIC", result.esicSummary);
  console.log("Wrote outputs/case-study-2/sample-report.xlsx");
}

if (process.argv.includes("--sample")) {
  await runSample();
} else {
  console.log("Usage: npm run verify-sample");
}
