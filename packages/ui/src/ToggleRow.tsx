import { type JSX, Show, splitProps } from "solid-js";
import { Toggle } from "./Toggle";

/**
 * Un renglón de una lista de interruptores: el nombre a la izquierda y el interruptor a la derecha, también en
 * pantallas angostas.
 * @layer molecule — Renglón con nombre e interruptor dentro de una lista de opciones.
 */
export function ToggleRow(
  props: Omit<JSX.HTMLAttributes<HTMLDivElement>, "class" | "onChange"> & {
    label: string;
    /** Junto al nombre, en tono secundario. */
    note?: string;
    checked: boolean;
    disabled?: boolean;
    onChange: (value: boolean) => void;
  },
) {
  const [own, rest] = splitProps(props, ["label", "note", "checked", "disabled", "onChange"]);
  return (
    <div class="flex min-w-0 items-center justify-between gap-3 px-3 py-2.5" {...rest}>
      <span class="min-w-0 text-ui wrap-anywhere text-neutral-950">
        {own.label}
        <Show when={own.note}>
          <span class="ml-1.5 text-xs text-neutral-500">{own.note}</span>
        </Show>
      </span>
      <Toggle checked={own.checked} label={own.label} disabled={own.disabled} onChange={own.onChange} />
    </div>
  );
}
