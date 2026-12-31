import sharp from "sharp";
import type { SceneAnalysis } from "../types.js";

interface Component {
  area: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export async function analyzeScene(filePath: string): Promise<SceneAnalysis> {
  const metadata = await sharp(filePath, { failOn: "none" }).metadata();
  const srcW = metadata.width ?? 0;
  const srcH = metadata.height ?? 0;
  if (!srcW || !srcH) {
    return { flag: "UNREADABLE_LABEL", parcelCount: 0, parcelCoverage: 0, notes: "Image dimensions missing" };
  }

  const targetW = 180;
  const targetH = Math.max(1, Math.round((srcH / srcW) * targetW));
  const { data, info } = await sharp(filePath)
    .resize(targetW, targetH, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  const gray = new Uint8Array(width * height);
  let sum = 0;
  for (let i = 0, p = 0; i < gray.length; i += 1, p += channels) {
    const value = Math.round(0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0));
    gray[i] = value;
    sum += value;
  }
  const mean = sum / gray.length;
  const darkScene = mean < 95;

  const mask = darkScene ? brightObjectMask(gray, width, height, mean) : texturedObjectMask(gray, width, height);
  const rawComponents = connectedComponents(mask, width, height)
    .filter((component) => isParcelLike(component, width, height))
    .sort((a, b) => b.area - a.area);
  const components = keepDistinctParcels(mergeNearby(rawComponents), width, height);

  const parcelCount = components.length;
  const coverage = components.reduce((total, component) => total + component.area, 0) / (width * height);
  const main = components[0];

  if (parcelCount === 0 || coverage < 0.025 || (main && isLikelyEmptyWall(gray, width, height, main, coverage))) {
    return {
      flag: "NO_PARCEL",
      parcelCount: 0,
      parcelCoverage: coverage,
      notes: "No parcel-sized object detected in the frame",
    };
  }

  const bandMinY = Math.min(...components.map((component) => component.minY));
  const bandMaxY = Math.max(...components.map((component) => component.maxY));
  if (parcelCount >= 1 && bandMinY > height * 0.62 && bandMaxY - bandMinY < height * 0.34) {
    return {
      flag: "PARTIAL_PARCEL",
      parcelCount: 1,
      parcelCoverage: coverage,
      notes: "Parcel is cut off by the frame or only partly visible",
    };
  }

  if (parcelCount >= 2) {
    return {
      flag: "MULTIPLE_PARCELS",
      parcelCount,
      parcelCoverage: coverage,
      notes: `${parcelCount} parcel-like objects detected`,
    };
  }

  if (main && isPartial(main, width, height, coverage)) {
    return {
      flag: "PARTIAL_PARCEL",
      parcelCount,
      parcelCoverage: coverage,
      notes: "Parcel is cut off by the frame or only partly visible",
    };
  }

  return {
    flag: "OK",
    parcelCount,
    parcelCoverage: coverage,
    notes: "Single parcel detected",
  };
}

function brightObjectMask(gray: Uint8Array, width: number, height: number, mean: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  const threshold = Math.min(190, Math.max(42, mean + 20));
  const overlayH = Math.round(height * 0.30);
  const overlayW = Math.round(width * 0.58);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (y < overlayH && x < overlayW) continue;
      const i = y * width + x;
      if ((gray[i] ?? 0) >= threshold) mask[i] = 1;
    }
  }
  return mask;
}

function texturedObjectMask(gray: Uint8Array, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const gx = Math.abs((gray[i + 1] ?? 0) - (gray[i - 1] ?? 0));
      const gy = Math.abs((gray[i + width] ?? 0) - (gray[i - width] ?? 0));
      if (gx + gy > 38) mask[i] = 1;
    }
  }
  return dilate(mask, width, height);
}

function dilate(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (mask[(y + dy) * width + (x + dx)]) {
            on = 1;
            break;
          }
        }
      }
      out[y * width + x] = on;
    }
  }
  return out;
}

