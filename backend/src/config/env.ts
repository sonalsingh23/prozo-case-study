import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const env = {
  port: Number(process.env.PORT ?? 3001),
  databaseUrl: process.env.DATABASE_URL ?? "",
  uploadDir: path.resolve(backendRoot, process.env.UPLOAD_DIR ?? "uploads"),
  frontendDir: path.resolve(backendRoot, "../frontend"),
  maxFiles: 400,
  maxFileBytes: 20 * 1024 * 1024,
};
