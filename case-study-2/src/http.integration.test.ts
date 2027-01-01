import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs/promises";
import path from "node:path";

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