function isParcelLike(component: Component, width: number, height: number): boolean {
  const minArea = Math.max(28, Math.round(width * height * 0.012));
  if (component.area < minArea) return false;
  if (component.width < 6 || component.height < 6) return false;
  // Conveyor rails and frame edges are usually long, thin, and span the image.
  if (component.width > width * 0.92 && component.height < height * 0.12) return false;
  if (component.height > height * 0.92 && component.width < width * 0.12) return false;
  const fill = component.area / (component.width * component.height);
  return fill > 0.18;
}

function isPartial(component: Component, width: number, height: number, coverage: number): boolean {
  const touchesLeft = component.minX <= 1;
  const touchesRight = component.maxX >= width - 2;
  const touchesTop = component.minY <= 1;
  const touchesBottom = component.maxY >= height - 2;
  const touchCount = [touchesLeft, touchesRight, touchesTop, touchesBottom].filter(Boolean).length;
  const shortStrip = component.height < height * 0.28 && (touchesLeft || touchesRight || component.width > width * 0.7);
  const bottomStrip = component.minY > height * 0.62 && component.height < height * 0.32;
  return touchCount >= 2 || shortStrip || bottomStrip || (coverage < 0.04 && touchCount >= 1);
}

function mergeNearby(components: Component[]): Component[] {
  const merged = [...components];
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length; i += 1) {
      for (let j = i + 1; j < merged.length; j += 1) {
        const a = merged[i];
        const b = merged[j];
        if (!a || !b) continue;
        const gapX = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX) - 1);
        const gapY = Math.max(0, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY) - 1);
        if (gapX <= 8 && gapY <= 8) {
          merged[i] = {
            area: a.area + b.area,
            minX: Math.min(a.minX, b.minX),
            maxX: Math.max(a.maxX, b.maxX),
            minY: Math.min(a.minY, b.minY),
            maxY: Math.max(a.maxY, b.maxY),
            width: Math.max(a.maxX, b.maxX) - Math.min(a.minX, b.minX) + 1,
            height: Math.max(a.maxY, b.maxY) - Math.min(a.minY, b.minY) + 1,
          };
          merged.splice(j, 1);
          changed = true;
          break;
        }
      }
      if (changed) break;
    }
  }
  return merged.sort((a, b) => b.area - a.area);
}

function keepDistinctParcels(components: Component[], width: number, height: number): Component[] {
  if (components.length <= 1) return components;
  const largest = components[0];
  if (!largest) return components;
  return components.filter((component, index) => {
    if (index === 0) return true;
    const substantial = component.area >= largest.area * 0.38;
    const notARail = component.height > height * 0.08 && component.width > width * 0.08;
    return substantial && notARail;
  });
}

function isLikelyEmptyWall(
  gray: Uint8Array,
  width: number,
  height: number,
  component: Component,
  coverage: number,
): boolean {
  if (coverage < 0.32) return false;
  let sum = 0;
  let sumSq = 0;
  let edges = 0;
  let count = 0;
  for (let y = Math.max(1, component.minY); y <= Math.min(height - 2, component.maxY); y += 1) {
    for (let x = Math.max(1, component.minX); x <= Math.min(width - 2, component.maxX); x += 1) {
      const i = y * width + x;
      const value = gray[i] ?? 0;
      sum += value;
      sumSq += value * value;
      edges += Math.abs((gray[i + 1] ?? 0) - (gray[i - 1] ?? 0)) + Math.abs((gray[i + width] ?? 0) - (gray[i - width] ?? 0));
      count += 1;
    }
  }
  if (!count) return false;
  const mean = sum / count;
  const variance = sumSq / count - mean * mean;
  const edgeMean = edges / count;
  return variance < 2200 && edgeMean < 16;
}

function connectedComponents(mask: Uint8Array, width: number, height: number): Component[] {
  const seen = new Uint8Array(mask.length);
  const components: Component[] = [];
  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x;
      if (!mask[start] || seen[start]) continue;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      const stack = [start];
      seen[start] = 1;

      while (stack.length) {
        const current = stack.pop() ?? 0;
        const cx = current % width;
        const cy = Math.floor(current / width);
        area += 1;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (const direction of directions) {
          const dx = direction[0] ?? 0;
          const dy = direction[1] ?? 0;
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (mask[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }

      components.push({
        area,
        minX,
        maxX,
        minY,
        maxY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
      });
    }
  }

  return components;
}
