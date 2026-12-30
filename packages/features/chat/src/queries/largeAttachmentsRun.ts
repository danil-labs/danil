/**
 * Ejecución bajo demanda de subidas multiparte a S3 y descarga por partes en máquina remota
 * (`attachment_url_v1`). Separado de `largeAttachments.ts` para no arrastrar `uploads.ts`,
 * `multipartUpload.ts` ni `partsDownload.ts` en el arranque inicial.
 */
import { t } from "../../../../ui/src/lib/i18n";
import { MAX_UPLOAD_BYTES } from "../../../../engine-client/src/attachments.ts";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { accountWorkspaceOf, edgeUploadSend, putUploadPart, uploadsClient } from "../../../../platform-client/src/uploads.ts";
import { FetchFailure, fetchToMachine, uploadMultipart, type UploadPorts, type UploadSource } from "../model/multipartUpload.ts";
import type { ProgresoDeCaja } from "../model/attachmentSlots.ts";
import { NotMovable } from "./remoteAttachments.ts";
import { enginePut } from "../../../../platform-client/src/partsDownload.ts";
import { holdReload } from "../../../../ui/src/lib/new-version.ts";

export type AttachmentOptions = { headers: Record<string, string> } | undefined;
export type AttachmentScope = { context?: string | null; workspace?: string | null };
export type AttachmentProgress = (p: Omit<ProgresoDeCaja, "nombre">) => void;

const ENGINE_PHRASES = new Set(["chat.attachments.fetch_failed", "chat.attachments.upload_failed"]);
function enginePhrase(what: unknown, name: string): string {
  const w = what as { Frase?: unknown; clave?: unknown } | string | null | undefined;
  const clave = typeof w === "string" ? w : typeof w?.Frase === "string" ? w.Frase : typeof w?.clave === "string" ? w.clave : "";
  return t(ENGINE_PHRASES.has(clave) ? clave : "chat.attachments.large_failed", { name });
}

const resumeStore: UploadPorts["store"] = {
  get: (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } },
  set: (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* lleno o sin permiso: sin reanudación */ } },
  remove: (k) => { try { globalThis.localStorage?.removeItem(k); } catch { /* idem */ } },
};

async function uploadInParts(
  source: UploadSource,
  put: UploadPorts["put"],
  target: AttachmentOptions,
  scope: AttachmentScope,
  progress: AttachmentProgress,
  workspaceActivo: () => string | null,
  pastedMachineByPath: Map<string, string>,
  signal?: AbortSignal,
  store: UploadPorts["store"] = resumeStore,
): Promise<string> {
  // Una subida a medias no sobrevive a recargar: mientras dura, la página no se recarga sola.
  const release = holdReload();
  try {
    return await uploadInPartsHeld(source, put, target, scope, progress, workspaceActivo, pastedMachineByPath, signal, store);
  } finally {
    release();
  }
}

async function uploadInPartsHeld(
  source: UploadSource,
  put: UploadPorts["put"],
  target: AttachmentOptions,
  scope: AttachmentScope,
  progress: AttachmentProgress,
  workspaceActivo: () => string | null,
  pastedMachineByPath: Map<string, string>,
  signal?: AbortSignal,
  store: UploadPorts["store"] = resumeStore,
): Promise<string> {
  const context = scope.context ?? activeWorkspaceContext() ?? displayWorkspaceContext() ?? currentEdgeSession();
  const workspace = scope.workspace ?? await accountWorkspaceOf(context, workspaceActivo());
  if (!workspace) throw { what: t("chat.attachments.uploads_unavailable", { names: source.name }), detail: "uploads_unavailable" };
  const api = uploadsClient(edgeUploadSend(context), workspace);
  let uploaded;
  try {
    uploaded = await uploadMultipart(source, workspace, { ...api, put, store }, {
      signal,
      onProgress: (done, total) => progress({ fase: "subiendo", hecho: done, total }),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    if ((e as { detail?: unknown } | null)?.detail === "uploads_unavailable") {
      throw { what: t("chat.attachments.uploads_unavailable", { names: source.name }), detail: "uploads_unavailable" };
    }
    throw { what: t("chat.attachments.large_failed", { name: source.name }), detail: String((e as { detail?: unknown } | null)?.detail ?? (e instanceof Error ? e.message : "upload_failed")) };
  }
  progress({ fase: "llevando", hecho: 0, total: source.size });
  try {
    const remotePath = await fetchToMachine({ url: uploaded.url, name: source.name, size: source.size }, undefined, {
      start: (args) => callEngine<{ id: string }>("attachment_fetch_start", args, target),
      status: (id) => callEngine("attachment_fetch_status", { id }, target),
      cancel: async (id) => { await callEngine("attachment_fetch_cancel", { id }, target); },
    }, { signal, onProgress: (done, total) => progress({ fase: "llevando", hecho: done, total }) });
    const machine = target?.headers["x-danil-machine"];
    if (machine) pastedMachineByPath.set(remotePath, machine);
    return remotePath;
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e instanceof FetchFailure) {
      if (e.detail === "disk_quota_exceeded") throw { what: t("chat.attachments.disk_full"), detail: e.detail };
      throw { what: enginePhrase(e.what, source.name), detail: e.detail };
    }
    throw e;
  }
}

export async function runUploadLargeAttachment(
  file: File,
  options: AttachmentOptions,
  progress: AttachmentProgress,
  signal: AbortSignal,
  scope: AttachmentScope,
  workspaceActivo: () => string | null,
  pastedMachineByPath: Map<string, string>,
): Promise<string> {
  return uploadInParts(file, putUploadPart, options, scope, progress, workspaceActivo, pastedMachineByPath, signal);
}

export async function runTransferLargeAttachment(
  path: string,
  origin: AttachmentOptions,
  target: AttachmentOptions,
  originSupportsParts: boolean,
  workspaceActivo: () => string | null,
  pastedMachineByPath: Map<string, string>,
): Promise<string> {
  const name = path.split(/[\\/]/).pop() || path;
  if (!originSupportsParts) throw new NotMovable([name]);
  const size = await callEngine<number>("file_size", { path }, origin);
  const source: UploadSource = { name, size, type: "", lastModified: 0, slice: () => new Blob() };
  const put = enginePut((part) => callEngine<{ etag: string }>("attachment_upload_part", { path, ...part }, origin));
  // La clave de reanudación no lleva fecha aquí: un documento corregido con el mismo nombre y tamaño saldría con lo de antes.
  // Uno que cabía en un mensaje sube entero en segundos y no se retoma; uno grande sí.
  const store = size <= MAX_UPLOAD_BYTES ? { get: () => null, set: () => {}, remove: () => {} } : resumeStore;
  return uploadInParts(source, put, target, {}, () => {}, workspaceActivo, pastedMachineByPath, undefined, store);
}
