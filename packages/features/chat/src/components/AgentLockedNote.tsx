import Lock from "lucide-solid/icons/lock";
import { Show } from "solid-js";

/** Por qué la tarea no puede cambiar de agente, a la vista en el selector de modelo. */
export function AgentLockedNote(props: { reason?: string | null }) {
  return (
    <Show when={props.reason}>
      {(reason) => (
        <p class="m-0 flex shrink-0 items-start gap-1.5 border-b border-border px-3 py-2 text-xs text-neutral-500" role="note" data-agent-locked>
          <Lock size={12} class="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{reason()}</span>
        </p>
      )}
    </Show>
  );
}
