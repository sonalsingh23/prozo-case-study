import { config } from "../config.js";
import type {
  AuthorityResult,
  EmployeeVerification,
  EsicMember,
  PfMember,
  SummaryCounts,
  Verdict,
  VerificationResult,
  WagesheetEmployee,
} from "../types.js";
import { amountsMatch, formatMoney, isIpNumber, isUan } from "./ids.js";
import { bestNameMatch } from "./names.js";
import type { EsicParseResult } from "./parseEsicEcr.js";
import type { PfParseResult } from "./parsePfEcr.js";

function emptySummary(): SummaryCounts {
  return { matched: 0, nameMismatch: 0, amountMismatch: 0, missing: 0 };
}

function addVerdict(summary: SummaryCounts, verdict: Verdict): void {
  if (verdict === "MATCHED") summary.matched += 1;
  if (verdict === "NAME_MISMATCH") summary.nameMismatch += 1;
  if (verdict === "AMOUNT_MISMATCH") summary.amountMismatch += 1;
  if (verdict === "MISSING") summary.missing += 1;
}

function missingResult(identifier: string, wagesheetName: string, deducted: number | null, reason: string): AuthorityResult {
  return {
    verdict: "MISSING",
    reason,
    identifier,
    wagesheetName,
    ecrName: "",
    deducted,
    deposited: null,
    difference: null,
  };
}

function verifyPf(employee: WagesheetEmployee, member: PfMember | undefined): AuthorityResult {
  if (!employee.uan) {
    return missingResult("", employee.name, employee.pfAmount, "UAN is blank in the wagesheet, so PF cannot be matched.");
  }
  if (!isUan(employee.uan)) {
    return missingResult(employee.uan, employee.name, employee.pfAmount, `UAN ${employee.uan} is not a 12-digit PF identifier.`);
  }
  if (!member) {
    return missingResult(
      employee.uan,
      employee.name,
      employee.pfAmount,
      `UAN ${employee.uan} does not appear in the PF ECR. Deducted PF ${formatMoney(employee.pfAmount)} is not shown as deposited.`,
    );
  }

  const nameMatch = bestNameMatch(employee.name, [member.nameEcr, member.nameUan]);
  const deposited = member.eeShare;
  const difference = employee.pfAmount !== null && deposited !== null ? deposited - employee.pfAmount : null;

  if (!nameMatch.ok) {
    const amountNote =
      difference !== null && !amountsMatch(employee.pfAmount, deposited, config.amountTolerance)
        ? ` Amount also differs: deducted ${formatMoney(employee.pfAmount)}, deposited ${formatMoney(deposited)}, difference ${formatMoney(difference)}.`
        : "";
    return {
      verdict: "NAME_MISMATCH",
      reason: `UAN ${employee.uan} was found, but the PF ECR name is "${nameMatch.matchedName || member.nameEcr}". ${nameMatch.detail}${amountNote}`,
      identifier: employee.uan,
      wagesheetName: employee.name,
      ecrName: nameMatch.matchedName || member.nameEcr,
      deducted: employee.pfAmount,
      deposited,
      difference,
    };
  }

  if (!amountsMatch(employee.pfAmount, deposited, config.amountTolerance)) {
    return {
      verdict: "AMOUNT_MISMATCH",
      reason: `UAN and name match, but PF deducted ${formatMoney(employee.pfAmount)} and EE share deposited ${formatMoney(deposited)}. Difference ${formatMoney(difference)}.`,
      identifier: employee.uan,
      wagesheetName: employee.name,
      ecrName: nameMatch.matchedName,
      deducted: employee.pfAmount,
      deposited,
      difference,
    };
  }

  return {
    verdict: "MATCHED",
    reason: `UAN, name, and PF amount match. ${nameMatch.detail}`,
    identifier: employee.uan,
    wagesheetName: employee.name,
    ecrName: nameMatch.matchedName,
    deducted: employee.pfAmount,
    deposited,
    difference: difference ?? 0,
  };
}

