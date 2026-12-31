import fs from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export type PdfItem = {
  str: string;
  x: number;
  y: number;
  width: number;
};

export type PdfLine = {
  y: number;
  items: PdfItem[];
  text: string;
};

export type PdfPage = {
  pageNumber: number;
  lines: PdfLine[];
  text: string;
};

export type PdfDocumentText = {
  pageCount: number;
  pages: PdfPage[];
  text: string;
};

function groupLines(items: PdfItem[]): PdfLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfLine[] = [];

  for (const item of sorted) {
    const current = lines[lines.length - 1];
    if (current && Math.abs(current.y - item.y) <= 3.2) {
      current.items.push(item);
      current.y = (current.y + item.y) / 2;
    } else {
      lines.push({ y: item.y, items: [item], text: "" });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((item) => item.str).join(" ").replace(/\s+/g, " ").trim();
  }
  return lines;
}

export async function extractPdf(
  filePath: string,
  onPage?: (page: number, total: number) => void | Promise<void>,
): Promise<PdfDocumentText> {
  const buffer = await fs.readFile(filePath);
  if (buffer.subarray(0, 4).toString("utf8") !== "%PDF") {
    throw new Error("This file is not a readable PDF.");
  }

  let loadingTask;
  try {
    loadingTask = getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
    });
  } catch {
    throw new Error("The PDF could not be opened. It may be corrupt or password-protected.");
  }

  let doc;
  try {
    doc = await loadingTask.promise;
  } catch {
    throw new Error("The PDF could not be opened. It may be corrupt or password-protected.");
  }

  const pages: PdfPage[] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const raw of content.items) {
      if (!("str" in raw) || !raw.str.trim()) continue;
      items.push({
        str: raw.str.trim(),
        x: raw.transform[4] ?? 0,
        y: raw.transform[5] ?? 0,
        width: raw.width ?? 0,
      });
    }
    const lines = groupLines(items);
    pages.push({
      pageNumber,
      lines,
      text: lines.map((line) => line.text).join("\n"),
    });
    await onPage?.(pageNumber, doc.numPages);
  }

  const text = pages.map((page) => page.text).join("\n");
  if (!text.trim()) {
    throw new Error("This PDF has no readable text. Scanned image-only ECRs are not supported yet.");
  }

  return { pageCount: doc.numPages, pages, text };
}
