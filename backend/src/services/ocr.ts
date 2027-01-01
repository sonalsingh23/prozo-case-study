import Tesseract from "tesseract.js";
import sharp from "sharp";

type Worker = Tesseract.Worker;

const configuredWorkerCount = Number(process.env.OCR_WORKERS ?? 2);
const OCR_WORKER_COUNT = Number.isFinite(configuredWorkerCount)
  ? Math.max(1, Math.min(2, Math.floor(configuredWorkerCount)))
  : 2;
let workersPromise: Promise<Worker[]> | null = null;
const availableWorkers: Worker[] = [];
const workerWaiters: Array<(worker: Worker) => void> = [];

async function createOcrWorkers(): Promise<Worker[]> {
  const workers = await Promise.all(Array.from({ length: OCR_WORKER_COUNT }, async () => {
    const worker = await Tesseract.createWorker("eng");
    await worker.setParameters({
      tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
      preserve_interword_spaces: "1",
    });
    return worker;
  }));
  availableWorkers.push(...workers);
  return workers;
}

async function acquireOcrWorker(): Promise<Worker> {
  if (!workersPromise) workersPromise = createOcrWorkers();
  await workersPromise;
  const worker = availableWorkers.pop();
  if (worker) return worker;
  return new Promise<Worker>((resolve) => workerWaiters.push(resolve));
}

function releaseOcrWorker(worker: Worker): void {
  const waiter = workerWaiters.shift();
  if (waiter) waiter(worker);
  else availableWorkers.push(worker);
}

export async function shutdownOcrWorkers(): Promise<void> {
  const pending = workersPromise;
  workersPromise = null;
  if (!pending) return;

  const workers = await pending.catch(() => []);
  availableWorkers.length = 0;
  workerWaiters.length = 0;
  await Promise.allSettled(workers.map((worker) => worker.terminate()));
}

export async function recognizeBuffer(image: Buffer): Promise<{ text: string; confidence: number }> {
  const worker = await acquireOcrWorker();
  try {
    const result = await worker.recognize(image);
    return {
      text: result.data.text ?? "",
      confidence: result.data.confidence ?? 0,
    };
  } finally {
    releaseOcrWorker(worker);
  }
}

export async function ocrParcelImage(filePath: string): Promise<{ text: string; texts: string[]; confidence: number }> {
  const image = sharp(filePath, { failOn: "none" });
  const metadata = await image.metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (!width || !height) throw new Error("Could not read image dimensions");

  const passes: Buffer[] = [];
  passes.push(await grayscaleCrop(filePath, 0, 0, Math.round(width * 0.72), Math.round(height * 0.42)));
  const overlayMask = await colorMaskCrop(filePath, Math.round(width * 0.72), Math.round(height * 0.42), "overlay");
  if (overlayMask) passes.push(overlayMask);
  const greenMask = await colorMaskCrop(filePath, Math.round(width * 0.72), Math.round(height * 0.42), "green");
  if (greenMask) passes.push(greenMask);
  if (height > 200) {
    passes.push(await grayscaleCrop(filePath, 0, Math.round(height * 0.68), width, Math.round(height * 0.32)));
  }

  const texts: string[] = [];
  let bestConfidence = 0;
  for (const pass of passes) {
    const result = await recognizeBuffer(pass);
    if (result.text.trim()) texts.push(result.text);
    bestConfidence = Math.max(bestConfidence, result.confidence);
  }

  if (!hasLikelyAwb(texts.join("\n"))) {
    const full = await sharp(filePath).resize({ width: 1400, withoutEnlargement: true }).grayscale().normalize().png().toBuffer();
    const result = await recognizeBuffer(full);
    texts.push(result.text);
    bestConfidence = Math.max(bestConfidence, result.confidence);
  }
  return { text: texts.join("\n"), texts, confidence: bestConfidence };
}

function hasLikelyAwb(text: string): boolean {
  return /(?:AWB|Barcode).{0,12}[A-Z0-9]{8,}/i.test(text) || /\b\d{11,16}\b/.test(text);
}

async function grayscaleCrop(filePath: string, left: number, top: number, width: number, height: number): Promise<Buffer> {
  return sharp(filePath).extract({ left, top, width: Math.max(1, width), height: Math.max(1, height) })
    .resize({ width: 1200, withoutEnlargement: false }).grayscale().normalize().sharpen().png().toBuffer();
}

async function colorMaskCrop(filePath: string, cropWidth: number, cropHeight: number, mode: "overlay" | "green"): Promise<Buffer | null> {
  const { data, info } = await sharp(filePath)
    .extract({ left: 0, top: 0, width: Math.max(1, cropWidth), height: Math.max(1, cropHeight) })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const mask = Buffer.alloc(info.width * info.height);
  let kept = 0;
  for (let i = 0, p = 0; i < mask.length; i += 1, p += info.channels) {
    const r = data[p] ?? 0, g = data[p + 1] ?? 0, b = data[p + 2] ?? 0;
    const isYellow = r > 130 && g > 130 && b < 160 && (r + g) / 2 - b > 35;
    const isGreen = g > 90 && g > r + 12 && g > b + 12;
    const isRed = r > 110 && r > g + 25 && r > b + 25;
    const isWhite = r > 175 && g > 175 && b > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 45;
    const keep = mode === "green" ? isGreen : isYellow || isGreen || isRed || isWhite;
    if (keep) kept += 1;
    mask[i] = keep ? 0 : 255;
  }
  if (kept < 80) return null;
  return sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } })
    .resize({ width: 1200, withoutEnlargement: false }).png().toBuffer();
}
