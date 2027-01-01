import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

const root = process.cwd();
const children = [];
const base1 = "http://127.0.0.1:35101";
const base2 = "http://127.0.0.1:35102";

async function startServer(cwd, port, extraEnv = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd, env: { ...process.env, PORT: String(port), ...extraEnv }, stdio: "inherit",
  });
  children.push(child);
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Server ${port} exited: ${child.exitCode}`);
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch {}
    await delay(250);
  }
  throw new Error(`Server ${port} did not become healthy`);
}

const browser = await chromium.launch({ headless: true });
try {
  await startServer(path.join(root, "backend"), 35101, { UPLOAD_DIR: path.join(root, "backend", ".e2e-uploads") });
  await startServer(path.join(root, "case-study-2"), 35102, {
    PROZO_UPLOAD_DIR: path.join(root, "case-study-2", ".e2e-uploads"),
    PROZO_DATA_DIR: path.join(root, "case-study-2", ".e2e-runs"),
  });

  {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base1);
    await page.getByText("Server ready").waitFor();
    await page.locator("#file-input").setInputFiles(path.join(root, "test_data/case-study-1/No Shipment ccaptured_png.rf.7xveM0Q6aPacgoxworum.png"));
    await page.locator("#job-name").fill("Browser E2E parcel batch");
    await page.getByRole("button", { name: "Start extraction" }).click();
    await page.getByText("Browser E2E parcel batch", { exact: true }).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector("#progress-text")?.textContent || "").includes("COMPLETED"), null, { timeout: 180000 });
    await page.locator("#results-body tr").first().waitFor();
    if (!(await page.locator("#results-body").innerText()).includes("No Shipment")) throw new Error("Case Study 1 results row missing");
    const csvWait = page.waitForEvent("download");
    await page.locator("#csv-link").click();
    if (!(await csvWait).suggestedFilename().endsWith(".csv")) throw new Error("Case Study 1 CSV filename invalid");
    await page.reload();
    await page.getByText("Browser E2E parcel batch", { exact: true }).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector("#progress-text")?.textContent || "").includes("COMPLETED"));
    if (errors.length) throw new Error("Case Study 1 page errors: " + errors.join("; "));
    await context.close();
    console.log("PASS Case Study 1: browser upload, progress, results, CSV, reload/reopen");
  }

  {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base2);
    await page.getByText("Server ready").waitFor();
    await page.getByRole("button", { name: "Use provided sample files" }).click();
    await page.getByText("Sample Aug-25", { exact: true }).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector("#progress-text")?.textContent || "").includes("100%"), null, { timeout: 120000 });
    await page.getByText("DINESH PRASAD", { exact: true }).waitFor({ timeout: 15000 });
    const xlsxWait = page.waitForEvent("download");
    await page.locator("#xlsx-link").click();
    if (!(await xlsxWait).suggestedFilename().endsWith(".xlsx")) throw new Error("Case Study 2 XLSX filename invalid");
    const csvWait = page.waitForEvent("download");
    await page.locator("#csv-link").click();
    if (!(await csvWait).suggestedFilename().endsWith(".csv")) throw new Error("Case Study 2 CSV filename invalid");
    await page.reload();
    await page.getByText("Sample Aug-25", { exact: true }).waitFor({ timeout: 15000 });
    await page.getByText("DINESH PRASAD", { exact: true }).waitFor({ timeout: 15000 });
    if (errors.length) throw new Error("Case Study 2 page errors: " + errors.join("; "));
    await context.close();
    console.log("PASS Case Study 2: sample, progress, verdicts, CSV/XLSX, reload/reopen");
  }
} finally {
  await browser.close();
  for (const child of children) child.kill("SIGTERM");
}
