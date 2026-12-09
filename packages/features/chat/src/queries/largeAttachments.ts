/**
 * Archivos de tareas sin límite de tamaño (contrato `terminus-workspace`
 * `docs/plans/2026-11-29-archivos-sin-limite.md`): lo que no cabe en un
 * mensaje RPC1 sube por partes a S3 y la máquina de la tarea lo trae.
 */
import type { Accessor } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { aceptaGrandes } from "../model/attachmentRoute.ts";
import type { ProgresoDeCaja } from "../model/attachmentSlots.ts";
import type { MachinesPort } from "./types.ts";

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

  type Alcance = { context?: string | null; workspace?: string | null };
  type Progreso = (p: Omit<ProgresoDeCaja, "nombre">) => void;

  /** Desde el navegador: el `File` sube por `slice()` con `XMLHttpRequest`. */
  async function subirGrande(file: File, progreso: Progreso, signal: AbortSignal, scope: Alcance = {}): Promise<string> {
    const opciones = opcionesDeLaCaja();
    if (!grandesEn(opciones)) {
      throw { what: t("chat.attachments.machine_updating", { names: file.name }), detail: "machine_updating" };
    }
    const { runSubirGrande } = await import("./largeAttachmentsRun.ts");
    return runSubirGrande(file, opciones, progreso, signal, scope, workspaceActivo, pegadasEn);
  }

  /**
   * Desk → máquina remota: el archivo está en el disco de esta computadora.
   * El motor de la ventana lee cada rango y lo sube (`attachment_upload_part`);
   * la ventana nunca tiene los bytes.
   */
  async function llevarGrande(path: string, origen: Opciones, destino: Opciones): Promise<string> {
    const { runLlevarGrande } = await import("./largeAttachmentsRun.ts");
    return runLlevarGrande(path, origen, destino, grandesEn(origen), workspaceActivo, pegadasEn);
  }

  return { grandesEn, llevarGrande, subirGrande };
}
