import fs from "node:fs/promises";
import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { runsRouter } from "./routes/runs.js";
import { resumeIncompleteRuns } from "./services/processor.js";

await fs.mkdir(config.uploadDir, { recursive: true });
await fs.mkdir(config.dataDir, { recursive: true });

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(config.frontendDir));
app.use("/api/runs", runsRouter);
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  res.status(400).json({ error: message });
});

app.listen(config.port, () => {
  console.log(`Prozo ECR verifier running at http://localhost:${config.port}`);
  void resumeIncompleteRuns();
});
