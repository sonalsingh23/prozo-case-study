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
    await page.locator("#results-title").waitFor({ state: "visible", timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector("#progress-text")?.textContent || "").includes("COMPLETED"), null, { timeout: 180000 });
    await page.locator("#results-body tr").first().waitFor();
    if (!(await page.locator("#results-body").innerText()).includes("No Shipment")) throw new Error("Case Study 1 results row missing");
    const csvWait = page.waitForEvent("download");
    await page.locator("#csv-link").click();
    if (!(await csvWait).suggestedFilename().endsWith(".csv")) throw new Error("Case Study 1 CSV filename invalid");
    await page.reload();
    await page.locator("#results-title").waitFor({ state: "visible", timeout: 15000 });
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
    await page.locator("#results-title").filter({ hasText: "Sample Aug-25" }).waitFor({ state: "visible", timeout: 15000 });
    await page.waitForFunction(() => (document.querySelector("#progress-text")?.textContent || "").includes("Completed · 100%"), null, { timeout: 120000 });
    await page.getByText("DINESH PRASAD", { exact: true }).waitFor({ timeout: 15000 });
    async function assertReportDownload(selector, extension, endpoint) {
      const link = page.locator(selector);
      await page.waitForFunction(({ selector, endpoint }) => {
        const href = document.querySelector(selector)?.getAttribute("href") || "";
        return href.includes(endpoint);
      }, { selector, endpoint }, { timeout: 15000 });
      const href = await link.getAttribute("href");
      const expectedUrl = new URL(href, page.url()).href;
      const responsePromise = page.waitForResponse(response =>
        response.url() === expectedUrl && response.request().method() === "GET",
        { timeout: 30000 },
      );
      const downloadPromise = page.waitForEvent("download", { timeout: 30000 });
      await link.click();
      const [responseResult, downloadResult] = await Promise.allSettled([responsePromise, downloadPromise]);
      if (responseResult.status === "rejected") throw new Error(`Report request was not observed: ${responseResult.reason}`);
      const response = responseResult.value;
      if (!response.ok()) throw new Error(`Report endpoint ${endpoint} returned HTTP ${response.status()}: ${await response.text()}`);
      if (downloadResult.status === "rejected") throw new Error(`Report endpoint returned HTTP ${response.status()} but browser did not download: ${downloadResult.reason}`);
      if (!downloadResult.value.suggestedFilename().endsWith(extension)) {
        throw new Error(`Case Study 2 ${extension} filename invalid: ${downloadResult.value.suggestedFilename()}`);
      }
    }
    await assertReportDownload("#xlsx-link", ".xlsx", "/report.xlsx");
    await assertReportDownload("#csv-link", ".csv", "/report.csv");
    await page.reload();
    await page.locator("#results-title").filter({ hasText: "Sample Aug-25" }).waitFor({ state: "visible", timeout: 15000 });
    await page.getByText("DINESH PRASAD", { exact: true }).waitFor({ timeout: 15000 });
    if (errors.length) throw new Error("Case Study 2 page errors: " + errors.join("; "));
    await context.close();
    console.log("PASS Case Study 2: sample, progress, verdicts, CSV/XLSX, reload/reopen");
  }
} finally {
  await browser.close();
  for (const child of children) child.kill("SIGTERM");
}
