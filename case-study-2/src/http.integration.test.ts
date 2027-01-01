import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";

const port = 34179;
const base = `http://127.0.0.1:${port}`;

async function waitForServer(child: ChildProcess): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return;
    } catch { /* server is starting */ }
    await delay(250);
  }
  throw new Error("Server did not become healthy within 20 seconds.");
}

test("HTTP end-to-end: UI loads, sample run completes, CSV and XLSX exports download", async () => {
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(), env: { ...process.env, PORT: String(port) }, stdio: "ignore",
  });
  try {
    await waitForServer(child);
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /upload-form/);
    const started = await fetch(`${base}/api/runs/sample`, { method: "POST" });
    assert.equal(started.status, 202);
    const { runId } = await started.json() as { runId: string };
    let run: any;
    for (let attempt = 0; attempt < 240; attempt += 1) {
      const response = await fetch(`${base}/api/runs/${runId}`);
      assert.equal(response.status, 200);
      ({ run } = await response.json() as { run: any });
      if (run.status === "COMPLETED" || run.status === "FAILED") break;
      await delay(250);
    }
    assert.equal(run?.status, "COMPLETED", run?.error ?? "sample run did not complete");
    const csv = await fetch(`${base}/api/runs/${runId}/report.csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(await csv.text(), /PF status/);
    const xlsx = await fetch(`${base}/api/runs/${runId}/report.xlsx`);
    assert.equal(xlsx.status, 200);
    const bytes = Buffer.from(await xlsx.arrayBuffer());
    assert.equal(bytes.subarray(0, 2).toString("utf8"), "PK");
    assert.ok(bytes.length > 1000);
  } finally {
    child.kill("SIGTERM");
    await delay(300);
  }
});

async function validXlsxBytes(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Wagesheet");
  sheet.addRow(["Employee ID", "Employee Name", "Gross Wages"]);
  sheet.addRow(["E001", "Test Employee", 10000]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

test("HTTP upload validation rejects missing files, wrong types, and corrupt PDF/XLSX payloads", async () => {
  const validSheet = await validXlsxBytes();
  const temp = await fs.mkdtemp(path.join(process.cwd(), ".tmp-ecr-http-"));
  const invalidPort = port + 3;
  const invalidBase = `http://127.0.0.1:${invalidPort}`;
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(invalidPort),
      PROZO_UPLOAD_DIR: path.join(temp, "uploads"),
      PROZO_DATA_DIR: path.join(temp, "runs"),
    },
    stdio: "ignore",
  });
  try {
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
      try { if ((await fetch(`${invalidBase}/api/health`)).ok) break; } catch { /* starting */ }
      await delay(250);
    }

    const missing = await fetch(`${invalidBase}/api/runs`, { method: "POST", body: new FormData() });
    assert.equal(missing.status, 400);
    assert.match((await missing.json() as { error: string }).error, /all three files/i);

    const makeForm = (sheetName: string, sheetType: string, sheetBytes: string, pfName = "pf.pdf", pfBytes = "%PDF-1.4"): FormData => {
      const form = new FormData();
      form.append("wagesheet", new Blob([sheetBytes], { type: sheetType }), sheetName);
      form.append("pfEcr", new Blob([pfBytes], { type: "application/pdf" }), pfName);
      form.append("esicEcr", new Blob(["%PDF-1.4"], { type: "application/pdf" }), "esic.pdf");
      return form;
    };

    const wrongType = await fetch(`${invalidBase}/api/runs`, {
      method: "POST",
      body: makeForm("wagesheet.txt", "text/plain", "not a spreadsheet"),
    });
    assert.equal(wrongType.status, 400);
    assert.match((await wrongType.json() as { error: string }).error, /wagesheet must be an .xlsx or .csv/i);

    const corruptPdf = await fetch(`${invalidBase}/api/runs`, {
      method: "POST",
      body: (() => {
        const form = new FormData();
        form.append("wagesheet", new Blob([Uint8Array.from(validSheet)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "wagesheet.xlsx");
        form.append("pfEcr", new Blob(["not a PDF"], { type: "application/pdf" }), "pf.pdf");
        form.append("esicEcr", new Blob(["%PDF-1.4"], { type: "application/pdf" }), "esic.pdf");
        return form;
      })(),
    });
    assert.equal(corruptPdf.status, 400);
    assert.match((await corruptPdf.json() as { error: string }).error, /not a readable PDF/i);

    const corruptExcel = await fetch(`${invalidBase}/api/runs`, {
      method: "POST",
      body: makeForm("wagesheet.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "not an xlsx"),
    });
    assert.equal(corruptExcel.status, 400);
    assert.match((await corruptExcel.json() as { error: string }).error, /not a readable Excel/i);
  } finally {
    child.kill("SIGTERM");
    await delay(300);
    await fs.rm(temp, { recursive: true, force: true });
  }
});
