import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import prisma from "../config/database.js";
import { env } from "../config/env.js";
import { uploadImages } from "../middleware/upload.js";
import { buildJobCsv } from "../services/csvExport.js";
import { kickQueue } from "../services/queue.js";

export const jobsRouter = Router();

jobsRouter.get("/", async (_req, res, next) => {
  try {
    const jobs = await prisma.job.findMany({ orderBy: { createdAt: "desc" }, take: 30 });
    res.json({ jobs });
  } catch (error) { next(error); }
});

jobsRouter.post("/", uploadImages.array("images", env.maxFiles), async (req, res, next) => {
  try {
    const files = req.files;
    if (!Array.isArray(files) || files.length === 0) {
      res.status(400).json({ error: "Please upload at least one JPG or PNG parcel photo." });
      return;
    }
    const jobName = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : null;
    const jobDir = path.join(env.uploadDir, `job-${Date.now()}`);
    await fs.mkdir(jobDir, { recursive: true });
    const stored = [];
    for (const file of files) {
      const dest = path.join(jobDir, file.filename);
      await fs.rename(file.path, dest);
      stored.push({ fileName: file.originalname, filePath: dest, mimeType: file.mimetype });
    }
    const job = await prisma.job.create({ data: { name: jobName, totalImages: stored.length, images: { create: stored } } });
    kickQueue();
    res.status(202).json({ jobId: job.id, totalImages: job.totalImages, message: "Upload received. Processing continues in the background." });
  } catch (error) { next(error); }
});

jobsRouter.get("/:id", async (req, res, next) => {
  try {
    const job = await prisma.job.findUnique({
      where: { id: req.params.id },
      include: { images: { include: { result: true }, orderBy: { createdAt: "asc" } } },
    });
    if (!job) { res.status(404).json({ error: "Job not found." }); return; }
    res.json({ job });
  } catch (error) { next(error); }
});

jobsRouter.get("/:id/images/:imageId", async (req, res, next) => {
  try {
    const image = await prisma.image.findFirst({ where: { id: req.params.imageId, jobId: req.params.id } });
    if (!image) { res.status(404).json({ error: "Image not found." }); return; }
    try { await fs.access(image.filePath); }
    catch { res.status(404).json({ error: "Image file is no longer available." }); return; }
    res.setHeader("Content-Type", image.mimeType || "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=3600");
    createReadStream(image.filePath).pipe(res);
  } catch (error) { next(error); }
});

jobsRouter.get("/:id/csv", async (req, res, next) => {
  try {
    const job = await prisma.job.findUnique({ where: { id: req.params.id } });
    if (!job) { res.status(404).json({ error: "Job not found." }); return; }
    if (job.status === "FAILED") {
      res.status(422).json({ error: "This job failed. CSV export is unavailable.", status: job.status });
      return;
    }
    if (job.status !== "COMPLETED" || job.processedImages !== job.totalImages) {
      res.status(409).json({
        error: "CSV export is available only after every uploaded image has finished processing.",
        status: job.status,
        processedImages: job.processedImages,
        totalImages: job.totalImages,
      });
      return;
    }
    const csv = await buildJobCsv(job.id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="shipment-job-${job.id}.csv"`);
    res.send(csv);
  } catch (error) { next(error); }
});
