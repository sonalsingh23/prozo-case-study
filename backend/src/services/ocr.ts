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
    return { text: result.data.text ?? "", confidence: result.data.confidence ?? 0 };
  } finally {
    releaseOcrWorker(worker);
  }
}

export async function ocrParcelImage(filePath: string): Promise<{ text: string; texts: string[]; confidence: number }> {
  const metadata = await sharp(filePath, { failOn: "none" }).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (!width || !height) throw new Error("Could not read image dimensions");

  const passes: Buffer[] = [];
  // Keep the high-resolution label crop, but also scan the complete frame:
  // courier overlays are not consistently located in the upper-left corner.
  passes.push(await grayscaleCrop(filePath, 0, 0, width, height));
  const overlayMask = await colorMaskCrop(filePath, width, height, "overlay");
  if (overlayMask.length > 0) passes.push(overlayMask);
  const greenMask = await colorMaskCrop(filePath, width, height, "green");
  if (greenMask.length > 0) passes.push(greenMask);

  // Preserve the legacy courier-label region as a separate OCR hypothesis.
  // Some red/green overlays are more legible when isolated from the parcel
  // background; keeping this pass lets field voting select the clearer read.
  const labelWidth = Math.max(1, Math.round(width * 0.72));
  const labelHeight = Math.max(1, Math.round(height * 0.42));
  passes.push(await grayscaleLabelCrop(filePath, labelWidth, labelHeight));
  const labelOverlayMask = await colorMaskCrop(filePath, labelWidth, labelHeight, "overlay", 1200);
  if (labelOverlayMask.length > 0) passes.push(labelOverlayMask);
  const labelGreenMask = await colorMaskCrop(filePath, labelWidth, labelHeight, "green", 1200);
  if (labelGreenMask.length > 0) passes.push(labelGreenMask);

  if (height > 200) {
    passes.push(await grayscaleCrop(filePath, 0, Math.round(height * 0.62), width, Math.max(1, height - Math.round(height * 0.62))));
  }

  const texts: string[] = [];
  let bestConfidence = 0;
  for (const pass of passes) {
    const result = await recognizeBuffer(pass);
    if (result.text.trim()) texts.push(result.text);
    bestConfidence = Math.max(bestConfidence, result.confidence);
  }
  return { text: texts.join("\n"), texts, confidence: bestConfidence };
}

async function grayscaleLabelCrop(filePath: string, width: number, height: number): Promise<Buffer> {
  return sharp(filePath).extract({ left: 0, top: 0, width, height })
    .resize({ width: 1200, withoutEnlargement: false }).grayscale().normalize().sharpen().png().toBuffer();
}

async function grayscaleCrop(filePath: string, left: number, top: number, width: number, height: number): Promise<Buffer> {
  return sharp(filePath).extract({ left, top, width: Math.max(1, width), height: Math.max(1, height) })
    .resize({ width: 1600, withoutEnlargement: true }).grayscale().normalize().sharpen().png().toBuffer();
}

async function colorMaskCrop(filePath: string, cropWidth: number, cropHeight: number, mode: "overlay" | "green", outputWidth = 1600): Promise<Buffer> {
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
  if (kept < 80) {
    // A blank mask wastes a full OCR pass; callers can safely omit it.
    return Buffer.alloc(0);
  }
  return sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } })
    .resize({ width: outputWidth, withoutEnlargement: outputWidth !== 1200 }).png().toBuffer();
}
