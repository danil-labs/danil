/**
 * Archivos de tareas sin límite de tamaño en `/m` (contrato `terminus-workspace`
 * `docs/plans/2026-11-29-archivos-sin-limite.md`), el mismo camino que la web:
 * el `File` del navegador sube por partes directo a S3 y la máquina de la tarea
 * lo trae (`attachment_fetch_*`). Sin React Native: se prueba en Node.
 */
import { putUploadPart, uploadsClient, type UploadSend } from "../../../../packages/platform-client/src/uploads.ts";
import { supportsLargeUpload, resolveAttachmentRoute, type AttachmentRoute } from "../../../../packages/features/chat/src/model/attachmentRoute.ts";
import { FetchFailure, fetchToMachine, uploadMultipart, type FetchStatus, type UploadPorts, type UploadSource } from "../../../../packages/features/chat/src/model/multipartUpload.ts";
import { DOWNLOAD_URL_FEATURE, uploadFromEngine } from "../../../../packages/platform-client/src/partsDownload.ts";
import type { CallAnswer } from "./hosts.ts";

type Caller = { call<T>(command: never, workspace: string | null, args?: object): Promise<CallAnswer<T>>; features?(): readonly string[] };

export { supportsLargeUpload };

/** El `File` del navegador (en el cuadro, `File` es el de `expo-file-system`). */
export type BrowserFile = Blob & { readonly name: string; readonly lastModified: number };

/** Los bytes de un archivo pequeño del navegador en base64, para `guardar_adjunto`. */
export async function base64OfBlob(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Por dónde va un archivo del teléfono: `bytes` (`guardar_adjunto`), `parts` o `updating`. */
export function routeOf(file: { name: string; mime: string; size: number | null }, host: Pick<Caller, "features"> | undefined, documents: boolean, browserFile: boolean): AttachmentRoute {
  const large = browserFile && supportsLargeUpload(host?.features?.());
  return resolveAttachmentRoute({ name: file.name, type: file.mime, size: file.size ?? 0 }, { documents, large });
}

const memory: UploadPorts["store"] = {
  get: (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } },
  set: (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* sin reanudación */ } },
  remove: (k) => { try { globalThis.localStorage?.removeItem(k); } catch { /* idem */ } },
};

/** El motivo para la persona: la cuota de disco tiene su propio texto, nunca «demasiado grande». */
export class LargeUploadError extends Error {
  readonly detail: string;
  constructor(detail: string) { super(detail); this.detail = detail; }
}

/**
 * Sube `file` y devuelve su ruta preparada en la máquina (`prepare_attachments`).
 * `progress` recibe la fase («subiendo» a S3, «llevando» a la máquina) y los bytes.
 */
export async function uploadLargeAttachment(
  host: Caller,
  workspace: string,
  folder: string,
  file: UploadSource,
  account: { workspace: string; send: UploadSend },
  options: { signal?: AbortSignal; progress?: (phase: "subiendo" | "llevando", done: number, total: number) => void; ports?: Partial<UploadPorts> } = {},
): Promise<string> {
  const call = <T,>(command: string, args: object) => host.call<T>(command as never, workspace, args).then((a) => a.value);
  const api = uploadsClient(account.send, account.workspace);
  let uploaded;
  try {
    uploaded = await uploadMultipart(file, account.workspace, { ...api, put: putUploadPart, store: memory, ...options.ports }, {
      signal: options.signal,
      onProgress: (done, total) => options.progress?.("subiendo", done, total),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new LargeUploadError(String((error as { detail?: unknown } | null)?.detail ?? "upload_failed"));
  }
  options.progress?.("llevando", 0, file.size);
  let path: string;
  try {
    path = await fetchToMachine({ url: uploaded.url, name: file.name, size: file.size }, undefined, {
      start: (args) => call<{ id: string }>("attachment_fetch_start", args),
      status: (id) => call<FetchStatus>("attachment_fetch_status", { id }),
      cancel: async (id) => { await call("attachment_fetch_cancel", { id }); },
    }, { signal: options.signal, onProgress: (done, total) => options.progress?.("llevando", done, total) });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new LargeUploadError(error instanceof FetchFailure ? error.detail : "fetch_failed");
  }
  const prepared = await call<string[]>("prepare_attachments", { project: folder, paths: [path] });
  const ready = Array.isArray(prepared) ? prepared[0] : null;
  if (!ready) throw new LargeUploadError("operation_failed");
  return ready;
}

/**
 * Descargar del árbol lo que no cabe en memoria (`download_url_v1`): la máquina
 * sube el archivo a S3 por partes (`tree_upload_part`) y se devuelve la URL GET,
 * que ya trae `Content-Disposition: attachment`. Sin la extensión:
 * `download_machine_updating`, nunca «demasiado grande».
 */
export async function uploadLargeTreeFile(
  host: Caller,
  workspace: string,
  file: { args: { project: string; session: string; tree: string; path: string }; name: string; size: number; mime: string; revision: string },
  account: { workspace: string; send: UploadSend } | null,
  options: { signal?: AbortSignal; progress?: (done: number, total: number) => void } = {},
): Promise<string> {
  if (!host.features?.().includes(DOWNLOAD_URL_FEATURE)) throw new LargeUploadError("download_machine_updating");
  if (!account) throw new LargeUploadError("uploads_unavailable");
  const uploaded = await uploadFromEngine(
    { name: file.name, size: file.size, content_type: file.mime },
    account.workspace,
    uploadsClient(account.send, account.workspace),
    async (part) => {
      const answer = await host.call<{ etag: string }>("tree_upload_part" as never, workspace, { ...file.args, revision: file.revision, ...part }).catch((e: { code?: unknown; detail?: unknown }) => {
        // El `detail` del motor (`file_changed`, `http_403`…) puede llegar como código o como detalle del `HostError`.
        throw { detail: [e?.code, e?.detail].find((d) => typeof d === "string" && (d === "file_changed" || d.startsWith("http_") || d === "range_out_of_file" || d === "url_not_allowed")) ?? e?.code };
      });
      if (!answer.value) throw { detail: "operation_failed" };
      return answer.value;
    },
    { signal: options.signal, onProgress: options.progress },
  );
  return uploaded.url;
}
