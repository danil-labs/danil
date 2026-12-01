/**
 * Shared catalog of standard Lucide icons, color palette, and validation helpers
 * for Workspace Projects across desktop/web and mobile web.
 */

export const PROJECT_ICON_IDS = [
  "folder",
  "rocket",
  "layers",
  "code-2",
  "globe",
  "sparkles",
  "terminal",
  "database",
  "cpu",
  "briefcase",
  "book-open",
  "compass",
  "wrench",
  "shield",
  "zap",
  "flame",
  "star",
  "heart",
  "target",
  "package",
  "smartphone",
  "cloud",
  "palette",
  "git-branch",
] as const;

export type ProjectIconId = (typeof PROJECT_ICON_IDS)[number];

export const DEFAULT_PROJECT_ICON: ProjectIconId = "layers";

/** Curated 12-color hex palette legible on both light and dark surfaces. */
export const PROJECT_COLOR_PALETTE = [
  "#6366F1",
  "#3B82F6",
  "#06B6D4",
  "#10B981",
  "#22C55E",
  "#84CC16",
  "#F59E0B",
  "#F97316",
  "#EF4444",
  "#EC4899",
  "#A855F7",
  "#64748B",
] as const;

export type ProjectColorHex = (typeof PROJECT_COLOR_PALETTE)[number];

export const DEFAULT_PROJECT_COLOR: ProjectColorHex = PROJECT_COLOR_PALETTE[0];

/** Small project icon image output dimensions and byte ceiling. */
export const PROJECT_ICON_IMAGE_SIZE = 96;
export const PROJECT_ICON_IMAGE_MAX_BYTES = 64 * 1024;
export const PROJECT_ICON_IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

const ICON_SET = new Set<string>(PROJECT_ICON_IDS);
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const IMAGE_DATA_URL = /^data:image\/(?:png|webp|jpeg);base64,([A-Za-z0-9+/=]+)$/;

export function isProjectIconId(value: unknown): value is ProjectIconId {
  return typeof value === "string" && ICON_SET.has(value);
}

export function normalizeProjectIcon(value: unknown): ProjectIconId {
  return isProjectIconId(value) ? value : DEFAULT_PROJECT_ICON;
}

export function isProjectColorHex(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value.trim());
}

export function normalizeProjectColor(value: unknown): string {
  return isProjectColorHex(value) ? value.trim().toUpperCase() : DEFAULT_PROJECT_COLOR;
}

/** Approximate decoded byte size of a base64 payload without needing Buffer/atob. */
export function base64DecodedBytes(base64: string): number {
  const clean = base64.replace(/\s+/g, "");
  if (!clean.length) return 0;
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

/** Validates a small project icon data URL (`image/png`, `image/webp`, or `image/jpeg`, `<= 64 KB`). */
export function isValidProjectIconImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const match = trimmed.match(IMAGE_DATA_URL);
  if (!match) return false;
  const bytes = base64DecodedBytes(match[1]);
  return bytes > 0 && bytes <= PROJECT_ICON_IMAGE_MAX_BYTES;
}

export function normalizeProjectIconImage(value: unknown): string | null {
  return isValidProjectIconImage(value) ? value.trim() : null;
}

/** Center-square crop geometry for turning an arbitrary image into a 1:1 icon. */
export function squareCropRect(width: number, height: number): { sx: number; sy: number; size: number } {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const size = Math.min(w, h);
  return {
    sx: Math.floor((w - size) / 2),
    sy: Math.floor((h - size) / 2),
    size,
  };
}

/** Translucent badge background tint derived from a `#RRGGBB` hex color. */
export function projectColorTint(hex: string, alphaHex = "22"): string {
  const normalized = normalizeProjectColor(hex);
  return `${normalized}${alphaHex}`;
}

export type SearchableFolderItem = {
  id: string;
  name: string;
  working_directory?: string | null;
  path?: string | null;
};

function foldSearchText(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Accent- and case-insensitive instant search over a project's candidate repositories/folders. */
export function filterFoldersByQuery<T extends SearchableFolderItem>(
  folders: readonly T[],
  query: string,
): T[] {
  const trimmed = foldSearchText(query.trim());
  if (!trimmed) return [...folders];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  return folders.filter((folder) => {
    const haystack = foldSearchText(
      [folder.name, folder.working_directory ?? "", folder.path ?? ""].join(" "),
    );
    return terms.every((term) => haystack.includes(term));
  });
}
