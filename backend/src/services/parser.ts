import type { ShipmentFields } from "../types.js";

const EMPTY_FIELDS: ShipmentFields = {
  awbNumber: null,
  weight: null,
  length: null,
  breadth: null,
  height: null,
};

export function parseShipmentText(rawText: string): ShipmentFields {
  const text = normalizeOcr(rawText);
  return sanitizeFields({
    awbNumber: extractAwb(text),
    weight: extractWeight(text),
    ...extractDimensions(text),
  });
}

export function pickBestFields(texts: string[]): ShipmentFields {
  const parsed = texts.map((text) => parseShipmentText(text));
  const votes = new Map<string, number>();
  for (const fields of parsed) {
    if (fields.awbNumber) votes.set(fields.awbNumber, (votes.get(fields.awbNumber) ?? 0) + 1);
  }

  let best: ShipmentFields = emptyFields();
  let bestScore = -1;
  for (const fields of parsed) {
    const score = scoreFields(fields, votes);
    if (score > bestScore) {
      best = fields;
      bestScore = score;
    }
  }

  // Keep a single OCR pass as the source of truth. Combining fields from
  // different crops can assemble a shipment record that never appeared in
  // any one recognition result.
  return sanitizeFields(best);
}

export function mergeFields(primary: ShipmentFields, fallback: ShipmentFields): ShipmentFields {
  return {
    awbNumber: primary.awbNumber ?? fallback.awbNumber,
    weight: primary.weight ?? fallback.weight,
    length: primary.length ?? fallback.length,
    breadth: primary.breadth ?? fallback.breadth,
    height: primary.height ?? fallback.height,
  };
}

export function emptyFields(): ShipmentFields {
  return { ...EMPTY_FIELDS };
}

export function hasAnyField(fields: ShipmentFields): boolean {
  return Boolean(fields.awbNumber || fields.weight || fields.length || fields.breadth || fields.height);
}

function normalizeOcr(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[|]/g, "I")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[×xX]/g, "x")
    .replace(/[–—]/g, "-")
    .replace(/@/g, "0")
    .replace(/©/g, "0")
    .replace(/Dimens\s*ion/gi, "Dimension");
}

function extractAwb(text: string): string | null {
  const labeled = [
    /(?:AWB(?:\s*No\.?)?|AWB[_\s-]*NO)\s*[:\-]?\s*([A-Z0-9][A-Z0-9_\-\/]{7,40})/i,
    /(?:Barcode(?:\s*1D)?)\s*[:\-]?\s*([A-Z0-9][A-Z0-9_\-\/]{7,40})/i,
    /(?:^|[^A-Za-z])AWB\s*[:\-]?\s*([A-Z0-9][A-Z0-9_\-\/]{7,40})/i,
  ];

  for (const pattern of labeled) {
    const match = text.match(pattern);
    const value = cleanAwb(match?.[1] ?? "");
    if (value) return value;
  }

  const numeric = text.match(/\b(\d{11,16})\b/g) ?? [];
  for (const candidate of numeric) {
    if (!looksLikeTimestamp(candidate)) return candidate;
  }

  const alpha = text.match(/\b([A-Z]{2,6}\d{8,16})\b/);
  return alpha?.[1] ?? null;
}

function cleanAwb(value: string): string | null {
  const cleaned = value
    .replace(/[^A-Z0-9_\-\/]/gi, "")
    .replace(/[Oo]/g, (ch, idx, src) => (/\d/.test(src[idx - 1] ?? "") || /\d/.test(src[idx + 1] ?? "") ? "0" : ch))
    .replace(/,.*$/, "")
    .trim();

  if (cleaned.length < 8) return null;
  // Reject OCR hallucinations that are ordinary words rather than shipment IDs.
  // Supported courier IDs may contain letters, but must include a substantial numeric run.
  if (!/\\d{8,}/.test(cleaned)) return null;
  if (looksLikeTimestamp(cleaned)) return null;
  if (/^(NOREAD|NULL|NONE)$/i.test(cleaned)) return null;
  return cleaned.toUpperCase();
}

function looksLikeTimestamp(value: string): boolean {
  return /^(20\d{12,})$/.test(value) || (/^(19|20)\d{2}(0[1-9]|1[0-2])/.test(value) && value.length >= 12);
}

function extractWeight(text: string): string | null {
  const labeled = text.match(
    /(?:Actual\s*Weight|A\.W\.?|Weight|Wt\.?)(?:\s*\(\s*kgs?\s*\))?\s*[:\-]?\s*[^\d\n]{0,8}([0-9]+(?:[.,][0-9]+)?)\s*(kgs?|gms?|g|kg)?/i,
  );
  if (!labeled?.[1]) return null;

  let amount = labeled[1].replace(",", ".");
  const unit = (labeled[2] ?? "").toLowerCase();

  // OCR often drops the decimal in values like 0.62 kg and reads 062kg.
  if (unit.startsWith("kg") && /^0\d{2}$/.test(amount)) {
    amount = `0.${amount.slice(1)}`;
  }

  if (unit.startsWith("kg")) return `${trimNumber(amount)} kg`;
  if (unit.startsWith("g")) return `${trimNumber(amount)} g`;

  const numeric = Number(amount);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  if (numeric >= 50) return `${trimNumber(amount)} g`;
  return `${trimNumber(amount)} kg`;
}

