import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const port = 34181;
const base = `http://127.0.0.1:${port}`;
const fixturePath = path.resolve(process.cwd(), "../test_data/case-study-1/No Shipment ccaptured_png.rf.7xveM0Q6aPacgoxworum.png");

async function waitForServer(child: ChildProcess): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* startup */ }
    await delay(250);
  }
  throw new Error("Case Study 1 server did not start");
}
async function pollJob(jobId: string): Promise<any> {
  for (let i = 0; i < 240; i += 1) {
    const response = await fetch(`${base}/api/jobs/${jobId}`);
    assert.equal(response.status, 200);
    const body = await response.json() as {job:{status:string;processedImages:number;totalImages:number}};
    if (body.job.status === "COMPLETED" || body.job.status === "FAILED") return body.job;
    await delay(500);
  }
  throw new Error("Job did not finish within 120 seconds");
}
function upload(files: Array<{name:string;bytes:Buffer}>): FormData {
  const form = new FormData();
  for (const file of files) form.append("images", new Blob([new Uint8Array(file.bytes)], {type:"image/png"}), file.name);
  return form;
}

test("HTTP: bulk upload, progress survives return, and completed CSV is downloadable", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-http-"));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(),
    env: {...process.env, PORT:String(port), UPLOAD_DIR:path.join(temp,"uploads")},
    stdio:"ignore",
  });
  try {
    await waitForServer(child);
    const bytes = await fs.readFile(fixturePath);
    const response = await fetch(`${base}/api/jobs`, {
      method:"POST", body:upload([{name:"parcel-a.png",bytes},{name:"parcel-b.png",bytes}]),
    });
    assert.equal(response.status,202);
    const accepted = await response.json() as {jobId:string;totalImages:number};
    assert.equal(accepted.totalImages,2);

    const firstVisit = await fetch(`${base}/api/jobs/${accepted.jobId}`);
    assert.equal(firstVisit.status,200);
    const firstBody = await firstVisit.json() as {job:{totalImages:number;processedImages:number;images:unknown[]}};
    assert.equal(firstBody.job.totalImages,2);
    assert.ok(firstBody.job.processedImages >= 0);

    // Simulate navigating away and returning by fetching the persisted job again.
    await delay(300);
    const returned = await fetch(`${base}/api/jobs/${accepted.jobId}`);
    assert.equal(returned.status,200);
    const returnedBody = await returned.json() as {job:{id:string;images:unknown[]}};
    assert.equal(returnedBody.job.id,accepted.jobId);
    assert.equal(returnedBody.job.images.length,2);

    const completed = await pollJob(accepted.jobId);
    assert.equal(completed.status,"COMPLETED");
    assert.equal(completed.processedImages,2);
    const csv = await fetch(`${base}/api/jobs/${accepted.jobId}/csv`);
    assert.equal(csv.status,200);
    assert.match(csv.headers.get("content-type") ?? "",/text\/csv/i);
    const csvText = await csv.text();
    assert.match(csvText,/file_name,status,awb_number/);
    assert.match(csvText,/parcel-a\.png/);
    assert.match(csvText,/parcel-b\.png/);
  } finally {
    child.kill("SIGTERM");
    await delay(300);
    await fs.rm(temp,{recursive:true,force:true});
  }
});

test("HTTP: empty, wrong-type, and oversized uploads return client errors", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-http-validation-"));
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(),
    env: {...process.env, PORT:String(port+1), UPLOAD_DIR:path.join(temp,"uploads")},
    stdio:"ignore",
  });
  const validationBase = `http://127.0.0.1:${port+1}`;
  try {
    for (let i=0;i<80;i+=1) {
      try { if ((await fetch(`${validationBase}/api/health`)).ok) break; } catch { /* startup */ }
      await delay(250);
    }
    const empty = await fetch(`${validationBase}/api/jobs`,{method:"POST",body:new FormData()});
    assert.equal(empty.status,400);

    const wrong = new FormData();
    wrong.append("images",new Blob(["not an image"],{type:"text/plain"}),"parcel.txt");
    const wrongResponse = await fetch(`${validationBase}/api/jobs`,{method:"POST",body:wrong});
    assert.equal(wrongResponse.status,400);
    assert.match((await wrongResponse.json() as {error:string}).error,/JPG or PNG/i);

    const oversized = new FormData();
    oversized.append("images",new Blob([new Uint8Array(20*1024*1024+1)],{type:"image/png"}),"oversized.png");
    const oversizedResponse = await fetch(`${validationBase}/api/jobs`,{method:"POST",body:oversized});
    assert.equal(oversizedResponse.status,400);
    assert.match((await oversizedResponse.json() as {error:string}).error,/larger than 20 MB/i);
  } finally {
    child.kill("SIGTERM");
    await delay(300);
    await fs.rm(temp,{recursive:true,force:true});
  }
});

