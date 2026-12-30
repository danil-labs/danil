import Check from "lucide-solid/icons/check";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { createUniqueId, For, type JSX, Show } from "solid-js";
import { Badge } from "./Badge";
import { cn } from "./lib/utils";

export type PermissionItem = { label: string; missing?: boolean };

/**
 * Lo que una app podrá hacer con una cuenta, con palabras de quien la usa. Nunca el nombre técnico de un permiso.
 * @layer molecule — Lista de permisos con su título: qué se podrá hacer y cuál falta.
 */
export function PermissionList(props: {
  title: string;
  items: readonly PermissionItem[];
  /** La etiqueta de un permiso que falta. */
  missingLabel: string;
  /** Debajo de la lista, en tono secundario. */
  note?: JSX.Element;
}) {
  const id = createUniqueId();
  return (
    <section class="grid min-w-0 gap-2" aria-labelledby={id} data-permission-list="">
      <h3 id={id} class="m-0 text-ui font-semibold text-neutral-950">{props.title}</h3>
      <Show when={props.items.length > 0}>
        <ul class="m-0 grid list-none divide-y divide-border rounded-md border border-border p-0">
          <For each={props.items}>
            {(item) => (
              <li class="flex min-w-0 items-start gap-2.5 px-3 py-2.5 text-ui text-neutral-950">
                <span class={cn("mt-0.5 shrink-0", item.missing ? "text-warning-strong" : "text-success-strong")} aria-hidden="true">
                  {item.missing ? <TriangleAlert size={14} /> : <Check size={14} />}
                </span>
                <span class="min-w-0 flex-1 wrap-anywhere">{item.label}</span>
                <Show when={item.missing}>
                  <Badge tone="warning">{props.missingLabel}</Badge>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={props.note}>
        <p class="m-0 text-xs text-neutral-500">{props.note}</p>
      </Show>
    </section>
  );
}
