import type { NextFunction, Request, Response } from "express";
import multer from "multer";

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      res.status(400).json({ error: "One of the files is larger than 20 MB." });
      return;
    }
    if (err.code === "LIMIT_FILE_COUNT") {
      res.status(400).json({ error: "Too many files in one upload. Please split the batch." });
      return;
    }
    res.status(400).json({ error: err.message });
    return;
  }

  const message = err instanceof Error ? err.message : "Unexpected server error";
  const status = message.includes("JPG or PNG") ? 400 : 500;
  res.status(status).json({ error: message });
}
