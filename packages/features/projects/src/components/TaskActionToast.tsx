import { Show } from "solid-js";
import { openOrganizationSelector } from "../../../../host/src/channels-upgrade";
import { t } from "../../../../ui/src/lib/i18n";
import { codeOf, statusOf, type Status } from "../../../../ui/src/lib/status/index";
import { claveDe, detalleDe, prosaDe } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Toast, ToastPortal } from "../../../../ui/src/Toast";

/** El gesto sobre una tarea que falló: el aviso dice cuál y no la frase genérica del servicio. */
type TaskAction = "finish" | "archive" | "discard" | "pin";
export type TaskActionFailure = { action: TaskAction; error: unknown; retry?: () => void };

const TITULOS: Record<TaskAction, string> = {
  finish: "projects.sessions.action_failed.finish",
  archive: "projects.sessions.action_failed.archive",
  discard: "projects.sessions.action_failed.discard",
  pin: "projects.sessions.action_failed.pin",
};
/** Las frases que no explican nada: con ellas basta el título del gesto. */
const GENERICAS = new Set(["shell.service.failed", "common.failure.generic"]);

/** El porqué, en una frase para personas, o nada si el motor no dio uno. */
function taskActionCause(error: unknown): string | null {
  // `task_family_busy`: otro gesto tiene tomados los candados de la familia.
  if (codeOf(error) === "task_family_busy") return t("projects.sessions.action_failed.busy");
  const clave = claveDe(error);
  if (clave && GENERICAS.has(clave)) return null;
  const texto = prosaDe(error);
  return texto === t("common.failure.generic") || texto === t("shell.service.failed") ? null : texto;
}

function statusForTaskAction(failure: TaskActionFailure): Status {
  const base = statusOf(failure.error);
  const title = t(TITULOS[failure.action]);
  const cause = taskActionCause(failure.error);
  const text = cause ? `${title}\n${cause}` : title;
  return {
    ...base,
    what: text,
    action: failure.retry && base.clase === "error" ? "retry" : base.action,
    detail: base.clase === "error" ? detalleDe(failure.error) : "",
  };
}

/**
 * El fallo de un gesto puntual sobre una tarea (finalizar, archivar…), como
 * aviso de la pila y no como barra fija en el riel: el riel enseña estado, no
 * el resultado de un clic. Se queda hasta su cruz o el siguiente gesto.
 */
export function TaskActionToast(props: { failure: TaskActionFailure | null; onDismiss: () => void }) {
  return (
    <Show when={props.failure}>{(f) => {
      const status = () => statusForTaskAction(f());
      return (
        <ToastPortal>
          <Toast
            tone={status().clase === "error" ? "error" : "status"}
            data-task-action-error={f().action}
            onDismiss={props.onDismiss}
          >
            <div class="grid max-h-[50vh] min-w-0 gap-1 overflow-y-auto break-words">
              <StatusNote
                variant="toast"
                status={status()}
                actions={{
                  retry: f().retry
                    ? () => {
                        const retry = f().retry;
                        props.onDismiss();
                        retry?.();
                      }
                    : undefined,
                  select_workspace: () => {
                    props.onDismiss();
                    openOrganizationSelector();
                  },
                  select_org: () => {
                    props.onDismiss();
                    openOrganizationSelector();
                  },
                }}
              />
            </div>
          </Toast>
        </ToastPortal>
      );
    }}</Show>
  );
}
