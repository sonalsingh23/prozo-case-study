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
