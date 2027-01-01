import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { extractPdf } from "./pdfExtract.js";
import { parsePfDocument } from "./parsePfEcr.js";
import { parseEsicDocument } from "./parseEsicEcr.js";

const fixtureDir = path.resolve(process.cwd(), "../test_data/case-study-2");

test("PDF integration: sample PF and ESIC ECRs retain page boundaries and readable text", async () => {
  const pf = await extractPdf(path.join(fixtureDir, "PF ECR AUG-25 SAMPLE.pdf"));
  const esic = await extractPdf(path.join(fixtureDir, "ESIC ECR AUG-25 SAMPLE.pdf"));
  assert.ok(pf.pageCount >= 1);
  assert.equal(pf.pages.length, pf.pageCount);
  assert.ok(pf.pages.every((page, index) => page.pageNumber === index + 1));
  assert.ok(pf.text.length > 100);
  assert.ok(esic.pageCount >= 1);
  assert.equal(esic.pages.length, esic.pageCount);
  assert.ok(esic.pages.every((page, index) => page.pageNumber === index + 1));
  assert.ok(esic.text.length > 100);
});

test("PDF parser: duplicate UANs are warned and not silently counted twice", () => {
  const pdf = {
    pageCount: 2,
    pages: [
      { pageNumber: 1, text: "UAN NAME AS PER ECR EE SHARE\n123456789012 Amit Kumar 1200", lines: [
        { y: 700, text: "UAN NAME AS PER ECR EE SHARE", items: [] },
        { y: 680, text: "123456789012 Amit Kumar 1200", items: [] },
      ] },
      { pageNumber: 2, text: "123456789012 Amit Kumar 1200", lines: [
        { y: 680, text: "123456789012 Amit Kumar 1200", items: [] },
      ] },
    ],
    text: "UAN NAME AS PER ECR EE SHARE\n123456789012 Amit Kumar 1200\n123456789012 Amit Kumar 1200",
  };
  const result = parsePfDocument(pdf);
  assert.equal(result.members.filter((member) => member.uan === "123456789012").length, 1);
  assert.ok(result.warnings.some((warning) => warning.message.includes("Duplicate UAN")));
});

test("PDF parser: duplicate IP numbers are warned and not silently counted twice", () => {
  const pdf = {
    pageCount: 2,
    pages: [
      { pageNumber: 1, text: "IP NUMBER IP NAME IP CONTRIBUTION\n1234567890 Amit Kumar 90", lines: [
        { y: 700, text: "IP NUMBER IP NAME IP CONTRIBUTION", items: [] },
        { y: 680, text: "1234567890 Amit Kumar 90", items: [] },
      ] },
      { pageNumber: 2, text: "1234567890 Amit Kumar 90", lines: [
        { y: 680, text: "1234567890 Amit Kumar 90", items: [] },
      ] },
    ],
    text: "IP NUMBER IP NAME IP CONTRIBUTION\n1234567890 Amit Kumar 90\n1234567890 Amit Kumar 90",
  };
  const result = parseEsicDocument(pdf);
  assert.equal(result.members.filter((member) => member.ipNumber === "1234567890").length, 1);
  assert.ok(result.warnings.some((warning) => warning.message.includes("Duplicate IP Number")));
});

test("PDF parser regression: PF and ESIC parsers process 300-page ECR documents", () => {
  const pfPages = Array.from({ length: 300 }, (_, index) => {
    const serial = String(index + 1).padStart(2, "0");
    const uan = String(100000000000 + index);
    const line = `UAN ${uan} Employee ${serial} 10000 8500 8500 10000 1020 0 0 0 0`;
    return { pageNumber: index + 1, text: line, lines: [{ y: 680, text: line, items: [] }] };
  });
  const esicPages = Array.from({ length: 300 }, (_, index) => {
    const serial = String(index + 1).padStart(2, "0");
    const ip = String(1000000000 + index);
    const line = `${ip} Employee ${serial} 26 10000 75`;
    return { pageNumber: index + 1, text: line, lines: [{ y: 680, text: line, items: [] }] };
  });
  const pfDoc = { pageCount: 300, pages: pfPages, text: pfPages.map((page) => page.text).join("\n") };
  const esicDoc = { pageCount: 300, pages: esicPages, text: esicPages.map((page) => page.text).join("\n") };

  const pf = parsePfDocument(pfDoc);
  const esic = parseEsicDocument(esicDoc);
  assert.equal(pf.members.length, 300);
  assert.equal(esic.members.length, 300);
  assert.equal(pf.members[0]?.page, 1);
  assert.equal(pf.members[299]?.page, 300);
  assert.equal(esic.members[0]?.page, 1);
  assert.equal(esic.members[299]?.page, 300);
});
