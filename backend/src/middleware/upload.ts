import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { env } from "../config/env.js";

const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png"]);
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png"]);

fs.mkdirSync(env.uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, env.uploadDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".jpg";
    const safe = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}${ext}`;
    cb(null, safe);
  },
});

export const uploadImages = multer({
  storage,
  limits: {
    files: env.maxFiles,
    fileSize: env.maxFileBytes,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MIME.has(file.mimetype) || !ALLOWED_EXT.has(ext)) {
      cb(new Error(`"${file.originalname}" is not a JPG or PNG image`));
      return;
    }
    cb(null, true);
  },
});
