import type { PdfItem, PdfLine, PdfPage } from "./pdfExtract.js";

export type Column = {
  key: string;
  label: string;
  x: number;
  right: number;
};

function headerScore(text: string, keywords: string[]): number {
  const upper = text.toUpperCase();
  return keywords.reduce((score, keyword) => score + (upper.includes(keyword) ? 1 : 0), 0);
}

export function mergeHeaderLines(lines: PdfLine[], index: number): { items: PdfItem[]; consumed: number } {
  const current = lines[index];
  if (!current) return { items: [], consumed: 1 };

  const items = [...current.items];
  let consumed = 1;
  const previous = lines[index - 1];
  if (previous && Math.abs(previous.y - current.y) <= 16 && previous.items.length > 0) {
    items.push(...previous.items);
  }
  const next = lines[index + 1];
  if (next && Math.abs(next.y - current.y) <= 16 && headerScore(next.text, ["WAGES", "DAYS", "REPOSITORY", "CONTRIBUTION"]) > 0) {
    items.push(...next.items);
    consumed = 2;
  }
  return { items, consumed };
}

export function buildColumns(items: PdfItem[], synonyms: Record<string, string[]>): Column[] {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const clusters: PdfItem[][] = [];

  for (const item of sorted) {
    const last = clusters[clusters.length - 1];
    const lastLeft = last ? Math.min(...last.map((part) => part.x)) : 0;
    // Merge stacked header fragments such as "Gross" above "Wages". Adjacent columns stay separate.
    if (last && Math.abs(item.x - lastLeft) <= 12) {
      last.push(item);
    } else {
      clusters.push([item]);
    }
  }

  const columns: Column[] = [];
  for (const cluster of clusters) {
    const ordered = [...cluster].sort((a, b) => b.y - a.y || a.x - b.x);
    const label = ordered.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
    const upper = label.toUpperCase();
    const ranked = Object.entries(synonyms)
      .flatMap(([key, words]) => words.map((word) => ({ key, word })))
      .filter((entry) => {
        if (upper.includes(entry.word)) return true;
        return entry.word.split(" ").every((part) => upper.includes(part));
      })
      .sort((a, b) => b.word.length - a.word.length);
    const key = ranked[0]?.key ?? "";
    if (!key) continue;
    columns.push({
      key,
      label,
      x: Math.min(...cluster.map((item) => item.x)),
      right: Math.max(...cluster.map((item) => item.x + item.width)),
    });
  }

  const unique = new Map<string, Column>();
  for (const column of columns) {
    const existing = unique.get(column.key);
    if (!existing) unique.set(column.key, column);
  }
  return [...unique.values()].sort((a, b) => a.x - b.x);
}

function columnForItem(item: PdfItem, columns: Column[]): Column | null {
  if (columns.length === 0) return null;
  const center = item.x + item.width / 2;
  const right = item.x + item.width;

  let best: Column | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const column of columns) {
    const overlap = Math.min(right, column.right + 8) - Math.max(item.x, column.x - 8);
    const distance = overlap > 0 ? 0 : Math.min(Math.abs(center - (column.x + column.right) / 2), Math.abs(right - column.right));
    if (distance < bestDistance) {
      best = column;
      bestDistance = distance;
    }
  }
  return bestDistance <= 36 ? best : null;
}

export function assignCells(line: PdfLine, columns: Column[]): Record<string, string> {
  const cells: Record<string, string[]> = {};
  for (const item of line.items) {
    const column = columnForItem(item, columns);
    if (!column) continue;
    cells[column.key] ??= [];
    cells[column.key]?.push(item.str);
  }
  return Object.fromEntries(Object.entries(cells).map(([key, values]) => [key, values.join(" ").trim()]));
}

export function findHeaderIndex(page: PdfPage, keywords: string[], minScore: number): number {
  return page.lines.findIndex((line) => headerScore(line.text, keywords) >= minScore);
}

export function numbersIn(text: string): string[] {
  return text.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? [];
}
