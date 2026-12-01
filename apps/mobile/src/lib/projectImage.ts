import {
  PROJECT_ICON_IMAGE_MAX_BYTES,
  PROJECT_ICON_IMAGE_SIZE,
  isValidProjectIconImage,
  squareCropRect,
} from "@terminus/design";

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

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
      reject(new Error("decode_failed"));
    };
    img.src = url;
  });
}

/**
 * Crops an uploaded PNG/JPEG/WebP image to a centered square and resizes via `<canvas>`
 * to a 96x96 WebP/PNG data URL (`<= 64 KB`) in the mobile web app.
 */
export async function resizeProjectIconImage(file: Blob & { type?: string }): Promise<string> {
  if (file.type && !ALLOWED_MIME.has(file.type)) {
    throw new Error("unsupported_type");
  }
  const img = await loadHtmlImage(file);
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) throw new Error("decode_failed");
  const crop = squareCropRect(naturalW, naturalH);
  const canvas = document.createElement("canvas");
  canvas.width = PROJECT_ICON_IMAGE_SIZE;
  canvas.height = PROJECT_ICON_IMAGE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("decode_failed");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    img,
    crop.sx,
    crop.sy,
    crop.size,
    crop.size,
    0,
    0,
    PROJECT_ICON_IMAGE_SIZE,
    PROJECT_ICON_IMAGE_SIZE,
  );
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
      if (Math.floor((base64.length * 3) / 4) <= PROJECT_ICON_IMAGE_MAX_BYTES) return dataUrl;
    }
  }
  throw new Error("too_large");
}
