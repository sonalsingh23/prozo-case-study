import { parseEsicEcr } from "./parseEsicEcr.js";
import { parsePfEcr } from "./parsePfEcr.js";
import { parseWagesheet } from "./parseWagesheet.js";
import { writeReport } from "./report.js";
import { getRun, reportPath, saveRun } from "./store.js";
import { verifyCompliance } from "./verify.js";

const active = new Set<string>();

async function update(id: string, patch: Partial<{ progress: number; stage: string; status: "PROCESSING" | "COMPLETED" | "FAILED"; error: string | null }>): Promise<void> {
  const run = await getRun(id);
  if (!run) return;
  Object.assign(run, patch);
  await saveRun(run);
}

export async function processRun(id: string): Promise<void> {
  if (active.has(id)) return;
  active.add(id);
  const run = await getRun(id);
  if (!run) {
    active.delete(id);
    return;
  }

  try {
    await update(id, { status: "PROCESSING", progress: 5, stage: "Reading wagesheet", error: null });
    const wagesheet = await parseWagesheet(run.files.wagesheet);

    await update(id, { progress: 15, stage: "Reading PF ECR" });
    const pf = await parsePfEcr(run.files.pfEcr, async (page, total) => {
      await update(id, {
        progress: 15 + Math.round((page / total) * 35),
        stage: `Reading PF ECR page ${page} of ${total}`,
      });
    });

    await update(id, { progress: 55, stage: "Reading ESIC ECR" });
    const esic = await parseEsicEcr(run.files.esicEcr, async (page, total) => {
      await update(id, {
        progress: 55 + Math.round((page / total) * 30),
        stage: `Reading ESIC ECR page ${page} of ${total}`,
      });
    });

    await update(id, { progress: 90, stage: "Matching employees" });
    const result = verifyCompliance(wagesheet.employees, pf, esic, wagesheet.warnings);
    await writeReport(result, reportPath(id));

    const latest = await getRun(id);
    if (!latest) return;
    latest.status = "COMPLETED";
    latest.progress = 100;
    latest.stage = "Completed";
    latest.result = result;
    latest.error = null;
    await saveRun(latest);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Verification failed.";
    await update(id, { status: "FAILED", stage: "Failed", error: message, progress: 100 });
  } finally {
    active.delete(id);
  }
}

export async function resumeIncompleteRuns(): Promise<void> {
  const { listRuns } = await import("./store.js");
  const runs = await listRuns();
  for (const run of runs) {
    if (run.status === "QUEUED" || run.status === "PROCESSING") {
      void processRun(run.id);
    }
  }
}