function verifyEsic(employee: WagesheetEmployee, member: EsicMember | undefined): AuthorityResult {
  if (!employee.ipNumber) {
    return missingResult("", employee.name, employee.esicAmount, "IP Number is blank in the wagesheet, so ESIC cannot be matched.");
  }
  if (!isIpNumber(employee.ipNumber)) {
    return missingResult(
      employee.ipNumber,
      employee.name,
      employee.esicAmount,
      `IP Number ${employee.ipNumber} is not a valid ESIC identifier.`,
    );
  }
  if (!member) {
    return missingResult(
      employee.ipNumber,
      employee.name,
      employee.esicAmount,
      `IP Number ${employee.ipNumber} does not appear in the ESIC ECR. Deducted ESIC ${formatMoney(employee.esicAmount)} is not shown as deposited.`,
    );
  }

  const nameMatch = bestNameMatch(employee.name, [member.name]);
  const deposited = member.ipContribution;
  const difference = employee.esicAmount !== null && deposited !== null ? deposited - employee.esicAmount : null;

  if (!nameMatch.ok) {
    const amountNote =
      difference !== null && !amountsMatch(employee.esicAmount, deposited, config.amountTolerance)
        ? ` Amount also differs: deducted ${formatMoney(employee.esicAmount)}, deposited ${formatMoney(deposited)}, difference ${formatMoney(difference)}.`
        : "";
    return {
      verdict: "NAME_MISMATCH",
      reason: `IP Number ${employee.ipNumber} was found, but the ESIC ECR name is "${member.name}". ${nameMatch.detail}${amountNote}`,
      identifier: employee.ipNumber,
      wagesheetName: employee.name,
      ecrName: member.name,
      deducted: employee.esicAmount,
      deposited,
      difference,
    };
  }

  if (!amountsMatch(employee.esicAmount, deposited, config.amountTolerance)) {
    return {
      verdict: "AMOUNT_MISMATCH",
      reason: `IP Number and name match, but ESIC deducted ${formatMoney(employee.esicAmount)} and IP contribution deposited ${formatMoney(deposited)}. Difference ${formatMoney(difference)}.`,
      identifier: employee.ipNumber,
      wagesheetName: employee.name,
      ecrName: member.name,
      deducted: employee.esicAmount,
      deposited,
      difference,
    };
  }

  return {
    verdict: "MATCHED",
    reason: `IP Number, name, and ESIC amount match. ${nameMatch.detail}`,
    identifier: employee.ipNumber,
    wagesheetName: employee.name,
    ecrName: member.name,
    deducted: employee.esicAmount,
    deposited,
    difference: difference ?? 0,
  };
}

export function verifyCompliance(
  employees: WagesheetEmployee[],
  pf: PfParseResult,
  esic: EsicParseResult,
  wagesheetWarnings: VerificationResult["warnings"],
): VerificationResult {
  const pfByUan = new Map(pf.members.map((member) => [member.uan, member]));
  const esicByIp = new Map(esic.members.map((member) => [member.ipNumber, member]));
  const usedUan = new Set<string>();
  const usedIp = new Set<string>();
  const pfSummary = emptySummary();
  const esicSummary = emptySummary();

  const rows: EmployeeVerification[] = employees.map((employee) => {
    const pfMember = employee.uan ? pfByUan.get(employee.uan) : undefined;
    const esicMember = employee.ipNumber ? esicByIp.get(employee.ipNumber) : undefined;
    if (pfMember) usedUan.add(pfMember.uan);
    if (esicMember) usedIp.add(esicMember.ipNumber);
    const pfResult = verifyPf(employee, pfMember);
    const esicResult = verifyEsic(employee, esicMember);
    addVerdict(pfSummary, pfResult.verdict);
    addVerdict(esicSummary, esicResult.verdict);
    return {
      name: employee.name,
      uan: employee.uan,
      ipNumber: employee.ipNumber,
      agency: employee.agency,
      state: employee.state,
      pf: pfResult,
      esic: esicResult,
    };
  });

  return {
    employees: rows,
    extraPf: pf.members.filter((member) => !usedUan.has(member.uan)),
    extraEsic: esic.members.filter((member) => !usedIp.has(member.ipNumber)),
    pfSummary,
    esicSummary,
    warnings: [...wagesheetWarnings, ...pf.warnings, ...esic.warnings],
    pfReconciliation: pf.reconciliation,
    esicReconciliation: esic.reconciliation,
    pfMeta: { establishment: pf.establishment, wageMonth: pf.wageMonth, memberCount: pf.members.length },
    esicMeta: { employerCode: esic.employerCode, wageMonth: esic.wageMonth, memberCount: esic.members.length },
  };
}