import prisma from "./config/database.js";

test("HTTP: CSV export rejects pending, processing, and failed jobs", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-csv-guard-"));
  const guardPort = port + 2;
  const guardBase = `http://127.0.0.1:${guardPort}`;
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(guardPort), UPLOAD_DIR: path.join(temp, "uploads") },
    stdio: "ignore",
  });
  const created: string[] = [];
  try {
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${guardBase}/api/health`)).ok) break; } catch { /* startup */ }
      await delay(250);
    }
    // Let the server's startup recovery pass finish before inserting deliberately incomplete jobs.
    await delay(500);
    for (const status of ["PENDING", "PROCESSING", "FAILED"] as const) {
      const job = await prisma.job.create({ data: { status, totalImages: 2, processedImages: status === "PROCESSING" ? 1 : 0 } });
      created.push(job.id);
      const response = await fetch(`${guardBase}/api/jobs/${job.id}/csv`);
      assert.equal(response.status, status === "FAILED" ? 422 : 409);
      const body = await response.json() as { error: string; status: string };
      assert.equal(body.status, status);
      assert.match(body.error, /CSV export/i);
    }
  } finally {
    if (created.length) await prisma.job.deleteMany({ where: { id: { in: created } } });
    child.kill("SIGTERM");
    await delay(300);
    await fs.rm(temp, { recursive: true, force: true });
  }
});

test("HTTP: mixed valid and corrupt images each produce exactly one CSV result row", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "prozo-http-mixed-"));
  const mixedPort = port + 4;
  const mixedBase = `http://127.0.0.1:${mixedPort}`;
  const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(mixedPort), UPLOAD_DIR: path.join(temp, "uploads") },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(`${mixedBase}/api/health`)).ok) break; } catch { /* startup */ }
      await delay(250);
    }
    const good = await fs.readFile(fixturePath);
    const response = await fetch(`${mixedBase}/api/jobs`, {
      method: "POST",
      body: upload([
        { name: "valid-parcel.png", bytes: good },
        { name: "corrupt-parcel.png", bytes: Buffer.from("not an image") },
      ]),
    });
    assert.equal(response.status, 202);
    const { jobId, totalImages } = await response.json() as { jobId: string; totalImages: number };
    assert.equal(totalImages, 2);
    const completed = await (async () => {
      for (let i = 0; i < 240; i += 1) {
        const result = await fetch(`${mixedBase}/api/jobs/${jobId}`);
        assert.equal(result.status, 200);
        const body = await result.json() as { job: { status: string; processedImages: number; images: Array<{fileName:string;status:string}> } };
        if (body.job.status === "COMPLETED" || body.job.status === "FAILED") return body.job;
        await delay(500);
      }
      throw new Error("Mixed-image job did not finish within 120 seconds");
    })();
    assert.equal(completed.status, "COMPLETED");
    assert.equal(completed.processedImages, 2);
    assert.equal(completed.images.length, 2);
    assert.deepEqual(completed.images.map((image) => image.fileName).sort(), ["corrupt-parcel.png", "valid-parcel.png"]);
    assert.equal(completed.images.find((image) => image.fileName === "corrupt-parcel.png")?.status, "ERROR");

    const csvResponse = await fetch(`${mixedBase}/api/jobs/${jobId}/csv`);
    assert.equal(csvResponse.status, 200);
    const rows = (await csvResponse.text()).trim().split(/\r?\n/);
    assert.equal(rows.length, 3, "CSV must contain one header plus exactly one row per uploaded image");
    assert.equal(rows[0], "file_name,status,awb_number,weight,length,breadth,height,confidence,message");
    assert.ok(rows.some((row) => row.startsWith("corrupt-parcel.png,ERROR,")));
    assert.ok(rows.some((row) => row.startsWith("valid-parcel.png,NO_PARCEL,")));
  } finally {
    child.kill("SIGTERM");
    await delay(300);
    await fs.rm(temp, { recursive: true, force: true });
  }
});
