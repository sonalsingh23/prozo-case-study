import path from "node:path";
import { config } from "./config.js";
import { parseEsicEcr } from "./services/parseEsicEcr.js";
import { parsePfEcr } from "./services/parsePfEcr.js";
import { parseWagesheet } from "./services/parseWagesheet.js";
import { verifyCompliance } from "./services/verify.js";

const dir = path.join(config.sampleDir, "synthetic");
const wagesheet = await parseWagesheet(path.join(dir, "wagesheet.csv"));
const pf = await parsePfEcr(path.join(dir, "pf-ecr.pdf"));
const esic = await parseEsicEcr(path.join(dir, "esic-ecr.pdf"));
const result = verifyCompliance(wagesheet.employees, pf, esic, wagesheet.warnings);

const expectedEmployees = Number(process.env.SYNTHETIC_EMPLOYEES ?? 80);
console.log("employees", wagesheet.employees.length);
console.log("pf members", pf.members.length, "pages parsed");
console.log("esic members", esic.members.length);
console.log("PF", result.pfSummary);
console.log("ESIC", result.esicSummary);

if (wagesheet.employees.length !== expectedEmployees) throw new Error(`expected ${expectedEmployees} employees, got ${wagesheet.employees.length}`);
if (pf.members.length !== expectedEmployees - 1) throw new Error(`expected ${expectedEmployees - 1} PF members, got ${pf.members.length}`);
if (esic.members.length !== expectedEmployees - 2) throw new Error(`expected ${expectedEmployees - 2} ESIC members, got ${esic.members.length}`);
if (result.pfSummary.missing !== 1) throw new Error("expected 1 PF missing");
if (result.esicSummary.missing !== 2) throw new Error("expected 2 ESIC missing");
if (result.pfSummary.nameMismatch !== 2) throw new Error(`expected 2 PF name mismatches, got ${result.pfSummary.nameMismatch}`);
if (result.esicSummary.nameMismatch !== 2) throw new Error(`expected 2 ESIC name mismatches, got ${result.esicSummary.nameMismatch}`);
if (result.pfSummary.amountMismatch !== 1) throw new Error(`expected 1 PF amount mismatch, got ${result.pfSummary.amountMismatch}`);
if (result.esicSummary.amountMismatch !== 1) throw new Error(`expected 1 ESIC amount mismatch, got ${result.esicSummary.amountMismatch}`);
if (result.pfSummary.matched !== expectedEmployees - 4) throw new Error(`expected ${expectedEmployees - 4} PF matches, got ${result.pfSummary.matched}`);
if (result.esicSummary.matched !== expectedEmployees - 5) throw new Error(`expected ${expectedEmployees - 5} ESIC matches, got ${result.esicSummary.matched}`);
console.log("Synthetic multi-page verification passed.");
