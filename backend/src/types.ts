import type { ImageStatus } from "@prisma/client";

export type SceneFlag =
  | "NO_PARCEL"
  | "MULTIPLE_PARCELS"
  | "PARTIAL_PARCEL"
  | "BLOCKED_LABEL"
  | "UNREADABLE_LABEL"
  | "OK";

export interface ShipmentFields {
  awbNumber: string | null;
  weight: string | null;
  length: string | null;
  breadth: string | null;
  height: string | null;
}

export interface SceneAnalysis {
  flag: SceneFlag;
  parcelCount: number;
  parcelCoverage: number;
  notes: string;
}

export interface ExtractionOutcome {
  status: ImageStatus;
  fields: ShipmentFields;
  confidence: number | null;
  message: string | null;
  ocrText: string;
}
