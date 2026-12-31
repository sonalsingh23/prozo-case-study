import { stringify } from "csv-stringify/sync";
import prisma from "../config/database.js";

export async function buildJobCsv(jobId: string): Promise<string> {
  const images = await prisma.image.findMany({
    where: { jobId },
    include: { result: true },
    orderBy: { createdAt: "asc" },
  });

  return stringify(
    images.map((image) => ({
      file_name: image.fileName,
      status: image.status,
      awb_number: image.result?.awbNumber ?? "",
      weight: image.result?.weight ?? "",
      length: image.result?.length ?? "",
      breadth: image.result?.breadth ?? "",
      height: image.result?.height ?? "",
      confidence: image.result?.confidence ?? "",
      message: image.errorMessage ?? "",
    })),
    {
      header: true,
      columns: [
        "file_name",
        "status",
        "awb_number",
        "weight",
        "length",
        "breadth",
        "height",
        "confidence",
        "message",
      ],
    },
  );
}
