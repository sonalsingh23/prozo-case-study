import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { jobsRouter } from "./routes/jobs.js";
import { resumeIncompleteJobs } from "./services/queue.js";

const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(env.frontendDir));
app.use("/api/jobs", jobsRouter);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.use(errorHandler);

app.listen(env.port, () => {
  console.log(`Prozo shipment intelligence running at http://localhost:${env.port}`);
  void resumeIncompleteJobs();
});
