import { isUan, normalizeId, parseAmount } from "./ids.js";
import { extractPdf, type PdfDocumentText, type PdfLine } from "./pdfExtract.js";
import { assignCells, buildColumns, mergeHeaderLines, type Column } from "./tableParse.js";
import type { ParseWarning, PfMember, ReconciliationCheck } from "../types.js";

const PF_SYNONYMS: Record<string, string[]> = {
  uan: ["UAN"],
  nameEcr: ["NAME AS PER ECR", "MEMBER NAME", "EMPLOYEE NAME"],
  nameUan: ["UAN REPOSITORY", "NAME AS PER UAN"],
  grossWages: ["GROSS WAGES", "GROSS"],
  epfWages: ["EPF WAGES", "EPF WAGE"],
  epsWages: ["EPS WAGES"],
  edliWages: ["EDLI WAGES", "EDLI"],
  eeShare: ["EE SHARE", "EE", "EPF CONTRIBUTION REMITTED", "EMPLOYEE SHARE"],
  epsShare: ["EPS CONTRIBUTION", "EPS"],
  erShare: ["ER"],
  ncpDays: ["NCP DAYS", "NCP"],
};

export type PfParseResult = {
  members: PfMember[];
  warnings: ParseWarning[];
  reconciliation: ReconciliationCheck[];
  establishment: string;
  wageMonth: string;
};

function fallbackMember(line: PdfLine, page: number): PfMember | null {
  const uanMatch = line.text.match(/\b(\d{12})\b/);
  if (!uanMatch) return null;
  const uan = uanMatch[1] ?? "";
  const after = line.text.slice((uanMatch.index ?? 0) + uan.length).trim();
  const tokens = after.split(/\s+/).filter(Boolean);
  const amountTokens: string[] = [];
  while (tokens.length > 0 && /^-?\d[\d,]*(?:\.\d+)?$/.test(tokens[tokens.length - 1] ?? "")) {
    amountTokens.unshift(tokens.pop() ?? "");
  }
  // Keep only the trailing wage/contribution figures so a numeric name token is not treated as money.
  const nums = amountTokens.length > 8 ? amountTokens.slice(-8) : amountTokens;
  const namePart = [...tokens, ...(amountTokens.length > 8 ? amountTokens.slice(0, -8) : [])].join(" ");
  const nameTokens = namePart.split(" ").filter(Boolean);
  let nameEcr = namePart;
  let nameUan = namePart;
  if (nameTokens.length >= 2 && nameTokens.length % 2 === 0) {
    const half = nameTokens.length / 2;
    const left = nameTokens.slice(0, half).join(" ");
    const right = nameTokens.slice(half).join(" ");
    nameEcr = left;
    nameUan = right;
  }
  const amounts = nums.map((value) => parseAmount(value)).filter((value): value is number => value !== null);
  const eeShare = amounts.length >= 5 ? amounts[4] ?? null : amounts.length >= 1 ? amounts[amounts.length - 3] ?? amounts[0] ?? null : null;
  const epfWages = amounts.length >= 2 ? amounts[1] ?? null : null;
  return { uan, nameEcr, nameUan, eeShare, epfWages, page };
}

function memberFromCells(cells: Record<string, string>, page: number): PfMember | null {
  const uan = normalizeId(cells.uan ?? "");
  if (!isUan(uan)) return null;
  return {
    uan,
    nameEcr: cells.nameEcr ?? "",
    nameUan: cells.nameUan ?? cells.nameEcr ?? "",
    eeShare: parseAmount(cells.eeShare),
    epfWages: parseAmount(cells.epfWages),
    page,
  };
}

function firstMatch(text: string, pattern: RegExp): string {
  return text.match(pattern)?.[1]?.trim() ?? "";
}

function parsePrintedNumber(text: string, label: string): number | null {
  const pattern = new RegExp(`${label}\\s*[:]?\\s*([\\d,]+(?:\\.\\d+)?)`, "i");
  return parseAmount(text.match(pattern)?.[1] ?? null);
}

export async function parsePfEcr(
  filePath: string,
  onPage?: (page: number, total: number) => void | Promise<void>,
): Promise<PfParseResult> {
  const pdf = await extractPdf(filePath, onPage);
  return parsePfDocument(pdf);
}

export function parsePfDocument(pdf: PdfDocumentText): PfParseResult {
  const warnings: ParseWarning[] = [];
  const members: PfMember[] = [];
  let columns: Column[] = [];

  for (const page of pdf.pages) {
    const headerIndex = page.lines.findIndex(
      (line) => /\bUAN\b/i.test(line.text) && /\bEE\b|WAGES|NAME AS PER/i.test(line.text),
    );
    if (headerIndex >= 0) {
      const merged = mergeHeaderLines(page.lines, headerIndex);
      const built = buildColumns(merged.items, PF_SYNONYMS);
      if (built.some((column) => column.key === "uan") && built.some((column) => column.key === "eeShare")) {
        columns = built;
      }
    }

    for (const line of page.lines) {
      const positional = columns.length > 0 ? memberFromCells(assignCells(line, columns), page.pageNumber) : null;
      const member = positional ?? fallbackMember(line, page.pageNumber);
      if (!member) continue;
      if (!member.nameEcr && !member.nameUan) {
        warnings.push({ source: "pf", message: `UAN ${member.uan} on page ${page.pageNumber} has no readable name.` });
      }
      members.push(member);
    }
  }

  const unique = new Map<string, PfMember>();
  for (const member of members) {
    if (unique.has(member.uan)) {
      warnings.push({ source: "pf", message: `Duplicate UAN ${member.uan} found in the PF ECR. The identifier is ambiguous; automatic matching must not use either row.` });
      continue;
    }
    unique.set(member.uan, member);
  }

  const parsed = [...unique.values()];
  if (parsed.length === 0) {
    throw new Error("No PF members could be read from this PDF. Check that it is a PF ECR with UAN rows.");
  }

  const printedMembers =
    parsePrintedNumber(pdf.text, "Total Members") ??
    parseAmount(pdf.text.match(/Total Members[\s\S]{0,40}?(\d[\d,]*)/i)?.[1] ?? null);
  const printedEe =
    parsePrintedNumber(pdf.text, "Total EPF Contribution") ??
    parseAmount(pdf.text.match(/Total EPF Contribution[\s\S]{0,40}?(\d[\d,]*(?:\.\d+)?)/i)?.[1] ?? null);
  const actualEe = parsed.reduce((sum, member) => sum + (member.eeShare ?? 0), 0);
  const reconciliation: ReconciliationCheck[] = [
    {
      label: "PF member count",
      expected: printedMembers,
      actual: parsed.length,
      ok: printedMembers === null || printedMembers === parsed.length,
    },
    {
      label: "PF EE share total",
      expected: printedEe,
      actual: actualEe,
      ok: printedEe === null || Math.abs(printedEe - actualEe) <= 1,
    },
  ];

  if (columns.length === 0) {
    warnings.push({
      source: "pf",
      message: "PF column headers were not recognised on every page. Rows were read with the fallback line parser.",
    });
  }

  return {
    members: parsed,
    warnings,
    reconciliation,
    establishment: firstMatch(pdf.text, /Name of Establishment\s+(.+)/i),
    wageMonth: firstMatch(pdf.text, /Wage Month\s+([A-Z]{3}-\d{4})/i),
  };
}
