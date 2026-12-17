/**
 * El modelo de una vista declarada de plugin (`render: "declared"`): tipos del
 * manifiesto, lectura de rutas con puntos y formato de celdas. Sin Solid ni
 * estilos: lo pinta `DeclaredPluginView`.
 */
import { manifiesto, t } from "./i18n.ts";

export type DeclaredLocalizedText = { es: string; en?: string };

export type DeclaredFieldSpec = {
  key: string;
  label: DeclaredLocalizedText;
  kind?: "text" | "number" | "currency" | "boolean" | "date" | "image" | "badge" | "select";
  required?: boolean;
  placeholder?: DeclaredLocalizedText;
  options?: string[];
};

export type DeclaredActionSpec = {
  id: string;
  label: DeclaredLocalizedText;
  tool: string;
  icon?: string;
  style?: "primary" | "secondary" | "danger";
};

export type DeclaredViewSpec = {
  component: "table" | "form" | "card" | "list";
  tool?: string;
  data_path?: string;
  title_field?: string;
  subtitle_field?: string;
  image_field?: string;
  badge_field?: string;
  empty_message?: DeclaredLocalizedText;
  columns?: DeclaredFieldSpec[];
  fields?: DeclaredFieldSpec[];
  actions?: DeclaredActionSpec[];
};

export type DeclaredRecord = Record<string, unknown>;

export function pickDeclaredText(
  text: DeclaredLocalizedText | undefined,
  locale: string,
  fallback = "",
): string {
  if (!text) return fallback;
  if (locale.toLowerCase().startsWith("en") && text.en?.trim()) return text.en.trim();
  return text.es || fallback;
}

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/** Lee una ruta con puntos (incluyendo índices numéricos como `image_read_urls.0`). */
export function readDataPath(input: unknown, path?: string): unknown {
  if (!path) return input;
  let current: unknown = input;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(segment);
      current = Number.isInteger(idx) && idx >= 0 ? current[idx] : undefined;
    } else if (typeof current === "object") {
      const rec = current as DeclaredRecord;
      current = Object.hasOwn(rec, segment) ? rec[segment] : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

const SAFE_DATA_IMAGE_PREFIXES = ["data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,"];

/** Solo `https:` o un `data:` de imagen rasterizada: un plugin declarado no elige de dónde carga la app. */
export function safeDisplayImageUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("https://")) return trimmed;
  return SAFE_DATA_IMAGE_PREFIXES.some((prefix) => trimmed.startsWith(prefix)) ? trimmed : null;
}

/** El texto de una celda. Moneda en MXN (la unidad comercial de Danil) con el formato del idioma activo. */
export function formatCellValue(value: unknown, kind?: DeclaredFieldSpec["kind"]): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? t("shell.plugin.value.yes") : t("shell.plugin.value.no");
  if (kind === "currency") {
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(num)) {
      return new Intl.NumberFormat(manifiesto().formato, { style: "currency", currency: "MXN" }).format(num);
    }
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return String(value);
}

export function normalizeRecords(raw: unknown, dataPath?: string): DeclaredRecord[] {
  const target = readDataPath(raw, dataPath);
  if (Array.isArray(target)) {
    return target.filter(
      (item): item is DeclaredRecord => Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
  }
  if (target && typeof target === "object") return [target as DeclaredRecord];
  return [];
}

const columnKey = (header: string | undefined, index: number) => header || `col_${index + 1}`;

/** Una hoja (primera fila = encabezados) como registros con la clave de su columna. */
export function sheetRecords(rows: readonly string[][]): DeclaredRecord[] {
  const headers = rows[0] ?? [];
  return rows.slice(1).map((row) => {
    const record: DeclaredRecord = {};
    headers.forEach((header, i) => {
      record[columnKey(header, i)] = row[i] ?? "";
    });
    return record;
  });
}

/** Las columnas declaradas; si no hay, las de la hoja o las primeras 12 claves del primer registro. */
export function inferColumns(
  declared: DeclaredFieldSpec[] | undefined,
  sheetRows: readonly string[][] | undefined,
  records: readonly DeclaredRecord[],
): DeclaredFieldSpec[] {
  if (declared && declared.length > 0) return declared;
  if (sheetRows && sheetRows.length > 0) {
    return (sheetRows[0] ?? []).map((header, i) => {
      const key = columnKey(header, i);
      return { key, label: { es: header || t("shell.plugin.column", { n: i + 1 }) }, kind: "text" as const };
    });
  }
  const first = records[0];
  if (!first) return [];
  return Object.keys(first)
    .slice(0, 12)
    .map((key) => ({ key, label: { es: key }, kind: "text" as const }));
}

export function filterRecords(records: readonly DeclaredRecord[], query: string): readonly DeclaredRecord[] {
  const q = query.trim().toLowerCase();
  if (!q) return records;
  return records.filter((rec) => Object.values(rec).some((val) => formatCellValue(val).toLowerCase().includes(q)));
}

/** Los argumentos de la herramienta de un formulario: vacíos fuera, números y booleanos con su tipo. */
export function formArguments(fields: readonly DeclaredFieldSpec[], values: Record<string, string>): DeclaredRecord {
  const args: DeclaredRecord = {};
  for (const field of fields) {
    const raw = values[field.key];
    if (raw === undefined || raw === "") continue;
    if (field.kind === "number" || field.kind === "currency") {
      const n = Number(raw);
      if (Number.isFinite(n)) args[field.key] = n;
    } else if (field.kind === "boolean") {
      args[field.key] = raw === "true";
    } else {
      args[field.key] = raw;
    }
  }
  return args;
}

export function formatResult(result: unknown): string {
  return typeof result === "string" ? result : JSON.stringify(result, null, 2);
}
