/**
 * Descargar lo que no cabe en memoria (fase 2 de «Archivos de tareas sin
 * límite»): el motor de la máquina de la tarea sube el archivo a S3 por partes
 * (`download_url_v1`) y aquí se guarda desde la URL GET de `complete`. El único
 * límite es el de S3; nunca «archivo demasiado grande».
 *
 * - Web y `/m`: un `<a>` a la URL; S3 responde `Content-Disposition: attachment`.
 * - Desk: el webview no guarda descargas de una URL y `packages/host` no tiene
 *   un «guardar desde URL»; se abre en el navegador del sistema (`open_external`).
 */
import { callEngine, type InvokeOptions } from "../../engine-client/src/client.ts";
import { currentEdgeSession } from "../../platform-client/src/client.ts";
import { uploadFromEngine } from "../../platform-client/src/partsDownload.ts";
import { accountWorkspaceOf, edgeUploadSend, uploadsClient } from "../../platform-client/src/uploads.ts";
import { activeWorkspaceContext, confirmedWorkspaceSelection } from "../../session/src/workspace-context.ts";
import { unknownCommand } from "../../ui/src/lib/errorCode.ts";
import { openExternalTarget } from "./file-preview.ts";
import { capabilities } from "./platform.ts";

export type LargeDownloadCommand = "artifact_upload_part" | "tree_upload_part";

/** Por qué no salió: `download_machine_updating` (sin `download_url_v1`) o `uploads_unavailable`. */
export class LargeDownloadError extends Error {
  readonly detail: "download_machine_updating" | "uploads_unavailable";
  constructor(detail: LargeDownloadError["detail"]) { super(detail); this.detail = detail; }
}

/** Una URL que ningún motor acepta (no es del bucket de subidas): sirve para saber si la orden existe sin mover bytes. */
const PROBE_URL = "https://invalid.invalid/";

/**
 * Si el motor de `machine` conoce `command`. Un motor anterior responde «orden
 * desconocida»; uno nuevo rechaza la URL (`url_not_allowed`) sin leer nada.
 */
export async function engineUploadsParts(command: LargeDownloadCommand, args: Record<string, unknown>, machine?: InvokeOptions): Promise<boolean> {
  try {
    await callEngine(command, { ...args, offset: 0, length: 0, url: PROBE_URL }, machine);
    return true;
  } catch (error) {
    return !unknownCommand(error);
  }
}

/**
 * Sube con el motor y guarda. `args` identifica el archivo en `command`
 * (`{ referencia }` o los de `tree_read_part`); `onProgress` cuenta lo que ya
 * está en S3.
 */
export async function downloadThroughMachine(
  file: { name: string; size: number; mime?: string },
  command: LargeDownloadCommand,
  args: Record<string, unknown>,
  machine: InvokeOptions | undefined,
  options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<void> {
  if (!(await engineUploadsParts(command, args, machine))) throw new LargeDownloadError("download_machine_updating");
  const selection = confirmedWorkspaceSelection();
  const context = selection.context ?? activeWorkspaceContext() ?? currentEdgeSession();
  const workspace = await accountWorkspaceOf(context, selection.workspace);
  if (!workspace) throw new LargeDownloadError("uploads_unavailable");
  const name = file.name.slice(file.name.lastIndexOf("/") + 1) || "archivo";
  const uploaded = await uploadFromEngine(
    { name, size: file.size, ...(file.mime ? { content_type: file.mime } : {}) },
    workspace,
    uploadsClient(edgeUploadSend(context), workspace),
    (part) => callEngine<{ etag: string }>(command, { ...args, ...part }, machine),
    { signal: options.signal, onProgress: options.onProgress },
  );
  await saveFromUrl(uploaded.url, name);
}

/** Guarda lo de una URL GET prefirmada. Nunca se registra la URL: lleva firma. */
export async function saveFromUrl(url: string, name: string): Promise<void> {
  if (capabilities().nativeWindow) {
    await openExternalTarget(url);
    return;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
}