function extractDimensions(text: string): Pick<ShipmentFields, "length" | "breadth" | "height"> {
  const concatenated = text.match(
    /L\s*[:=]?\s*0*([0-9]{2,4})\s*[x*]?\s*H\s*[:=]?\s*0*([0-9]{2,4})\s*[x*]?\s*W\s*[:=]?\s*0*([0-9]{2,4})/i,
  );
  if (concatenated?.[1] && concatenated[2] && concatenated[3]) {
    return toDimensionFields(
      concatenated[1],
      concatenated[3],
      concatenated[2],
      guessUnit(concatenated[1], concatenated[2], concatenated[3], text),
    );
  }

  const lwhStar = text.match(
    /(?:L\s*\*?\s*W\s*\*?\s*H|L\s*W\s*H)\s*[:\-]?\s*0*([0-9]{2,4})\s*[*x]?\s*0*([0-9]{2,4})\s*[*x]\s*0*([0-9]{2,4})/i,
  );
  if (lwhStar?.[1] && lwhStar[2] && lwhStar[3]) {
    return toDimensionFields(lwhStar[1], lwhStar[2], lwhStar[3], guessUnit(lwhStar[1], lwhStar[2], lwhStar[3], text));
  }

  const lxbh = text.match(
    /(?:Dimension\s*)?\(?\s*L\s*x\s*B\s*x\s*H\s*\)?\s*[:\-]?\s*([0-9]+(?:\.[0-9]+)?)\s*x\s*([0-9]+(?:\.[0-9]+)?)\s*x\s*([0-9]+(?:\.[0-9]+)?)\s*(cm|mm)?/i,
  );
  if (lxbh?.[1] && lxbh[2] && lxbh[3]) {
    return toDimensionFields(lxbh[1], lxbh[2], lxbh[3], lxbh[4] ?? "cm");
  }

  const dimension = text.match(
    /Dimension(?:s)?\s*[:\-]?\s*[^0-9]{0,4}0*([0-9]+(?:\.[0-9]+)?)\s*x\s*[^0-9]{0,4}0*([0-9]+(?:\.[0-9]+)?)\s*x\s*[^0-9]{0,4}0*([0-9]+(?:\.[0-9]+)?)\s*(cm|mm)?/i,
  );
  if (dimension?.[1] && dimension[2] && dimension[3]) {
    return toDimensionFields(
      dimension[1],
      dimension[2],
      dimension[3],
      dimension[4] ?? guessUnit(dimension[1], dimension[2], dimension[3], text),
    );
  }

  return {
    length: matchLabeledMeasure(text, ["Length", "LENGTH", "L"]),
    breadth: matchLabeledMeasure(text, ["Width", "WIDTH", "Breadth", "W"]),
    height: matchLabeledMeasure(text, ["Height", "HEIGHT", "H"]),
  };
}

function matchLabeledMeasure(text: string, labels: string[]): string | null {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const short = label.length === 1;
    const prefix = short ? "(?:^|[^A-Za-z.])" : "(?:^|[^A-Za-z])";
    const separator = short ? "\\s*[:\\-]" : "\\s*[:\\-]?";
    const pattern = new RegExp(
      `${prefix}${escaped}(?:\\s*\\(\\s*(?:cm|mm)\\s*\\))?${separator}\\s*[^\\d\\n]{0,10}([0-9]+(?:[.,][0-9]+)?)\\s*(cm|mm)?`,
      "im",
    );
    const match = text.match(pattern);
    if (!match?.[1]) continue;
    const amount = Number(match[1].replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const unit = (match[2] ?? "cm").toLowerCase();
    return `${trimNumber(String(amount))} ${unit}`;
  }
  return null;
}

function toDimensionFields(
  length: string | undefined,
  breadth: string | undefined,
  height: string | undefined,
  unit: string,
): Pick<ShipmentFields, "length" | "breadth" | "height"> {
  return {
    length: formatMeasure(length, unit),
    breadth: formatMeasure(breadth, unit),
    height: formatMeasure(height, unit),
  };
}

function formatMeasure(value: string | undefined, unit: string): string | null {
  if (!value) return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return `${trimNumber(String(amount))} ${unit.toLowerCase()}`;
}

function guessUnit(a: string, b: string, c: string, text: string): string {
  if (/\bmm\b/i.test(text)) return "mm";
  if (/\bcm\b/i.test(text)) return "cm";
  const values = [a, b, c].map(Number);
  const padded = [a, b, c].some((value) => /^0\d{2,}$/.test(value));
  if (padded || values.some((value) => value >= 100) || values.every((value) => value >= 50)) return "mm";
  return "cm";
}

function trimNumber(value: string): string {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  return String(numeric);
}

function scoreFields(fields: ShipmentFields, votes: Map<string, number>): number {
  let score = 0;
  if (fields.awbNumber) {
    score += 5;
    score += (votes.get(fields.awbNumber) ?? 0) * 3;
    if (/^\d{10,16}$/.test(fields.awbNumber)) score += 4;
    if (fields.awbNumber.length > 18) score -= 4;
  }
  if (fields.weight) score += 1;
  if (fields.length) score += 1;
  if (fields.breadth) score += 1;
  if (fields.height) score += 1;
  return score;
}

function sanitizeFields(fields: ShipmentFields): ShipmentFields {
  return {
    awbNumber: fields.awbNumber && fields.awbNumber.length <= 24 ? fields.awbNumber : null,
    weight: fields.weight,
    length: plausibleMeasure(fields.length),
    breadth: plausibleMeasure(fields.breadth),
    height: plausibleMeasure(fields.height),
  };
}

function plausibleMeasure(value: string | null): string | null {
  if (!value) return null;
  const match = value.match(/^([0-9]+(?:\.[0-9]+)?)\s*(cm|mm)$/i);
  if (!match?.[1] || !match[2]) return value;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === "cm" && (amount < 0.8 || amount > 180)) return null;
  if (unit === "mm" && (amount < 8 || amount > 1800)) return null;
  return value;
}
