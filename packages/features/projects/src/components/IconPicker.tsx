import { For, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { AGENT_ICONS, agentIconId, type AgentIconId } from "../../../../ui/src/agentIcons";
import { AgentAvatar } from "../../../../ui/src/AgentAvatar";
import { Pressable } from "../../../../ui/src/Pressable";

/**
 * El selector de ícono: la librería entera (`agentIcons.ts`, astros y caras).
 * Lo comparten el perfil de un agente y el diálogo que lo crea. Elegir escribe
 * en la declaración del agente (`onChange` → `set_agent_icon`); no hay otro
 * almacén. Con `locked`, las opciones se ven pero no se eligen y el motivo va
 * debajo (agente de paquete, o un motor que aún no sabe escribir el ícono).
 */
export function IconPicker(props: {
  name: string;
  /** El ícono que el motor devuelve para el agente; un id desconocido no marca ninguna opción. */
  value: string | null | undefined;
  onChange: (icon: AgentIconId) => void;
  /** Por qué no se puede elegir; `null` si se puede. */
  locked?: string | null;
  /** El alta lo deja en una sola fila: tres filas de íconos alargan el diálogo. */
  class?: string;
}) {
  const elegido = () => agentIconId(props.value);
  return (
    <div class="grid gap-1.5" data-icon-picker data-icon-locked={props.locked ? "" : undefined}>
      <div class={cn("flex flex-wrap gap-1.5", props.class)}>
        <For each={AGENT_ICONS}>
          {(option) => (
            <Pressable
              class={cn(
                "grid size-11 place-items-center rounded-md border border-transparent bg-transparent outline-none hover:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
                elegido() === option && "border-border-strong bg-surface-muted",
              )}
              aria-pressed={elegido() === option}
              aria-label={t(`projects.agents.icon.${option}`)}
              title={props.locked ?? t(`projects.agents.icon.${option}`)}
              disabled={!!props.locked}
              data-icon-option={option}
              onClick={() => props.onChange(option)}
            >
              <AgentAvatar name={props.name} status="awake" icon={option} size={30} />
            </Pressable>
          )}
        </For>
      </div>
      <Show when={props.locked}>{(reason) => <p class="m-0 text-xs text-neutral-500" data-icon-locked-reason>{reason()}</p>}</Show>
    </div>
  );
}
