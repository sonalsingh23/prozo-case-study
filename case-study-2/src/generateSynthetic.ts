import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

type Person = {
  name: string;
  ecrName: string;
  uan: string;
  ip: string;
  pf: number;
  esic: number;
  pfDeposited: number;
  esicDeposited: number;
  inPf: boolean;
  inEsic: boolean;
};

function pdfEscape(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildPdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push("PAGES_PLACEHOLDER");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  for (const lines of pages) {
    const content = lines
      .map((line, index) => `BT /F1 9 Tf 36 ${760 - index * 14} Td (${pdfEscape(line)}) Tj ET`)
      .join("\n");
    const contentId = objects.length + 1;
    objects.push(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    const pageId = objects.length + 1;
    pageIds.push(pageId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    );
  }

  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

function people(): Person[] {
  const rows: Person[] = [];
  const count = Number(process.env.SYNTHETIC_EMPLOYEES ?? 80);
  if (!Number.isInteger(count) || count < 80 || count > 5000) {
    throw new Error(`SYNTHETIC_EMPLOYEES must be an integer from 80 to 5000; received ${process.env.SYNTHETIC_EMPLOYEES}`);
  }
  for (let i = 1; i <= count; i += 1) {
    const wages = 10000 + i * 10;
    const pf = Math.round(wages * 0.12);
    const esic = Math.round(wages * 0.0075);
    rows.push({
      name: i === 7 ? "DINESH PRASAD" : i === 8 ? "REKHA SHARMA" : `WORKER ${String(i).padStart(3, "0")}`,
      ecrName: i === 7 ? "DEVENDRA PRASAD" : i === 8 ? "RENU SHARMA" : i === 12 ? "WORKER 012" : `WORKER ${String(i).padStart(3, "0")}`,
      uan: String(999912340000 + i),
      ip: String(9912340000 + i),
      pf,
      esic,
      pfDeposited: i === 11 ? pf - 300 : pf,
      esicDeposited: i === 15 ? esic - 20 : esic,
      inPf: i !== 9,
      inEsic: i !== 9 && i !== 10,
    });
  }
  return rows;
}

async function main(): Promise<void> {
  const outDir = path.join(config.sampleDir, "synthetic");
  await fs.mkdir(outDir, { recursive: true });
  const rows = people();

  const csv = [
    "Name,UAN,IP Number,Agency,State,ESIC @ 0.75%,PF @ 12%",
    ...rows.map((row) => `${row.name},${row.uan},${row.ip},Sample Agency,Bihar,${row.esic},${row.pf}`),
  ].join("\n");
  await fs.writeFile(path.join(outDir, "wagesheet.csv"), csv);

  const pfMembers = rows.filter((row) => row.inPf);
  const pfPages: string[][] = [];
  for (let i = 0; i < pfMembers.length; i += 25) {
    const slice = pfMembers.slice(i, i + 25);
    const lines = [
      "ELECTRONIC CHALLAN CUM RETURN (ECR)",
      "Name of Establishment SYNTHETIC STAFFING",
      "Wage Month AUG-2025",
      `Total Members ${pfMembers.length}`,
      `Total EPF Contribution ${pfMembers.reduce((sum, row) => sum + row.pfDeposited, 0)}`,
      "Member Details :",
      "Sl. No. UAN Name as per ECR Name as per UAN Repository Gross Wages EPF Wages EPS Wages EDLI Wages EE EPS ER NCP Days",
      ...slice.map((row, index) => {
        const wages = 10000 + (Number(row.uan.slice(-3)) || 0) * 10;
        return `${i + index + 1} ${row.uan} ${row.ecrName} ${row.ecrName} ${wages} ${wages} ${wages} ${wages} ${row.pfDeposited} 100 50 0`;
      }),
    ];
    pfPages.push(lines);
  }
  await fs.writeFile(path.join(outDir, "pf-ecr.pdf"), buildPdf(pfPages));

  const esicMembers = rows.filter((row) => row.inEsic);
  const esicPages: string[][] = [];
  for (let i = 0; i < esicMembers.length; i += 25) {
    const slice = esicMembers.slice(i, i + 25);
    const header =
      i === 0
        ? [
            "Employees' State Insurance Corporation",
            "Contribution History Of 99000000000000999 for Aug2025",
            `Total IP Contribution ${esicMembers.reduce((sum, row) => sum + row.esicDeposited, 0).toFixed(2)}`,
            "SNo. Is Disable IP Number IP Name No. Of Days Total Wages IP Contribution Reason",
          ]
        : ["SNo. Is Disable IP Number IP Name No. Of Days Total Wages IP Contribution Reason"];
    esicPages.push([
      ...header,
      ...slice.map((row, index) => `${i + index + 1} - ${row.ip} ${row.ecrName} 30 12000.00 ${row.esicDeposited.toFixed(2)} -`),
    ]);
  }
  await fs.writeFile(path.join(outDir, "esic-ecr.pdf"), buildPdf(esicPages));
  console.log(`Wrote ${rows.length} synthetic employees to ${outDir} (${pfPages.length} PF pages, ${esicPages.length} ESIC pages)`);
}

await main();
