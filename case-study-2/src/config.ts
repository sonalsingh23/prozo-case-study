import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const config = {
  port: Number(process.env.PORT ?? 3002),
  root,
  frontendDir: path.join(root, "frontend"),
  uploadDir: process.env.PROZO_UPLOAD_DIR ? path.resolve(process.env.PROZO_UPLOAD_DIR) : path.join(root, "uploads"),
  dataDir: process.env.PROZO_DATA_DIR ? path.resolve(process.env.PROZO_DATA_DIR) : path.join(root, "data", "runs"),
  sampleDir: path.resolve(root, "../test_data/case-study-2"),
  maxFileBytes: 40 * 1024 * 1024,
  amountTolerance: 1,
};
