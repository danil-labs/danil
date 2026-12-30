import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import { For, Show } from "solid-js";
import { Button } from "./Button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "./DropdownMenu";

export type MenuSelectProps = {
  /** Qué se elige; el botón se lee con esto y lo elegido. */
  label: string;
  value: string | undefined;
  options: { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
  /** Un renglón aparte que hace otra cosa (agregar una opción que no está). */
  other?: { label: string; onSelect: () => void };
};

/**
 * Elegir una opción con el menú de Danil, del ancho de su columna. `Select` es el desplegable del sistema.
 * @layer molecule — Selector de una opción con el menú de Danil y, aparte, una acción.
 */
export function MenuSelect(props: MenuSelectProps) {
  const chosen = () => props.options.find((option) => option.value === props.value)?.label ?? "";
  return (
    <DropdownMenu sameWidth>
      <DropdownMenuTrigger as={Button} type="button" variant="secondary" disabled={props.disabled} aria-label={`${props.label}: ${chosen()}`}>
        <span class="min-w-0 flex-1 truncate text-left">{chosen()}</span>
        <ChevronDown size={14} class="shrink-0" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <For each={props.options}>
          {(option) => (
            <DropdownMenuItem class="flex items-center gap-2" onSelect={() => { if (option.value !== props.value) props.onChange(option.value); }}>
              <span class="min-w-0 flex-1 truncate">{option.label}</span>
              <Show when={option.value === props.value}><Check size={14} class="shrink-0" aria-hidden /></Show>
            </DropdownMenuItem>
          )}
        </For>
        <Show when={props.other}>
          {(other) => (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => other().onSelect()}>{other().label}</DropdownMenuItem>
            </>
          )}
        </Show>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
