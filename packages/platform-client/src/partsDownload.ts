/**
 * Descargas sin tope (fase 2 del contrato «Archivos de tareas sin límite»,
 * `terminus-workspace` `docs/plans/2026-11-29-archivos-sin-limite.md`): lo que
 * no cabe en memoria no viaja en base64 por RPC1. El motor de la máquina de la
 * tarea sube el archivo por partes a S3 (`artifact_upload_part`,
 * `tree_upload_part`; extensión `download_url_v1`) y quien mira baja de la URL
 * GET de `complete`, que ya trae `Content-Disposition: attachment`.
 *
 * Es el mismo orquestador que la subida de adjuntos (`uploadMultipart`): 4
 * partes a la vez, reintentos con espera creciente y URL nueva si vence. Aquí
 * solo cambia quién hace el `PUT` de cada parte: el motor, con el rango.
 * Sin red aquí (R1): las rutas y la orden del motor llegan por los puertos.
 */
import { uploadMultipart, type UploadOptions, type UploadPorts } from "./multipartUpload.ts";
import type { UploadedFile } from "./uploads.ts";

/** Lo anuncia el motor que sabe subir a S3 un artefacto o un archivo del árbol. */
export const DOWNLOAD_URL_FEATURE = "download_url_v1";

/** La orden del motor que sube `[offset, offset + length)` a `url` (prefirmada) y devuelve el `ETag`. */
export type EnginePartUpload = (part: { offset: number; length: number; url: string }) => Promise<{ etag: string }>;

/**
 * El `put` de `uploadMultipart` cuando lo hace un motor: lee el rango de su
 * disco y lo sube; la ventana nunca tiene los bytes. El motor ya reintentó los
 * 5xx y los cortes; un 403 de S3 es una URL vencida y se pide otra.
 */
export function enginePut(upload: EnginePartUpload): UploadPorts["put"] {
  return async (url, _blob, onProgress, _signal, range) => {
    if (!range) throw Object.assign(new Error("part_put_failed"), { status: 0, detail: "part_range_missing", expired: false });
    const [offset, end] = range;
    let etag: unknown;
    try {
      ({ etag } = await upload({ offset, length: end - offset, url }));
    } catch (e) {
      const detail = String((e as { detail?: unknown } | null)?.detail ?? "");
      const status = Number(/^http_(\d+)$/.exec(detail)?.[1] ?? (e as { status?: unknown } | null)?.status ?? 0);
      throw Object.assign(new Error("part_put_failed"), { status, detail, expired: status === 403, permanent: PERMANENT.has(detail), cause: e });
    }
    if (typeof etag !== "string" || !etag) throw Object.assign(new Error("part_put_failed"), { status: 0, detail: "part_etag_missing", expired: false });
    onProgress(end - offset);
    return etag;
  };
}

/**
 * Los `detail` del motor (`attachment_upload_part` y los de `download_url_v1`)
 * que no se reintentan: el archivo del árbol cambió entre tramos, el rango
 * no existe o la URL no es del bucket. Los demás (`http_<n>`, `network: …`,
 * `missing_etag`) sí.
 */
const PERMANENT = new Set(["file_changed", "range_out_of_file", "url_not_allowed"]);

/** Las rutas de `uploadsClient` que usa la descarga (sin `put` ni `store`). */
export type DownloadUploadPorts = Omit<UploadPorts, "put" | "store">;

/**
 * Hace que el motor suba el archivo entero a S3 y devuelve la URL GET.
 * No se retoma tras recargar: la clave de reanudación es del archivo del
 * navegador (nombre, tamaño, fecha) y dos versiones de un artefacto pueden
 * coincidir en las tres. Si falla, la subida se aborta en el servidor.
 */
export async function uploadFromEngine(
  file: { name: string; size: number; content_type?: string },
  workspace: string,
  api: DownloadUploadPorts,
  upload: EnginePartUpload,
  options: UploadOptions = {},
): Promise<UploadedFile> {
  const memory = new Map<string, string>();
  const store: UploadPorts["store"] = { get: (k) => memory.get(k) ?? null, set: (k, v) => void memory.set(k, v), remove: (k) => void memory.delete(k) };
  const source = { name: file.name, size: file.size, type: file.content_type ?? "", lastModified: 0, slice: () => new Blob() };
  try {
    return await uploadMultipart(source, workspace, { ...api, put: enginePut(upload), store }, options);
  } catch (error) {
    // Cancelar ya aborta dentro de `uploadMultipart`; un fallo no deja la subida colgada hasta el ciclo de vida.
    const saved = [...memory.values()][0];
    const id = saved ? (JSON.parse(saved) as { id?: unknown }).id : null;
    if (!options.signal?.aborted && typeof id === "string") await api.abort(id).catch(() => undefined);
    throw error;
  }
}
