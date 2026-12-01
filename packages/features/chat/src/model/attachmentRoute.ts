/**
 * Por dónde viaja cada archivo que se adjunta desde el navegador (contrato
 * «Archivos de tareas sin límite», 2026-11-29):
 *
 * - `bytes`: hasta 11 MiB y de un tipo admitido → `guardar_adjunto`, como
 *   siempre (cabe en un mensaje RPC1 de 16 MiB).
 * - `partes`: todo lo demás, de cualquier tipo, si la máquina de la tarea
 *   anuncia `attachment_url_v1` → subida multiparte a S3 y la máquina lo trae.
 * - `actualizando`: la máquina todavía no anuncia la extensión; se avisa por
 *   archivo y los demás siguen.
 */
import { isImageMime, MAX_UPLOAD_BYTES, mimeOfAttachment } from "../../../../engine-client/src/attachments.ts";

/** Lo anuncia el motor que sabe traer un archivo de una URL prefirmada (`attachment_fetch_*`). */
export const ATTACHMENT_URL_FEATURE = "attachment_url_v1";

export type CaminoDeArchivo = "bytes" | "partes" | "actualizando";

export function caminoDeArchivo(
  file: { name: string; type: string; size: number },
  maquina: { documentos: boolean; grandes: boolean },
): CaminoDeArchivo {
  const mime = mimeOfAttachment(file.type, file.name);
  const admitido = !!mime && (maquina.documentos || isImageMime(mime));
  if (admitido && file.size <= MAX_UPLOAD_BYTES) return "bytes";
  return maquina.grandes ? "partes" : "actualizando";
}

export function aceptaGrandes(features?: readonly string[] | null): boolean {
  return features?.includes(ATTACHMENT_URL_FEATURE) === true;
}
