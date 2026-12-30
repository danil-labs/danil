import { Show } from "solid-js";
import { openOrganizationSelector } from "../../../../host/src/channels-upgrade";
import { t } from "../../../../ui/src/lib/i18n";
import { type SenderTask } from "../../../../ui/src/lib/recipients";
import { reloadForNewVersion } from "../../../../ui/src/lib/new-version";
import { Pressable } from "../../../../ui/src/Pressable";
import { StatusNote, type StatusActionHandlers } from "../../../../ui/src/StatusNote";
import { prosaDelFallo, statusDelHilo, threadStatusHandlers } from "../model/failures";
import { citaInforme, idDeLaEntregaAntigua, prosaDeLaFila } from "../model/inboxRows";
import type { Msg } from "../model/messageTypes";
import { OpenSenderTask } from "../components/OpenSenderTask";

/**
 * Lo que la Bandeja de un agente recibe cuando termina una tarea que lanzó, y
 * la línea del turno con que Danil la despierta. El informe de la hija va
 * citado debajo: es lo que ella dijo, no la app.
 */
function FilaDeLaBandeja(props: {
  msg: Msg;
  onOpenTask?: (folder: string, task: string, machine?: string | null) => void;
  tareaPorId?: (id: string) => SenderTask | null;
}) {
  const informe = () => (citaInforme(props.msg.meta) ? props.msg.text.trim() : "");
  const tarea = () => {
    if (props.msg.fromTask || props.msg.meta !== "respondido") return props.msg.fromTask ?? null;
    const id = idDeLaEntregaAntigua(props.msg.text);
    return id ? (props.tareaPorId?.(id) ?? null) : null;
  };
  return (
    <div
      class="col-start-1 flex items-start gap-3 py-2 text-xs text-neutral-500"
      role="status"
      data-sender="system"
      data-inbox-row={props.msg.meta}
    >
      <span class="mt-[0.45rem] h-px w-6 shrink-0 bg-border" aria-hidden="true" />
      <span class="flex min-w-0 flex-col items-start gap-1">
        <span class="break-words">
          {prosaDeLaFila(props.msg.meta ?? "", tarea()?.title ?? null, props.msg.woke_by?.length ?? 0)}
          <Show when={props.onOpenTask ? tarea() : null}>
            {(sender) => <OpenSenderTask sender={sender} onOpenTask={props.onOpenTask} />}
          </Show>
        </span>
        <Show when={informe()}>
          {(texto) => (
            <blockquote class="m-0 border-l-2 border-border pl-2 break-words whitespace-pre-wrap text-neutral-700">
              {texto()}
            </blockquote>
          )}
        </Show>
      </span>
      <span class="mt-[0.45rem] h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  );
}

/**
 * Lo que le pasó al hilo y no lo dijo el agente: delega tono, icono, `role`,
 * prefijo, acciones y detalle en el único componente `StatusNote`.
 */
function HitoDelHilo(props: {
  msg: Msg;
  /** Si es el fallo de lo último que se escribió: solo ése ofrece reintentar. */
  vigente: boolean;
  /** Volver a mandar lo último que se escribió. */
  onReintentar: () => void;
  /** Llevar a donde se conectan y se cambian las cuentas. */
  onCuentas: () => void;
  /** Llevar a comprar créditos o revisar plan (todos los planes, Free incluido). */
  onComprarCreditos?: () => void;
  /** Abrir el disco de «Máquinas», donde se libera espacio. */
  onLiberarEspacio?: () => void;
  /** Abrir el selector de espacios/organizaciones (p. ej. ante `workspace_forbidden`). */
  onElegirEspacio?: () => void;
  /** Abrir configuración (p. ej. revisar cambios del encargado). */
  onAjustes?: () => void;
  /** Detener la tarea activa (p. ej. al detectar un bucle entre tareas). */
  onDetener?: () => void;
  /** Abre la tarea que firmó la fila (`Turn::from_task`). */
  onOpenTask?: (folder: string, task: string, machine?: string | null) => void;
}) {
  const status = () => statusDelHilo(props.msg);
  const actions = (): StatusActionHandlers =>
    threadStatusHandlers({
      onReintentar: props.onReintentar,
      onCuentas: props.onCuentas,
      onComprarCreditos: props.onComprarCreditos,
      onLiberarEspacio: props.onLiberarEspacio,
      onElegirEspacio: props.onElegirEspacio ?? openOrganizationSelector,
      onAjustes: props.onAjustes,
      onRecargar: reloadForNewVersion,
    });
  return (
    <StatusNote
      variant="row"
      status={status()}
      text={prosaDelFallo(props.msg)}
      allowRetry={props.vigente}
      actions={actions()}
      extra={
        <>
          <Show when={props.msg.meta === "task_loop_detected" && props.onDetener}>
            {" — "}
            <Pressable
              class="cursor-pointer underline underline-offset-2"
              data-loop-stop=""
              onClick={() => props.onDetener?.()}
            >
              {t("chat.loop.stop")}
            </Pressable>
          </Show>
          <Show when={props.onOpenTask ? props.msg.fromTask : null}>
            {(sender) => <OpenSenderTask sender={sender} onOpenTask={props.onOpenTask} />}
          </Show>
        </>
      }
    />
  );
}

export { FilaDeLaBandeja, HitoDelHilo };
