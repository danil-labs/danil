import type { JSX } from "solid-js";

/** Un dato del plugin instalado (dónde se usa, qué cuenta) y, si se puede, su botón para cambiarlo. */
export function ExtensionFact(props: { label: string; value: string; children?: JSX.Element }) {
  return (
    <div class="flex min-w-0 items-center justify-between gap-3">
      <span class="grid min-w-0 gap-0.5 text-xs">
        <span class="font-medium text-neutral-950">{props.label}</span>
        <span class="min-w-0 text-neutral-500 wrap-anywhere">{props.value}</span>
      </span>
      {props.children}
    </div>
  );
}
