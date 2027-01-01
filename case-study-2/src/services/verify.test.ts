import test from "node:test";
import assert from "node:assert/strict";
import { verifyCompliance } from "./verify.js";
import type { WagesheetEmployee } from "../types.js";
import type { PfParseResult } from "./parsePfEcr.js";
import type { EsicParseResult } from "./parseEsicEcr.js";

const employee = (overrides: Partial<WagesheetEmployee> = {}): WagesheetEmployee => ({
  rowNumber: 2, name: "Amit Kumar", uan: "123456789012", ipNumber: "1234567890",
  agency: "Agency", state: "UP", pfAmount: 1200, esicAmount: 90, ...overrides,
});
const pf = (overrides: Partial<PfParseResult> = {}): PfParseResult => ({
  members: [{ uan: "123456789012", nameEcr: "Amit Kumar", nameUan: "Amit Kumar", eeShare: 1200, epfWages: 10000, page: 1 }],
  warnings: [], reconciliation: [], establishment: "Test", wageMonth: "DEC-2026", ...overrides,
});
const esic = (overrides: Partial<EsicParseResult> = {}): EsicParseResult => ({
  members: [{ ipNumber: "1234567890", name: "Amit Kumar", ipContribution: 90, wages: 12000, page: 1 }],
  warnings: [], reconciliation: [], employerCode: "123", wageMonth: "DEC2026", ...overrides,
});

test("marks missing deducted or deposited amounts UNVERIFIABLE", () => {
  const result = verifyCompliance([employee({ pfAmount: null, esicAmount: null })], pf({ members: [{ ...pf().members[0]!, eeShare: null }] }), esic({ members: [{ ...esic().members[0]!, ipContribution: null }] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "UNVERIFIABLE");
  assert.equal(result.employees[0]?.esic.verdict, "UNVERIFIABLE");
  assert.equal(result.pfSummary.unverifiable, 1);
  assert.equal(result.esicSummary.unverifiable, 1);
});

test("marks duplicate wagesheet identifiers AMBIGUOUS_IDENTIFIER", () => {
  const result = verifyCompliance([employee(), employee({ rowNumber: 3, name: "Amit Kumar" })], pf(), esic(), []);
  assert.equal(result.employees[0]?.pf.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.employees[1]?.pf.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.employees[0]?.esic.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.employees[1]?.esic.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.pfSummary.ambiguousIdentifier, 2);
  assert.equal(result.esicSummary.ambiguousIdentifier, 2);
});

test("marks duplicate ECR identifiers AMBIGUOUS_IDENTIFIER", () => {
  const result = verifyCompliance([employee()], pf({ warnings: [{ source: "pf", message: "Duplicate UAN 123456789012 found in the PF ECR. The first row was kept." }] }), esic({ warnings: [{ source: "esic", message: "Duplicate IP Number 1234567890 found in the ESIC ECR. The first row was kept." }] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "AMBIGUOUS_IDENTIFIER");
  assert.equal(result.employees[0]?.esic.verdict, "AMBIGUOUS_IDENTIFIER");
});

test("returns MATCHED when identifier, name and amount are within configured tolerance", () => {
  const result = verifyCompliance([employee({ pfAmount: 1200, esicAmount: 90 })], pf({ members: [{ ...pf().members[0]!, eeShare: 1201 }] }), esic({ members: [{ ...esic().members[0]!, ipContribution: 91 }] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "MATCHED");
  assert.equal(result.employees[0]?.esic.verdict, "MATCHED");
});

test("returns NAME_MISMATCH independently for PF and ESIC", () => {
  const result = verifyCompliance([employee()], pf({ members: [{ ...pf().members[0]!, nameEcr: "Ramesh Sharma", nameUan: "Ramesh Sharma" }] }), esic({ members: [{ ...esic().members[0]!, name: "Ramesh Sharma" }] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "NAME_MISMATCH");
  assert.equal(result.employees[0]?.esic.verdict, "NAME_MISMATCH");
  assert.equal(result.pfSummary.nameMismatch, 1);
  assert.equal(result.esicSummary.nameMismatch, 1);
});

test("returns AMOUNT_MISMATCH when identifiers and names match but amounts differ", () => {
  const result = verifyCompliance([employee()], pf({ members: [{ ...pf().members[0]!, eeShare: 1000 }] }), esic({ members: [{ ...esic().members[0]!, ipContribution: 50 }] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "AMOUNT_MISMATCH");
  assert.equal(result.employees[0]?.esic.verdict, "AMOUNT_MISMATCH");
  assert.equal(result.pfSummary.amountMismatch, 1);
  assert.equal(result.esicSummary.amountMismatch, 1);
});

test("returns MISSING when identifiers do not occur in either ECR", () => {
  const result = verifyCompliance([employee()], pf({ members: [] }), esic({ members: [] }), []);
  assert.equal(result.employees[0]?.pf.verdict, "MISSING");
  assert.equal(result.employees[0]?.esic.verdict, "MISSING");
  assert.equal(result.pfSummary.missing, 1);
  assert.equal(result.esicSummary.missing, 1);
});
