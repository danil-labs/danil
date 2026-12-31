export type Preview = {
  rel: string;
  kind: "html" | "image" | "text" | "pdf" | "binary" | string;
  text: string | null;
  data_url: string | null;
  pdf: string | null;
  bytes: number;
  truncated: boolean;
};

/** Lo que `office_preview` sabe convertir a PDF; la misma lista que `delivery/preview.rs` del motor. */
const OFFICE_EXTENSIONS = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "pages", "numbers", "key"]);

export const isOfficeExtension = (ext: string): boolean => OFFICE_EXTENSIONS.has(ext.toLowerCase());

/** Pages, Numbers y Keynote: sale la vista previa que el archivo trae dentro, casi siempre de una sola página. */
export const isAppleDocument = (ext: string): boolean => ["pages", "numbers", "key"].includes(ext.toLowerCase());

/**
 * Tope para bajar automáticamente la portada de un PDF u Office al entrar en pantalla.
 * Por encima de este tamaño la tarjeta muestra nombre y peso y solo descarga al hacer clic,
 * evitando transferir decenas de MB en base64 por WebSocket al abrir un chat.
 */
export const AUTO_PAGE_PREVIEW_MAX_BYTES = 3 * 1024 * 1024;

export function shouldAutoPreviewPage(
  bytes: number | null | undefined,
  loading: boolean,
  requested: boolean,
): boolean {
  if (requested) return true;
  if (loading) return false;
  return bytes == null || bytes <= AUTO_PAGE_PREVIEW_MAX_BYTES;
}
