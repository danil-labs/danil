import { Show, createMemo } from "solid-js";
import { DataTable } from "../../../../ui/src/DataTable";
import { t } from "../../../../ui/src/lib/i18n";
import { paddedHeader, parseTable } from "../../../../ui/src/lib/csv";

/**
 * Un `.csv` o `.tsv` como tabla. La primera fila es la de encabezados: es la
 * convención de una hoja exportada, y sin ella la tabla no tiene cómo nombrar
 * sus columnas.
 */
export default function DelimitedTable(props: { text: string; delim: string }) {
  const table = createMemo(() => parseTable(props.text, props.delim));

  return (
    <div class="flex h-full min-h-0 flex-col">
      <Show
        when={table().rows.length > 0}
        fallback={
          <p class="m-0 p-4 text-xs text-neutral-500">{t("code.file.table.empty")}</p>
        }
      >
        <DataTable
          mono
          headers={paddedHeader(table().rows)}
          rows={table().rows.slice(1)}
          cell={(row, column) => row[column] ?? ""}
          truncatedNote={table().truncated ? t("code.file.table.truncated") : null}
        />
      </Show>
    </div>
  );
}
