import { readHostFilePreview } from "../../../host/src/file-preview.ts";
import { bytesFromBase64, bytesFromDataUrl, type FileBytes } from "../../../host/src/save-file.ts";
import type { FileBytesReader, FileMachineOptions } from "../fileMachine";

type HostPreview = { kind?: string; text?: string | null; data_url?: string | null; pdf?: string | null; truncated?: boolean };

const MIME_DE_TEXTO: Record<string, string> = { html: "text/html", htm: "text/html", md: "text/markdown", csv: "text/csv", json: "application/json" };
const mimeDeTexto = (path: string) => MIME_DE_TEXTO[path.split(".").pop()?.toLowerCase() ?? ""] ?? "text/plain";

/**
 * Los bytes de lo que la vista previa ya trae, si son el archivo entero: el
 * `data:` de una imagen, el PDF tal cual o el texto. Un PDF convertido de
 * Office no es el archivo, y un texto truncado tampoco.
 */
export function bytesFromPreview(path: string, preview: HostPreview | null | undefined): FileBytes | null {
  if (!preview || preview.truncated) return null;
  if (preview.data_url) return bytesFromDataUrl(preview.data_url);
  if (preview.kind === "pdf" && preview.pdf) return { bytes: bytesFromBase64(preview.pdf), mime: "application/pdf" };
  if ((preview.kind === "text" || preview.kind === "html") && typeof preview.text === "string") {
    return { bytes: new TextEncoder().encode(preview.text), mime: mimeDeTexto(path) };
  }
  return null;
}

/**
 * Los bytes de un archivo que nombra el chat. Primero el árbol de la tarea
 * (cualquier tipo y tamaño, por partes); si no está en uno, lo que devuelve
 * `preview_file` cuando es el archivo entero. Un binario suelto fuera de los
 * árboles (un `.docx`, un `.zip`) da `null`: el motor aún no tiene una orden
 * que mande sus bytes.
 */
export async function readFileForDownload(
  path: string,
  options: { tree?: FileBytesReader; machine?: FileMachineOptions },
): Promise<FileBytes | null> {
  const delArbol = await options.tree?.(path).catch(() => null);
  if (delArbol) return delArbol;
  const preview = await readHostFilePreview<HostPreview>(path, path, options.machine).catch(() => null);
  return bytesFromPreview(path, preview);
}
