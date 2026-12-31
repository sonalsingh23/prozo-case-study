import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import type { RunRecord } from "../types.js";

async function ensureDir(): Promise<void> {
  await fs.mkdir(config.dataDir, { recursive: true });
}

function runPath(id: string): string {
  return path.join(config.dataDir, `${id}.json`);
}

export async function saveRun(run: RunRecord): Promise<void> {
  await ensureDir();
  run.updatedAt = new Date().toISOString();
  await fs.writeFile(runPath(run.id), JSON.stringify(run, null, 2));
}

export async function getRun(id: string): Promise<RunRecord | null> {
  try {
    const raw = await fs.readFile(runPath(id), "utf8");
    return JSON.parse(raw) as RunRecord;
  } catch {
    return null;
  }
}

export async function listRuns(): Promise<RunRecord[]> {
  await ensureDir();
  const files = await fs.readdir(config.dataDir);
  const runs: RunRecord[] = [];
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const run = await getRun(file.replace(/\.json$/, ""));
    if (run) runs.push(run);
  }
  return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30);
}

export function reportPath(id: string): string {
  return path.join(config.dataDir, `${id}.xlsx`);
}
