import { For, Show, type JSX } from "solid-js";
import { cn } from "./lib/utils";

/**
 * @layer organism
 * La tabla de datos: encabezado fijo, filas alternas y celdas con borde fino.
 * La usan el visor de `.csv`/`.tsv` y las vistas declaradas de plugins; una
 * tabla nueva en una pantalla empieza aquí y no en un `<table>` suelto.
 *
 * `mono` es para datos crudos de archivo; sin él, la tipografía de interfaz.
 */
export function DataTable<Row>(props: {
  headers: readonly string[];
  rows: readonly Row[];
  cell: (row: Row, column: number) => JSX.Element;
  mono?: boolean;
  /** Pie que avisa que se muestra solo una parte. Ya traducido. */
  truncatedNote?: string | null;
  class?: string;
}) {
  return (
    <div class={cn("flex min-h-0 flex-1 flex-col", props.class)}>
      <div class="min-h-0 flex-1 overflow-auto">
        <table class={cn("w-full border-collapse text-left", props.mono ? "font-mono text-caption" : "text-label")}>
          <thead>
            <tr>
              <For each={props.headers}>
                {(header) => (
                  <th class="sticky top-0 border-r border-b border-border bg-surface-raised px-2 py-1 font-semibold whitespace-nowrap">
                    {header}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows}>
              {(row) => (
                <tr class="odd:bg-surface-muted">
                  <For each={props.headers}>
                    {(_, column) => (
                      <td class="border-r border-b border-border px-2 py-1 align-top whitespace-pre-wrap">
                        {props.cell(row, column())}
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <Show when={props.truncatedNote}>
        <p class="m-0 border-t border-border bg-surface-raised px-3 py-1.5 text-caption text-neutral-500">
          {props.truncatedNote}
        </p>
      </Show>
    </div>
  );
}
