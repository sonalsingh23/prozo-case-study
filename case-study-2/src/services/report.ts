import ExcelJS from "exceljs";
import type { VerificationResult } from "../types.js";

function paint(verdict: string): string {
  if (verdict === "MATCHED") return "E5F5EE";
  if (verdict === "MISSING") return "FDECEC";
  return "FFF4D8";
}

export async function writeReport(result: VerificationResult, filePath: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Prozo ECR Verifier";

  const summary = workbook.addWorksheet("Summary");
  summary.addRows([
    ["PF matched", result.pfSummary.matched],
    ["PF name mismatch", result.pfSummary.nameMismatch],
    ["PF amount mismatch", result.pfSummary.amountMismatch],
    ["PF missing", result.pfSummary.missing],
    ["PF unverifiable", result.pfSummary.unverifiable],
    ["PF ambiguous identifier", result.pfSummary.ambiguousIdentifier],
    ["ESIC matched", result.esicSummary.matched],
    ["ESIC name mismatch", result.esicSummary.nameMismatch],
    ["ESIC amount mismatch", result.esicSummary.amountMismatch],
    ["ESIC missing", result.esicSummary.missing],
    ["ESIC unverifiable", result.esicSummary.unverifiable],
    ["ESIC ambiguous identifier", result.esicSummary.ambiguousIdentifier],
    ["PF members parsed", result.pfMeta.memberCount],
    ["ESIC members parsed", result.esicMeta.memberCount],
    ["PF wage month", result.pfMeta.wageMonth],
    ["ESIC wage month", result.esicMeta.wageMonth],
  ]);
  summary.addRow([]);
  summary.addRow(["Reconciliation"]);
  for (const check of [...result.pfReconciliation, ...result.esicReconciliation]) {
    summary.addRow([check.label, check.ok ? "OK" : "CHECK", check.expected, check.actual]);
  }
  summary.addRow([]);
  summary.addRow(["Warnings"]);
  for (const warning of result.warnings) {
    summary.addRow([warning.source, warning.message]);
  }
  summary.getColumn(1).width = 28;
  summary.getColumn(2).width = 70;

  const sheet = workbook.addWorksheet("Verification");
  sheet.columns = [
    { header: "Name", key: "name", width: 22 },
    { header: "UAN", key: "uan", width: 16 },
    { header: "IP Number", key: "ip", width: 16 },
    { header: "Agency", key: "agency", width: 26 },
    { header: "State", key: "state", width: 12 },
    { header: "PF status", key: "pfStatus", width: 18 },
    { header: "PF reason", key: "pfReason", width: 70 },
    { header: "PF deducted", key: "pfDeducted", width: 14 },
    { header: "PF deposited", key: "pfDeposited", width: 14 },
    { header: "PF difference", key: "pfDiff", width: 14 },
    { header: "ESIC status", key: "esicStatus", width: 18 },
    { header: "ESIC reason", key: "esicReason", width: 70 },
    { header: "ESIC deducted", key: "esicDeducted", width: 14 },
    { header: "ESIC deposited", key: "esicDeposited", width: 16 },
    { header: "ESIC difference", key: "esicDiff", width: 16 },
  ];

  for (const employee of result.employees) {
    const row = sheet.addRow({
      name: employee.name,
      uan: employee.uan,
      ip: employee.ipNumber,
      agency: employee.agency,
      state: employee.state,
      pfStatus: employee.pf.verdict,
      pfReason: employee.pf.reason,
      pfDeducted: employee.pf.deducted,
      pfDeposited: employee.pf.deposited,
      pfDiff: employee.pf.difference,
      esicStatus: employee.esic.verdict,
      esicReason: employee.esic.reason,
      esicDeducted: employee.esic.deducted,
      esicDeposited: employee.esic.deposited,
      esicDiff: employee.esic.difference,
    });
    row.getCell("pfStatus").fill = { type: "pattern", pattern: "solid", fgColor: { argb: paint(employee.pf.verdict) } };
    row.getCell("esicStatus").fill = { type: "pattern", pattern: "solid", fgColor: { argb: paint(employee.esic.verdict) } };
  }
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = { from: "A1", to: "O1" };

  const extra = workbook.addWorksheet("In ECR not in wagesheet");
  extra.columns = [
    { header: "Source", key: "source", width: 12 },
    { header: "Identifier", key: "id", width: 18 },
    { header: "Name", key: "name", width: 24 },
    { header: "Amount", key: "amount", width: 12 },
  ];
  for (const member of result.extraPf) {
    extra.addRow({ source: "PF", id: member.uan, name: member.nameEcr, amount: member.eeShare });
  }
  for (const member of result.extraEsic) {
    extra.addRow({ source: "ESIC", id: member.ipNumber, name: member.name, amount: member.ipContribution });
  }

  await workbook.xlsx.writeFile(filePath);
}

export function toCsv(result: VerificationResult): string {
  const header = [
    "Name",
    "UAN",
    "IP Number",
    "PF status",
    "PF reason",
    "PF deducted",
    "PF deposited",
    "PF difference",
    "ESIC status",
    "ESIC reason",
    "ESIC deducted",
    "ESIC deposited",
    "ESIC difference",
  ];
  const lines = [header.join(",")];
  for (const employee of result.employees) {
    const cells = [
      employee.name,
      employee.uan,
      employee.ipNumber,
      employee.pf.verdict,
      employee.pf.reason,
      employee.pf.deducted,
      employee.pf.deposited,
      employee.pf.difference,
      employee.esic.verdict,
      employee.esic.reason,
      employee.esic.deducted,
      employee.esic.deposited,
      employee.esic.difference,
    ].map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`);
    lines.push(cells.join(","));
  }
  return lines.join("\n");
}
