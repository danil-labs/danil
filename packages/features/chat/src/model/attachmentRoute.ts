/**
 * Por dónde viaja cada archivo que se adjunta desde el navegador (contrato
 * «Archivos de tareas sin límite», 2026-11-29):
 *
 * - `bytes`: hasta 11 MiB y de un tipo admitido → `guardar_adjunto`, como
 *   siempre (cabe en un mensaje RPC1 de 16 MiB).
 * - `parts`: todo lo demás, de cualquier tipo, salvo que conste que la máquina
 *   de la tarea no anuncia `attachment_url_v1` → subida multiparte a S3 y la
 *   máquina lo trae.
 * - `updating`: consta que la máquina no tiene la extensión; se avisa por
 *   archivo y los demás siguen.
 */
import { isImageMime, MAX_UPLOAD_BYTES, mimeOfAttachment } from "../../../../engine-client/src/attachments.ts";

/** Lo anuncia el motor que sabe traer un archivo de una URL prefirmada (`attachment_fetch_*`). */
export const ATTACHMENT_URL_FEATURE = "attachment_url_v1";

export type AttachmentRoute = "bytes" | "parts" | "updating";

export function resolveAttachmentRoute(
  file: { name: string; type: string; size: number },
  machine: { documents: boolean; large: boolean },
): AttachmentRoute {
  const mime = mimeOfAttachment(file.type, file.name);
  const admitted = !!mime && (machine.documents || isImageMime(mime));
  if (admitted && file.size <= MAX_UPLOAD_BYTES) return "bytes";
  return machine.large ? "parts" : "updating";
}

/** Una lista vacía o ausente es que el motor todavía no saludó: se intenta. Solo se niega si anunció y no la trae. */
export function supportsLargeUpload(features?: readonly string[] | null): boolean {
  return !features?.length || features.includes(ATTACHMENT_URL_FEATURE);
}
