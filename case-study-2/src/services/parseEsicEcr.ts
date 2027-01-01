import { isIpNumber, normalizeId, parseAmount } from "./ids.js";
import { extractPdf, type PdfDocumentText, type PdfLine } from "./pdfExtract.js";
import { assignCells, buildColumns, mergeHeaderLines, type Column } from "./tableParse.js";
import type { EsicMember, ParseWarning, ReconciliationCheck } from "../types.js";

const ESIC_SYNONYMS: Record<string, string[]> = {
  ipNumber: ["IP NUMBER", "IP NO", "INSURANCE NUMBER"],
  name: ["IP NAME", "INSURED PERSON", "NAME"],
  days: ["NO. OF DAYS", "NO OF DAYS", "DAYS"],
  wages: ["TOTAL WAGES", "MONTHLY WAGES", "WAGES"],
  ipContribution: ["IP CONTRIBUTION", "EMPLOYEE CONTRIBUTION", "IP CONTR"],
  reason: ["REASON"],
};

export type EsicParseResult = {
  members: EsicMember[];
  warnings: ParseWarning[];
  reconciliation: ReconciliationCheck[];
  employerCode: string;
  wageMonth: string;
};

function fallbackMember(line: PdfLine, page: number): EsicMember | null {
  const ipMatch = line.text.match(/\b(\d{10,17})\b/);
  if (!ipMatch) return null;
  const ipNumber = ipMatch[1] ?? "";
  if (!isIpNumber(ipNumber) || ipNumber.length === 12 && line.text.includes("UAN")) return null;
  const after = line.text.slice((ipMatch.index ?? 0) + ipNumber.length).trim();
  const tokens = after.split(/\s+/).filter((token) => token !== "-");
  const amountTokens: string[] = [];
  while (tokens.length > 0 && /^-?\d[\d,]*(?:\.\d+)?$/.test(tokens[tokens.length - 1] ?? "")) {
    amountTokens.unshift(tokens.pop() ?? "");
  }
  const keptAmounts = amountTokens.length > 3 ? amountTokens.slice(-3) : amountTokens;
  const nums = keptAmounts.map((value) => parseAmount(value)).filter((value): value is number => value !== null);
  const name = [...tokens, ...(amountTokens.length > 3 ? amountTokens.slice(0, -3) : [])].join(" ");
  if (!/[A-Za-z]/.test(name)) return null;
  return {
    ipNumber,
    name,
    wages: nums.length >= 2 ? nums[1] ?? null : null,
    ipContribution: nums.length >= 3 ? nums[2] ?? null : nums[nums.length - 1] ?? null,
    page,
  };
}

function memberFromCells(cells: Record<string, string>, page: number): EsicMember | null {
  const ipNumber = normalizeId(cells.ipNumber ?? "");
  if (!isIpNumber(ipNumber)) return null;
  return {
    ipNumber,
    name: cells.name ?? "",
    wages: parseAmount(cells.wages),
    ipContribution: parseAmount(cells.ipContribution),
    page,
  };
}

function parsePrintedNumber(text: string, label: string): number | null {
  const pattern = new RegExp(`${label}\\s*[:]?\\s*([\\d,]+(?:\\.\\d+)?)`, "i");
  return parseAmount(text.match(pattern)?.[1] ?? null);
}

export async function parseEsicEcr(
  filePath: string,
  onPage?: (page: number, total: number) => void | Promise<void>,
): Promise<EsicParseResult> {
  const pdf = await extractPdf(filePath, onPage);
  return parseEsicDocument(pdf);
}

export function parseEsicDocument(pdf: PdfDocumentText): EsicParseResult {
  const warnings: ParseWarning[] = [];
  const members: EsicMember[] = [];
  let columns: Column[] = [];

  for (const page of pdf.pages) {
    const headerIndex = page.lines.findIndex(
      (line) => /IP\s*NUMBER/i.test(line.text) && /IP\s*NAME|CONTRIBUTION/i.test(line.text),
    );
    if (headerIndex >= 0) {
      const merged = mergeHeaderLines(page.lines, headerIndex);
      const built = buildColumns(merged.items, ESIC_SYNONYMS);
      if (built.some((column) => column.key === "ipNumber") && built.some((column) => column.key === "ipContribution")) {
        columns = built;
      }
    }

    for (const line of page.lines) {
      if (/total ip contribution|contribution history|printed on|employees' state|page \d+ of/i.test(line.text)) continue;
      const positional = columns.length > 0 ? memberFromCells(assignCells(line, columns), page.pageNumber) : null;
      const member = positional ?? fallbackMember(line, page.pageNumber);
      if (!member) continue;
      members.push(member);
    }
  }

  const unique = new Map<string, EsicMember>();
  for (const member of members) {
    if (unique.has(member.ipNumber)) {
      warnings.push({
        source: "esic",
        message: `Duplicate IP Number ${member.ipNumber} found in the ESIC ECR. The identifier is ambiguous; automatic matching must not use either row.`,
      });
      continue;
    }
    unique.set(member.ipNumber, member);
  }

  const parsed = [...unique.values()];
  if (parsed.length === 0) {
    throw new Error("No ESIC members could be read from this PDF. Check that it is an ESIC ECR with IP Number rows.");
  }

  const printedIp =
    parsePrintedNumber(pdf.text, "Total IP Contribution") ??
    parseAmount(pdf.text.match(/Total IP Contribution[\s\S]{0,120}?(\d[\d,]*(?:\.\d+)?)/i)?.[1] ?? null);
  const actualIp = parsed.reduce((sum, member) => sum + (member.ipContribution ?? 0), 0);
  const reconciliation: ReconciliationCheck[] = [
    {
      label: "ESIC IP contribution total",
      expected: printedIp,
      actual: actualIp,
      ok: printedIp === null || Math.abs(printedIp - actualIp) <= 1,
    },
    {
      label: "ESIC member count",
      expected: null,
      actual: parsed.length,
      ok: true,
    },
  ];

  return {
    members: parsed,
    warnings,
    reconciliation,
    employerCode: pdf.text.match(/Contribution History Of\s+(\d+)/i)?.[1] ?? "",
    wageMonth: pdf.text.match(/for\s+([A-Za-z]{3}\d{4})/i)?.[1] ?? "",
  };
}
