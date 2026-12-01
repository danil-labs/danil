import {
  PROJECT_ICON_IMAGE_MAX_BYTES,
  PROJECT_ICON_IMAGE_SIZE,
  isValidProjectIconImage,
  squareCropRect,
} from "../projectIcons.ts";

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

export type ProjectImageErrorCode = "unsupported_type" | "decode_failed" | "too_large";

export class ProjectImageError extends Error {
  readonly code: ProjectImageErrorCode;
  constructor(code: ProjectImageErrorCode) {
    super(code);
    this.code = code;
  }
}

function loadHtmlImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new ProjectImageError("decode_failed"));
    };
    img.src = url;
  });
}

/**
 * Client-side crops an uploaded PNG/JPEG/WebP image to a centered square and
 * resizes it via `<canvas>` to 96x96 PNG/WebP data URL (`<= 64 KB`).
 */
export async function resizeProjectIconImage(
  file: Blob & { type?: string },
  options: { size?: number; maxBytes?: number } = {},
): Promise<string> {
  if (file.type && !ALLOWED_MIME.has(file.type)) {
    throw new ProjectImageError("unsupported_type");
  }
  const size = options.size ?? PROJECT_ICON_IMAGE_SIZE;
  const maxBytes = options.maxBytes ?? PROJECT_ICON_IMAGE_MAX_BYTES;
  const img = await loadHtmlImage(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) throw new ProjectImageError("decode_failed");

  const crop = squareCropRect(naturalW, naturalH);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ProjectImageError("decode_failed");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, crop.sx, crop.sy, crop.size, crop.size, 0, 0, size, size);

  const candidates: Array<[string, number | undefined]> = [
    ["image/webp", 0.86],
    ["image/webp", 0.72],
    ["image/webp", 0.55],
    ["image/png", undefined],
    ["image/jpeg", 0.82],
    ["image/jpeg", 0.62],
  ];
  for (const [mime, quality] of candidates) {
    const dataUrl = quality === undefined ? canvas.toDataURL(mime) : canvas.toDataURL(mime, quality);
    if (!dataUrl.startsWith(`data:${mime};base64,`)) continue;
    if (isValidProjectIconImage(dataUrl)) {
      const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const bytes = Math.floor((base64.length * 3) / 4);
      if (bytes <= maxBytes) return dataUrl;
    }
  }
  throw new ProjectImageError("too_large");
}
