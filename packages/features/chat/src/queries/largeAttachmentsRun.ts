/**
 * Ejecución bajo demanda de subidas multiparte a S3 y descarga por partes en máquina remota
 * (`attachment_url_v1`). Separado de `largeAttachments.ts` para no arrastrar `uploads.ts`,
 * `multipartUpload.ts` ni `partsDownload.ts` en el arranque inicial.
 */
import { t } from "../../../../ui/src/lib/i18n";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { accountWorkspaceOf, edgeUploadSend, putUploadPart, uploadsClient } from "../../../../platform-client/src/uploads.ts";
import { FetchFailure, fetchToMachine, uploadMultipart, type UploadPorts, type UploadSource } from "../model/multipartUpload.ts";
import type { ProgresoDeCaja } from "../model/attachmentSlots.ts";
import { NotMovable } from "./remoteAttachments.ts";
import { enginePut } from "../../../../platform-client/src/partsDownload.ts";
import { holdReload } from "../../../../ui/src/lib/new-version.ts";

export type OpcionesAdjunto = { headers: Record<string, string> } | undefined;
export type AlcanceAdjunto = { context?: string | null; workspace?: string | null };
export type ProgresoAdjunto = (p: Omit<ProgresoDeCaja, "nombre">) => void;

const FRASES_DEL_MOTOR = new Set(["chat.attachments.fetch_failed", "chat.attachments.upload_failed"]);
function fraseDelMotor(what: unknown, name: string): string {
  const w = what as { Frase?: unknown; clave?: unknown } | string | null | undefined;
  const clave = typeof w === "string" ? w : typeof w?.Frase === "string" ? w.Frase : typeof w?.clave === "string" ? w.clave : "";
  return t(FRASES_DEL_MOTOR.has(clave) ? clave : "chat.attachments.large_failed", { name });
}

const recuerdo: UploadPorts["store"] = {
  get: (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } },
  set: (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* lleno o sin permiso: sin reanudación */ } },
  remove: (k) => { try { globalThis.localStorage?.removeItem(k); } catch { /* idem */ } },
};

async function porPartes(
  source: UploadSource,
  put: UploadPorts["put"],
  destino: OpcionesAdjunto,
  scope: AlcanceAdjunto,
  progreso: ProgresoAdjunto,
  workspaceActivo: () => string | null,
  pegadasEn: Map<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  // Una subida a medias no sobrevive a recargar: mientras dura, la página no se recarga sola.
  const soltar = holdReload();
  try {
    return await porPartesSinRecargar(source, put, destino, scope, progreso, workspaceActivo, pegadasEn, signal);
  } finally {
    soltar();
  }
}

async function porPartesSinRecargar(
  source: UploadSource,
  put: UploadPorts["put"],
  destino: OpcionesAdjunto,
  scope: AlcanceAdjunto,
  progreso: ProgresoAdjunto,
  workspaceActivo: () => string | null,
  pegadasEn: Map<string, string>,
  signal?: AbortSignal,
): Promise<string> {
  const context = scope.context ?? activeWorkspaceContext() ?? displayWorkspaceContext() ?? currentEdgeSession();
  const workspace = scope.workspace ?? await accountWorkspaceOf(context, workspaceActivo());
  if (!workspace) throw { what: t("chat.attachments.uploads_unavailable", { names: source.name }), detail: "uploads_unavailable" };
  const api = uploadsClient(edgeUploadSend(context), workspace);
  let subido;
  try {
    subido = await uploadMultipart(source, workspace, { ...api, put, store: recuerdo }, {
      signal,
      onProgress: (hecho, total) => progreso({ fase: "subiendo", hecho, total }),
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    if ((e as { detail?: unknown } | null)?.detail === "uploads_unavailable") {
      throw { what: t("chat.attachments.uploads_unavailable", { names: source.name }), detail: "uploads_unavailable" };
    }
    throw { what: t("chat.attachments.large_failed", { name: source.name }), detail: String((e as { detail?: unknown } | null)?.detail ?? (e instanceof Error ? e.message : "upload_failed")) };
  }
  progreso({ fase: "llevando", hecho: 0, total: source.size });
  try {
    const ruta = await fetchToMachine({ url: subido.url, name: source.name, size: source.size }, undefined, {
      start: (args) => callEngine<{ id: string }>("attachment_fetch_start", args, destino),
      status: (id) => callEngine("attachment_fetch_status", { id }, destino),
      cancel: async (id) => { await callEngine("attachment_fetch_cancel", { id }, destino); },
    }, { signal, onProgress: (hecho, total) => progreso({ fase: "llevando", hecho, total }) });
    const machine = destino?.headers["x-danil-machine"];
    if (machine) pegadasEn.set(ruta, machine);
    return ruta;
  } catch (e) {
    if (signal?.aborted) throw e;
    if (e instanceof FetchFailure) {
      if (e.detail === "disk_quota_exceeded") throw { what: t("chat.attachments.disk_full"), detail: e.detail };
      throw { what: fraseDelMotor(e.what, source.name), detail: e.detail };
    }
    throw e;
  }
}

export async function runSubirGrande(
  file: File,
  opciones: OpcionesAdjunto,
  progreso: ProgresoAdjunto,
  signal: AbortSignal,
  scope: AlcanceAdjunto,
  workspaceActivo: () => string | null,
  pegadasEn: Map<string, string>,
): Promise<string> {
  return porPartes(file, putUploadPart, opciones, scope, progreso, workspaceActivo, pegadasEn, signal);
}

export async function runLlevarGrande(
  path: string,
  origen: OpcionesAdjunto,
  destino: OpcionesAdjunto,
  grandesEnOrigen: boolean,
  workspaceActivo: () => string | null,
  pegadasEn: Map<string, string>,
): Promise<string> {
  const name = path.split(/[\\/]/).pop() || path;
  if (!grandesEnOrigen) throw new NotMovable([name]);
  const size = await callEngine<number>("file_size", { path }, origen);
  const source: UploadSource = { name, size, type: "", lastModified: 0, slice: () => new Blob() };
  const put = enginePut((part) => callEngine<{ etag: string }>("attachment_upload_part", { path, ...part }, origen));
  return porPartes(source, put, destino, {}, () => {}, workspaceActivo, pegadasEn);
}
