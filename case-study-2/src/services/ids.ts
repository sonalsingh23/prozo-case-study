export function normalizeId(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Math.round(value));
  }

  let text = String(value).trim();
  if (!text) return "";

  if (/e\+/i.test(text)) {
    const numeric = Number(text);
    if (Number.isFinite(numeric)) text = String(Math.round(numeric));
  }

  text = text.replace(/\.0+$/, "");
  return text.replace(/[^\d]/g, "");
}

export function isUan(value: string): boolean {
  return /^\d{12}$/.test(value);
}

export function isIpNumber(value: string): boolean {
  return /^\d{10,17}$/.test(value);
}

export function parseAmount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;

  const match = String(value).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const amount = Number(match[0]);
  return Number.isFinite(amount) ? amount : null;
}

export function amountsMatch(left: number | null, right: number | null, tolerance: number): boolean {
  if (left === null || right === null) return false;
  return Math.abs(left - right) <= tolerance;
}

export function formatMoney(value: number | null): string {
  if (value === null) return "—";
  return `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
