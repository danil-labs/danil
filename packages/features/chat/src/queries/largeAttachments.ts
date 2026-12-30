/**
 * Archivos de tareas sin límite de tamaño (contrato `terminus-workspace`
 * `docs/plans/2026-11-29-archivos-sin-limite.md`): lo que no cabe en un
 * mensaje RPC1 sube por partes a S3 y la máquina de la tarea lo trae.
 */
import type { Accessor } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { announcesFeature } from "../../../../host/src/machine.ts";
import { ATTACHMENT_URL_FEATURE } from "../model/attachmentRoute.ts";
import type { ProgresoDeCaja } from "../model/attachmentSlots.ts";
import type { MachinesPort } from "./types.ts";

type Options = { headers: Record<string, string> } | undefined;

/** Lo que usa del cuerpo de App, como `createAttachments`. */
export type LargeAttachmentsDeps = {
  deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string } } | undefined;
  draftOptions: () => { headers: { "x-danil-machine": string } } | undefined;
  machines: MachinesPort;
  pastedMachineByPath: Map<string, string>;
  sessionId: Accessor<string | null>;
  workspaceActivo: Accessor<string | null>;
};

export function createLargeAttachments(deps: LargeAttachmentsDeps) {
  const { deLaTarea, draftOptions, machines, pastedMachineByPath, sessionId, workspaceActivo } = deps;

  /** Si la máquina de esas opciones trae archivos de una URL (`attachment_url_v1`). */
  function supportsLargeAttachments(options: Options): boolean {
    return announcesFeature(machines(), options, ATTACHMENT_URL_FEATURE) === true;
  }

  /** Si consta que no las trae. Sin saberlo aún se intenta: su motor contesta de verdad, y encenderla es parte del envío. */
  function lacksLargeAttachments(options: Options): boolean {
    return announcesFeature(machines(), options, ATTACHMENT_URL_FEATURE) === false;
  }

  /** Las opciones de la conversación abierta o del borrador, como en `savePastedAttachment`. */
  const composerOptions = () => {
    const openSession = sessionId();
    return openSession ? deLaTarea(openSession) : draftOptions();
  };

  type Scope = { context?: string | null; workspace?: string | null };
  type Progress = (p: Omit<ProgresoDeCaja, "nombre">) => void;

  /** Desde el navegador: el `File` sube por `slice()` con `XMLHttpRequest`. */
  async function uploadLargeAttachment(file: File, progress: Progress, signal: AbortSignal, scope: Scope = {}): Promise<string> {
    const options = composerOptions();
    if (!supportsLargeAttachments(options)) {
      throw { what: t("chat.attachments.machine_updating", { names: file.name }), detail: "machine_updating" };
    }
    const { runUploadLargeAttachment } = await import("./largeAttachmentsRun.ts");
    return runUploadLargeAttachment(file, options, progress, signal, scope, workspaceActivo, pastedMachineByPath);
  }

  /**
   * Desk → máquina remota: el archivo está en el disco de esta computadora.
   * El motor de la ventana lee cada rango y lo sube (`attachment_upload_part`);
   * la ventana nunca tiene los bytes.
   */
  async function transferLargeAttachment(path: string, source: Options, target: Options): Promise<string> {
    const { runTransferLargeAttachment } = await import("./largeAttachmentsRun.ts");
    return runTransferLargeAttachment(path, source, target, !lacksLargeAttachments(source), workspaceActivo, pastedMachineByPath);
  }

  return { lacksLargeAttachments, supportsLargeAttachments, transferLargeAttachment, uploadLargeAttachment };
}
