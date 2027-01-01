import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { config } from "../config.js";
import { processRun } from "../services/processor.js";
import { toCsv, writeReport } from "../services/report.js";
import { getRun, listRuns, reportPath, saveRun } from "../services/store.js";
import type { RunRecord } from "../types.js";

const upload = multer({
  dest: config.uploadDir,
  limits: { fileSize: config.maxFileBytes, files: 3 },
});

export const runsRouter = Router();

function publicRun(run: RunRecord) {
  return {
    id: run.id,
    name: run.name,
    status: run.status,
    progress: run.progress,
    stage: run.stage,
    error: run.error,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    result: run.result,
  };
}

async function assertMagic(filePath: string, kind: "pdf" | "xlsx" | "csv"): Promise<void> {
  const handle = await fs.open(filePath, "r");
  const buffer = Buffer.alloc(8);
  await handle.read(buffer, 0, 8, 0);
  await handle.close();
  if (kind === "pdf" && buffer.subarray(0, 4).toString("utf8") !== "%PDF") {
    throw new Error("The ECR file is not a readable PDF.");
  }
  if (kind === "xlsx" && buffer.subarray(0, 2).toString("utf8") !== "PK") {
    throw new Error("The wagesheet is not a readable Excel .xlsx file.");
  }
}

function classifyWagesheet(originalName: string): "xlsx" | "csv" {
  const ext = path.extname(originalName).toLowerCase();
  if (ext === ".xlsx") return "xlsx";
  if (ext === ".csv") return "csv";
  throw new Error("Wagesheet must be an .xlsx or .csv file.");
}

function classifyPdf(originalName: string, label: string): void {
  if (path.extname(originalName).toLowerCase() !== ".pdf") {
    throw new Error(`${label} must be a PDF file.`);
  }
}

runsRouter.get("/", async (_req, res, next) => {
  try {
    const runs = await listRuns();
    res.json({ runs: runs.map(publicRun) });
  } catch (error) {
    next(error);
  }
});

runsRouter.post(
  "/",
  upload.fields([
    { name: "wagesheet", maxCount: 1 },
    { name: "pfEcr", maxCount: 1 },
    { name: "esicEcr", maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const wagesheet = files?.wagesheet?.[0];
      const pfEcr = files?.pfEcr?.[0];
      const esicEcr = files?.esicEcr?.[0];
      if (!wagesheet || !pfEcr || !esicEcr) {
        res.status(400).json({ error: "Please upload all three files: wagesheet, PF ECR, and ESIC ECR." });
        return;
      }

      classifyPdf(pfEcr.originalname, "PF ECR");
      classifyPdf(esicEcr.originalname, "ESIC ECR");
      const sheetKind = classifyWagesheet(wagesheet.originalname);
      await assertMagic(wagesheet.path, sheetKind);
      await assertMagic(pfEcr.path, "pdf");
      await assertMagic(esicEcr.path, "pdf");

      const id = randomUUID();
      const runDir = path.join(config.uploadDir, id);
      await fs.mkdir(runDir, { recursive: true });
      const stored = {
        wagesheet: path.join(runDir, `wagesheet${path.extname(wagesheet.originalname).toLowerCase()}`),
        pfEcr: path.join(runDir, "pf-ecr.pdf"),
        esicEcr: path.join(runDir, "esic-ecr.pdf"),
      };
      await fs.rename(wagesheet.path, stored.wagesheet);
      await fs.rename(pfEcr.path, stored.pfEcr);
      await fs.rename(esicEcr.path, stored.esicEcr);

      const now = new Date().toISOString();
      const run: RunRecord = {
        id,
        name: typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : "ECR verification",
        status: "QUEUED",
        progress: 0,
        stage: "Queued",
        error: null,
        createdAt: now,
        updatedAt: now,
        files: stored,
        result: null,
      };
      await saveRun(run);
      void processRun(id);
      res.status(202).json({
        runId: id,
        message: "Files received. Verification continues in the background.",
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upload failed.";
      res.status(400).json({ error: message });
    }
  },
);

runsRouter.post("/sample", async (_req, res, next) => {
  try {
    const id = randomUUID();
    const runDir = path.join(config.uploadDir, id);
    await fs.mkdir(runDir, { recursive: true });
    const stored = {
      wagesheet: path.join(runDir, "wagesheet.xlsx"),
      pfEcr: path.join(runDir, "pf-ecr.pdf"),
      esicEcr: path.join(runDir, "esic-ecr.pdf"),
    };
    await fs.copyFile(path.join(config.sampleDir, "Sample_Wagesheet_Aug25.xlsx"), stored.wagesheet);
    await fs.copyFile(path.join(config.sampleDir, "PF ECR AUG-25 SAMPLE.pdf"), stored.pfEcr);
    await fs.copyFile(path.join(config.sampleDir, "ESIC ECR AUG-25 SAMPLE.pdf"), stored.esicEcr);

    const now = new Date().toISOString();
    const run: RunRecord = {
      id,
      name: "Sample Aug-25",
      status: "QUEUED",
      progress: 0,
      stage: "Queued",
      error: null,
      createdAt: now,
      updatedAt: now,
      files: stored,
      result: null,
    };
    await saveRun(run);
    void processRun(id);
    res.status(202).json({ runId: id, message: "Sample files queued." });
  } catch (error) {
    next(error);
  }
});

runsRouter.get("/:id", async (req, res, next) => {
  try {
    const run = await getRun(req.params.id);
    if (!run) {
      res.status(404).json({ error: "Verification run not found." });
      return;
    }
    res.json({ run: publicRun(run) });
  } catch (error) {
    next(error);
  }
});

runsRouter.get("/:id/report.xlsx", async (req, res, next) => {
  try {
    const run = await getRun(req.params.id);
    if (!run || run.status !== "COMPLETED" || !run.result) {
      res.status(404).json({ error: "Report is not ready yet." });
      return;
    }

    // The JSON run record is durable; rebuild the derived XLSX if it was lost or
    // removed independently, rather than exposing a broken download link.
    const filePath = reportPath(run.id);
    try {
      await fs.access(filePath);
    } catch {
      await writeReport(run.result, filePath);
    }
    const report = await fs.readFile(filePath);
    res.status(200);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="ecr-verification-${run.id}.xlsx"`);
    res.setHeader("Content-Length", String(report.byteLength));
    res.end(report);
  } catch (error) {
    console.error("XLSX report download failed:", error);
    next(error);
  }
});

runsRouter.get("/:id/report.csv", async (req, res, next) => {
  try {
    const run = await getRun(req.params.id);
    if (!run?.result || run.status !== "COMPLETED") {
      res.status(404).json({ error: "Report is not ready yet." });
      return;
    }
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="ecr-verification-${run.id}.csv"`);
    res.send(toCsv(run.result));
  } catch (error) {
    next(error);
  }
});
