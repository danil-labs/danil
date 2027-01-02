import { createMemo, Show } from "solid-js";
import { openOrganizationSelector } from "../../../../host/src/channels-upgrade";
import { t } from "../../../../ui/src/lib/i18n";
import type { OpcionDeModelo } from "../../../../ui/src/lib/models";
import { type SenderTask } from "../../../../ui/src/lib/recipients";
import { reloadForNewVersion } from "../../../../ui/src/lib/new-version";
import { creditsRejection, isCreditsRejection } from "../../../../ui/src/lib/tasks/credits-access.ts";
import { Pressable } from "../../../../ui/src/Pressable";
import { StatusNote, type StatusActionHandlers } from "../../../../ui/src/StatusNote";
import { lighterCreditsOption, prosaDeEstado, prosaDelFallo, statusDelHilo, threadStatusHandlers } from "../model/failures";
import { citaInforme, idDeLaEntregaAntigua, prosaDeLaFila } from "../model/inboxRows";
import type { Msg } from "../model/messageTypes";
import { createDanilCreditsBalance } from "../queries/danil-credits-balance";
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
  /** Continuar la conversación en una tarea nueva (p. ej. ante `chat.resume.home_changed` o `chat.resume.missing`). */
  onNuevaTarea?: () => void;
  /** Abre la tarea que firmó la fila (`Turn::from_task`). */
  onOpenTask?: (folder: string, task: string, machine?: string | null) => void;
  /** Opciones de modelos disponibles en el compositor (para ofrecer un nivel más ligero cuando aplica). */
  opciones?: readonly OpcionDeModelo[];
  /** Modelo actual del compositor. */
  model?: string;
  /** Superficie actual del compositor. */
  superficie?: string;
  /** Impide cambiar el modelo cuando la tarea tiene el modelo bloqueado. */
  modelLocked?: boolean;
  /** Restringe opciones al agente de la tarea cuando aplica. */
  agentLocked?: boolean;
  agent?: string;
  /** El modelo con el que se pidió el turno que falló, si el fallo no lo trae. */
  turnModel?: string | null;
  /** Cambia el modelo de la tarea usando el flujo del compositor. */
  onModel?: (opcion: OpcionDeModelo) => void;
  /** Cambia el modelo y reenvía el último mensaje del usuario si el cambio quedó aplicado. */
  onCambiarModeloYReintentar?: (opcion: OpcionDeModelo, sourceMsg?: Msg) => void | Promise<boolean>;
}) {
  const plainStatus = createMemo(() => statusDelHilo(props.msg));
  const ofCredits = () => isCreditsRejection(plainStatus(), props.msg.fallo?.model ?? props.turnModel);
  const credits = createDanilCreditsBalance({ enabled: () => ofCredits() && Boolean(props.vigente) });
  // Solo la última fila usa la causa de ahora: una anterior pudo fallar por otra.
  const status = () => (ofCredits() ? creditsRejection(plainStatus(), props.vigente ? credits.access() : null) : plainStatus());
  const lighterOption = () =>
    props.vigente && status().code === "insufficient_funds_for_request" && (props.onCambiarModeloYReintentar || props.onModel)
      ? lighterCreditsOption({
          affordableModel: status().affordableModel,
          currentModel: props.model,
          currentSurface: props.superficie,
          options: props.opciones,
          modelLocked: props.modelLocked,
          lockedAgent: props.agentLocked ? props.agent : undefined,
        })
      : null;
  const effectiveStatus = () => {
    const base = status();
    return lighterOption() ? { ...base, secondaryAction: "pick_model" as const } : base;
  };
  const actionLabels = () => {
    const labels: Partial<Record<"pick_model" | "new_task", string>> = {};
    const opt = lighterOption();
    if (opt) labels.pick_model = t("chat.failure.switch_lighter_model", { model: opt.model.label });
    const code = status().code;
    if (code === "chat.resume.home_changed" || code === "chat.resume.missing") {
      labels.new_task = t("chat.resume.continue_new_task");
    }
    return Object.keys(labels).length > 0 ? labels : undefined;
  };
  const actions = (): StatusActionHandlers => {
    const opt = lighterOption();
    return threadStatusHandlers({
      onReintentar: props.onReintentar,
      onCuentas: props.onCuentas,
      onComprarCreditos: props.onComprarCreditos,
      onElegirModelo: opt
        ? () => {
            if (props.onCambiarModeloYReintentar) void props.onCambiarModeloYReintentar(opt, props.msg);
            else props.onModel?.(opt);
          }
        : undefined,
      onLiberarEspacio: props.onLiberarEspacio,
      onElegirEspacio: props.onElegirEspacio ?? openOrganizationSelector,
      onAjustes: props.onAjustes,
      onRecargar: reloadForNewVersion,
      onNuevaTarea: props.onNuevaTarea,
    });
  };
  return (
    <StatusNote
      variant="row"
      status={effectiveStatus()}
      text={ofCredits() ? prosaDeEstado(status()) : prosaDelFallo(props.msg)}
      allowRetry={props.vigente}
      actions={actions()}
      actionLabels={actionLabels()}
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
