import fs from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { normalizeId, parseAmount } from "./ids.js";
import type { ParseWarning, WagesheetEmployee } from "../types.js";

const HEADER_SYNONYMS: Record<string, string[]> = {
  name: ["NAME", "EMPLOYEE NAME", "MEMBER NAME"],
  uan: ["UAN", "UAN NUMBER", "UAN NO"],
  ipNumber: ["IP NUMBER", "IP NO", "IP", "ESIC NUMBER", "INSURANCE NUMBER"],
  agency: ["AGENCY", "VENDOR", "CONTRACTOR"],
  state: ["STATE"],
  esicAmount: ["ESIC @ 0.75%", "ESIC", "ESIC 0.75", "EMPLOYEE ESIC"],
  pfAmount: ["PF @ 12%", "PF", "PF 12", "EMPLOYEE PF", "EPF"],
};

function headerKey(value: string): string | null {
  const upper = value.toUpperCase().replace(/\s+/g, " ").trim();
  for (const [key, synonyms] of Object.entries(HEADER_SYNONYMS)) {
    if (synonyms.some((synonym) => upper === synonym || upper.includes(synonym))) return key;
  }
  return null;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "text" in value && typeof value.text === "string") return value.text;
  if (typeof value === "object" && "result" in value) return cellText(value.result as ExcelJS.CellValue);
  return String(value).trim();
}

function mapHeader(row: string[]): Record<string, number> | null {
  const mapping: Record<string, number> = {};
  row.forEach((cell, index) => {
    const key = headerKey(cell);
    if (key && mapping[key] === undefined) mapping[key] = index;
  });
  if (mapping.name === undefined || (mapping.uan === undefined && mapping.ipNumber === undefined)) return null;
  return mapping;
}

function rowToEmployee(row: string[], mapping: Record<string, number>, rowNumber: number): WagesheetEmployee | null {
  const name = mapping.name !== undefined ? row[mapping.name] ?? "" : "";
  const uan = mapping.uan !== undefined ? normalizeId(row[mapping.uan] ?? "") : "";
  const ipNumber = mapping.ipNumber !== undefined ? normalizeId(row[mapping.ipNumber] ?? "") : "";
  if (!name && !uan && !ipNumber) return null;
  return {
    rowNumber,
    name: name.trim(),
    uan,
    ipNumber,
    agency: mapping.agency !== undefined ? (row[mapping.agency] ?? "").trim() : "",
    state: mapping.state !== undefined ? (row[mapping.state] ?? "").trim() : "",
    esicAmount: mapping.esicAmount !== undefined ? parseAmount(row[mapping.esicAmount]) : null,
    pfAmount: mapping.pfAmount !== undefined ? parseAmount(row[mapping.pfAmount]) : null,
  };
}

async function readXlsx(filePath: string): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch {
    throw new Error("The wagesheet Excel file could not be read. It may be corrupt or not a real .xlsx file.");
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("The wagesheet has no worksheet.");
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      values[colNumber - 1] = cellText(cell.value);
    });
    rows.push(values.map((value) => value ?? ""));
  });
  return rows;
}

function parseCsvText(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? "";
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) { quoted = true; continue; }
    if (ch === ",") { row.push(field.trim()); field = ""; continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(field.trim()); field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }

  if (quoted) throw new Error("The wagesheet CSV contains an unclosed quoted field.");
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

async function readCsv(filePath: string): Promise<string[][]> {
  const text = await fs.readFile(filePath, "utf8");
  return parseCsvText(text.replace(/^\\uFEFF/, ""));
}

export async function parseWagesheet(filePath: string): Promise<{ employees: WagesheetEmployee[]; warnings: ParseWarning[] }> {
  const ext = path.extname(filePath).toLowerCase();
  const rows = ext === ".csv" ? await readCsv(filePath) : await readXlsx(filePath);
  if (rows.length === 0) throw new Error("The wagesheet is empty.");

  let headerIndex = -1;
  let mapping: Record<string, number> | null = null;
  for (let i = 0; i < Math.min(rows.length, 25); i += 1) {
    mapping = mapHeader(rows[i] ?? []);
    if (mapping) {
      headerIndex = i;
      break;
    }
  }
  if (!mapping || headerIndex < 0) {
    throw new Error("The wagesheet header was not found. Expected columns such as Name, UAN, IP Number, ESIC @ 0.75%, PF @ 12%.");
  }

  const missingRequired = [
    mapping.pfAmount === undefined ? "PF amount" : null,
    mapping.esicAmount === undefined ? "ESIC amount" : null,
  ].filter((value): value is string => value !== null);
  if (missingRequired.length > 0) {
    throw new Error(`The wagesheet is missing required column(s): ${missingRequired.join(", ")}. Reconciliation cannot be performed safely.`);
  }

  const warnings: ParseWarning[] = [];

  const employees: WagesheetEmployee[] = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const employee = rowToEmployee(rows[i] ?? [], mapping, i + 1);
    if (employee) employees.push(employee);
  }
  if (employees.length === 0) throw new Error("The wagesheet has a header but no employee rows.");

  const seenUan = new Set<string>();
  const seenIp = new Set<string>();
  for (const employee of employees) {
    if (employee.uan) {
      if (seenUan.has(employee.uan)) warnings.push({ source: "wagesheet", message: `Duplicate UAN ${employee.uan} on row ${employee.rowNumber}.` });
      seenUan.add(employee.uan);
    }
    if (employee.ipNumber) {
      if (seenIp.has(employee.ipNumber)) {
        warnings.push({ source: "wagesheet", message: `Duplicate IP Number ${employee.ipNumber} on row ${employee.rowNumber}.` });
      }
      seenIp.add(employee.ipNumber);
    }
  }

  return { employees, warnings };
}
