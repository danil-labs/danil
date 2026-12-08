/**
 * Archivos de tareas sin límite de tamaño (contrato `terminus-workspace`
 * `docs/plans/2026-11-29-archivos-sin-limite.md`): lo que no cabe en un
 * mensaje RPC1 sube por partes a S3 y la máquina de la tarea lo trae.
 */
import { t } from "../../../../ui/src/lib/i18n";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { activeWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { accountWorkspaceOf, edgeUploadSend, putUploadPart, uploadsClient } from "../../../../platform-client/src/uploads.ts";
import { aceptaGrandes } from "../model/attachmentRoute.ts";
import { FetchFailure, fetchToMachine, uploadMultipart, type UploadPorts, type UploadSource } from "../model/multipartUpload.ts";
import type { ProgresoDeCaja } from "../model/attachmentSlots.ts";
import type { Accessor } from "solid-js";
import type { MachinesPort } from "./types.ts";
import { NotMovable } from "./remoteAttachments.ts";
import { enginePut } from "../../../../platform-client/src/partsDownload.ts";
import { holdReload } from "../../../../ui/src/lib/new-version.ts";

type Opciones = { headers: Record<string, string> } | undefined;

/** Lo que usa del cuerpo de App, como `createAttachments`. */
export type LargeAttachmentsDeps = {
  deLaTarea: (id: string | null | undefined) => { headers: { "x-terminus-machine": string } } | undefined;
  draftOptions: () => { headers: { "x-terminus-machine": string } } | undefined;
  machines: MachinesPort;
  pegadasEn: Map<string, string>;
  sessionId: Accessor<string | null>;
  workspaceActivo: Accessor<string | null>;
};

/** El `what` del motor (`chat.attachments.fetch_failed`, `…upload_failed`) en la lengua de la ventana. */
const FRASES_DEL_MOTOR = new Set(["chat.attachments.fetch_failed", "chat.attachments.upload_failed"]);
function fraseDelMotor(what: unknown, name: string): string {
  const w = what as { Frase?: unknown; clave?: unknown } | string | null | undefined;
  const clave = typeof w === "string" ? w : typeof w?.Frase === "string" ? w.Frase : typeof w?.clave === "string" ? w.clave : "";
  return t(FRASES_DEL_MOTOR.has(clave) ? clave : "chat.attachments.large_failed", { name });
}

export function createLargeAttachments(deps: LargeAttachmentsDeps) {
  const { deLaTarea, draftOptions, machines, pegadasEn, sessionId, workspaceActivo } = deps;

  /** Si la máquina de esas opciones trae archivos de una URL (`attachment_url_v1`). */
  function grandesEn(options: Opciones): boolean {
    const machine = options?.headers["x-terminus-machine"];
    const fila = machines().find((m) => (machine ? m.id === machine : m.local));
    return aceptaGrandes(fila?.features);
  }

  /** Las opciones de la conversación abierta o del borrador, como en `pegarImagen`. */
  const opcionesDeLaCaja = () => {
    const abierta = sessionId();
    return abierta ? deLaTarea(abierta) : draftOptions();
  };

  /** Donde se recuerda una subida para retomarla; sin `localStorage` no se retoma. */
  const recuerdo: UploadPorts["store"] = {
    get: (k) => { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return null; } },
    set: (k, v) => { try { globalThis.localStorage?.setItem(k, v); } catch { /* lleno o sin permiso: sin reanudación */ } },
    remove: (k) => { try { globalThis.localStorage?.removeItem(k); } catch { /* idem */ } },
  };

  type Alcance = { context?: string | null; workspace?: string | null };
  type Progreso = (p: Omit<ProgresoDeCaja, "nombre">) => void;

  /**
   * Un archivo de cualquier tamaño y tipo: sube por partes a S3 (`workspaces`
   * `/v1/workspaces/{id}/uploads`) y la máquina de `destino` lo trae a
   * `<workspace>/attachments/` (`attachment_fetch_*`). Devuelve la ruta allá.
   * `put` es el `PUT` de cada parte: el navegador con `XMLHttpRequest`, Desk
   * con el motor de la ventana (`attachment_upload_part`).
   */
  async function porPartes(
    source: UploadSource,
    put: UploadPorts["put"],
    destino: { headers: Record<string, string> } | undefined,
    scope: Alcance,
    progreso: Progreso,
    signal?: AbortSignal,
  ): Promise<string> {
    // Una subida a medias no sobrevive a recargar: mientras dura, la página no se recarga sola.
    const soltar = holdReload();
    try {
      return await porPartesSinRecargar(source, put, destino, scope, progreso, signal);
    } finally {
      soltar();
    }
  }

  async function porPartesSinRecargar(
    source: UploadSource,
    put: UploadPorts["put"],
    destino: { headers: Record<string, string> } | undefined,
    scope: Alcance,
    progreso: Progreso,
    signal?: AbortSignal,
  ): Promise<string> {
    const context = scope.context ?? activeWorkspaceContext() ?? currentEdgeSession();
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
      const machine = destino?.headers["x-terminus-machine"];
      if (machine) pegadasEn.set(ruta, machine);
      return ruta;
    } catch (e) {
      if (signal?.aborted) throw e;
      if (e instanceof FetchFailure) {
        // La cuota de disco del plan, nunca «archivo demasiado grande».
        if (e.detail === "disk_quota_exceeded") throw { what: t("chat.attachments.disk_full"), detail: e.detail };
        throw { what: fraseDelMotor(e.what, source.name), detail: e.detail };
      }
      throw e;
    }
  }

  /** Desde el navegador: el `File` sube por `slice()` con `XMLHttpRequest`. */
  async function subirGrande(file: File, progreso: Progreso, signal: AbortSignal, scope: Alcance = {}): Promise<string> {
    const opciones = opcionesDeLaCaja();
    if (!grandesEn(opciones)) {
      throw { what: t("chat.attachments.machine_updating", { names: file.name }), detail: "machine_updating" };
    }
    return porPartes(file, putUploadPart, opciones, scope, progreso, signal);
  }

  /**
   * Desk → máquina remota: el archivo está en el disco de esta computadora.
   * El motor de la ventana lee cada rango y lo sube (`attachment_upload_part`);
   * la ventana nunca tiene los bytes.
   */
  async function llevarGrande(path: string, origen: { headers: Record<string, string> } | undefined, destino: { headers: Record<string, string> } | undefined): Promise<string> {
    const name = path.split(/[\\/]/).pop() || path;
    // El motor de esta computadora también tiene que saber subir por partes.
    if (!grandesEn(origen)) throw new NotMovable([name]);
    const size = await callEngine<number>("file_size", { path }, origen);
    const source: UploadSource = { name, size, type: "", lastModified: 0, slice: () => new Blob() };
    const put = enginePut((part) => callEngine<{ etag: string }>("attachment_upload_part", { path, ...part }, origen));
    return porPartes(source, put, destino, {}, () => {});
  }

  return { grandesEn, llevarGrande, subirGrande };
}
