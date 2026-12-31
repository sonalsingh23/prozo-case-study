import { ImageStatus, JobStatus } from "@prisma/client";
import prisma from "../config/database.js";
import { persistImageResult, processImageFile } from "./processor.js";

let running = false;

export function kickQueue(): void {
  void runQueue();
}

export async function resumeIncompleteJobs(): Promise<void> {
  await prisma.image.updateMany({
    where: { status: ImageStatus.PROCESSING },
    data: { status: ImageStatus.PENDING },
  });
  await prisma.job.updateMany({
    where: { status: JobStatus.PROCESSING },
    data: { status: JobStatus.PENDING },
  });
  kickQueue();
}

async function runQueue(): Promise<void> {
  if (running) return;
  running = true;

  try {
    while (true) {
      const job = await prisma.job.findFirst({
        where: { status: { in: [JobStatus.PENDING, JobStatus.PROCESSING] } },
        orderBy: { createdAt: "asc" },
      });
      if (!job) break;

      await prisma.job.update({
        where: { id: job.id },
        data: { status: JobStatus.PROCESSING },
      });

      const pendingImages = await prisma.image.findMany({
        where: { jobId: job.id, status: { in: [ImageStatus.PENDING, ImageStatus.PROCESSING] } },
        orderBy: { createdAt: "asc" },
      });

      for (const image of pendingImages) {
        await prisma.image.update({
          where: { id: image.id },
          data: { status: ImageStatus.PROCESSING },
        });

        try {
          const outcome = await processImageFile(image.filePath);
          await persistImageResult(image.id, outcome);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unexpected processing error";
          await prisma.image.update({
            where: { id: image.id },
            data: { status: ImageStatus.ERROR, errorMessage: message },
          });
        }

        const processedImages = await prisma.image.count({
          where: {
            jobId: job.id,
            status: { notIn: [ImageStatus.PENDING, ImageStatus.PROCESSING] },
          },
        });
        await prisma.job.update({
          where: { id: job.id },
          data: { processedImages },
        });
      }

      const remaining = await prisma.image.count({
        where: { jobId: job.id, status: { in: [ImageStatus.PENDING, ImageStatus.PROCESSING] } },
      });
      const failed = await prisma.image.count({
        where: { jobId: job.id, status: ImageStatus.ERROR },
      });

      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: remaining > 0 ? JobStatus.PROCESSING : failed === job.totalImages ? JobStatus.FAILED : JobStatus.COMPLETED,
          processedImages: job.totalImages - remaining,
        },
      });
    }
  } finally {
    running = false;
  }
}
