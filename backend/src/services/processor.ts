import { ImageStatus } from "@prisma/client";
import sharp from "sharp";
import prisma from "../config/database.js";
import { emptyFields, hasAnyField, pickBestFields } from "./parser.js";
import { ocrParcelImage } from "./ocr.js";
import { analyzeScene } from "./vision.js";
import type { ExtractionOutcome } from "../types.js";

export async function processImageFile(filePath: string): Promise<ExtractionOutcome> {
  try {
    await sharp(filePath, { failOn: "error" }).metadata();
  } catch {
    return {
      status: ImageStatus.ERROR,
      fields: emptyFields(),
      confidence: null,
      message: "File is corrupt or not a readable JPG/PNG image",
      ocrText: "",
    };
  }

  const scene = await analyzeScene(filePath);
  const ocr = await ocrParcelImage(filePath);
  const fields = pickBestFields(ocr.texts);

  if (scene.flag === "NO_PARCEL") {
    return {
      status: ImageStatus.NO_PARCEL,
      fields: emptyFields(),
      confidence: ocr.confidence,
      message: scene.notes,
      ocrText: ocr.text,
    };
  }

  if (scene.flag === "MULTIPLE_PARCELS") {
    return {
      status: ImageStatus.MULTIPLE_PARCELS,
      fields: emptyFields(),
      confidence: ocr.confidence,
      message: scene.notes,
      ocrText: ocr.text,
    };
  }

  if (scene.flag === "PARTIAL_PARCEL") {
    return {
      status: ImageStatus.PARTIAL_PARCEL,
      fields,
      confidence: ocr.confidence,
      message: scene.notes,
      ocrText: ocr.text,
    };
  }

  if (fields.awbNumber) {
    return {
      status: ImageStatus.SUCCESS,
      fields,
      confidence: ocr.confidence,
      message: null,
      ocrText: ocr.text,
    };
  }

  if (scene.parcelCount === 1 && !hasAnyField(fields) && ocr.confidence < 45) {
    return {
      status: ImageStatus.BLOCKED_LABEL,
      fields,
      confidence: ocr.confidence,
      message: "Parcel is visible but the label could not be read cleanly",
      ocrText: ocr.text,
    };
  }

  return {
    status: ImageStatus.UNREADABLE_LABEL,
    fields,
    confidence: ocr.confidence,
    message: "Parcel detected, but tracking/AWB number could not be read",
    ocrText: ocr.text,
  };
}

export async function persistImageResult(imageId: string, outcome: ExtractionOutcome): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.image.update({
      where: { id: imageId },
      data: {
        status: outcome.status,
        errorMessage: outcome.message,
      },
    });

    await tx.extractionResult.upsert({
      where: { imageId },
      update: {
        awbNumber: outcome.fields.awbNumber,
        weight: outcome.fields.weight,
        length: outcome.fields.length,
        breadth: outcome.fields.breadth,
        height: outcome.fields.height,
        confidence: outcome.confidence,
      },
      create: {
        imageId,
        awbNumber: outcome.fields.awbNumber,
        weight: outcome.fields.weight,
        length: outcome.fields.length,
        breadth: outcome.fields.breadth,
        height: outcome.fields.height,
        confidence: outcome.confidence,
      },
    });
  });
}
