/**
 * @layer organism
 * Renderizador nativo para vistas declaradas de plugins (`render: "declared"`).
 * El plugin solo provee datos y estructura (`table` | `form` | `card` | `list`);
 * Danil aporta todos los estilos, componentes y accesibilidad (cero código JS del plugin).
 * Las formas viven en `DeclaredViewParts.tsx`; el modelo, en `lib/declared-view.ts`.
 */
import { createEffect, createMemo, createSignal, Match, on, Show, Switch } from "solid-js";
import {
  DeclaredActions,
  DeclaredCards,
  DeclaredEmpty,
  DeclaredForm,
  DeclaredList,
  DeclaredTable,
  ToolResultBlock,
} from "./DeclaredViewParts";
import { asFailure, statusFromFailure, type Failure } from "./Failure";
import { Input } from "./Input";
import {
  filterRecords,
  formArguments,
  inferColumns,
  normalizeRecords,
  pickDeclaredText,
  sheetRecords,
  type DeclaredActionSpec,
  type DeclaredRecord,
  type DeclaredViewSpec,
} from "./lib/declared-view";
import { t } from "./lib/i18n";
import { cn } from "./lib/utils";
import { StatusNote } from "./StatusNote";

export {
  pickDeclaredText,
  readDataPath,
  type DeclaredActionSpec,
  type DeclaredFieldSpec,
  type DeclaredLocalizedText,
  type DeclaredViewSpec,
} from "./lib/declared-view";
export { ToolResultBlock } from "./DeclaredViewParts";

/** A partir de cuántas filas la tabla ofrece filtrar. */
const FILTER_FROM_ROWS = 6;

/** @layer organism — Pantalla de un plugin declarado a partir de su manifiesto de UI. */
export function DeclaredPluginView(props: {
  view: DeclaredViewSpec;
  title?: string;
  locale?: string;
  /** Datos ya disponibles (p. ej. resultado de una herramienta en chat o filas de archivo). */
  data?: unknown;
  /** Filas tabulares crudas (primera fila = encabezados), útil para visores `.csv`/`.xlsx`. */
  sheetRows?: string[][];
  truncated?: boolean;
  compact?: boolean;
  onInvokeTool?: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
}) {
  const locale = () => props.locale ?? "es";
  const [loadedData, setLoadedData] = createSignal<unknown>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);
  const [filterText, setFilterText] = createSignal("");
  const [formValues, setFormValues] = createSignal<Record<string, string>>({});
  const [actionBusy, setActionBusy] = createSignal<string | null>(null);
  const [actionResult, setActionResult] = createSignal<unknown>(undefined);

  const run = async (tool: string, args: DeclaredRecord, onDone: (result: unknown) => void) => {
    if (!props.onInvokeTool) return;
    setFailure(null);
    try {
      onDone(await props.onInvokeTool(tool, args));
    } catch (err) {
      setFailure(asFailure(err));
    }
  };

  createEffect(
    on([() => props.view.tool, () => props.view.component], ([tool, component]) => {
      if (!tool || component === "form" || props.data !== undefined || props.sheetRows !== undefined) return;
      setLoading(true);
      void run(tool, {}, setLoadedData).finally(() => setLoading(false));
    }),
  );

  const executeAction = (action: DeclaredActionSpec, row?: DeclaredRecord) => {
    setActionBusy(action.id);
    void run(action.tool, row ? { ...row } : {}, setActionResult).finally(() => setActionBusy(null));
  };

  const submitForm = () => {
    const tool = props.view.tool;
    if (!tool) return;
    setLoading(true);
    void run(tool, formArguments(props.view.fields ?? [], formValues()), setActionResult).finally(() =>
      setLoading(false),
    );
  };

  const records = createMemo(() =>
    props.sheetRows && props.sheetRows.length > 1
      ? sheetRecords(props.sheetRows)
      : normalizeRecords(props.data !== undefined ? props.data : loadedData(), props.view.data_path),
  );
  const columns = createMemo(() => inferColumns(props.view.columns, props.sheetRows, records()));
  const visibleRecords = createMemo(() => filterRecords(records(), filterText()));
  const emptyText = () => pickDeclaredText(props.view.empty_message, locale(), t("shell.plugin.empty"));
  const headerActions = () => (props.view.component === "card" ? [] : (props.view.actions ?? []));
  const showFilter = () => props.view.component === "table" && records().length >= FILTER_FROM_ROWS;

  return (
    <div
      data-declared-plugin-view={props.view.component}
      class={cn(
        "flex min-h-0 min-w-0 flex-col bg-surface text-neutral-950",
        props.compact ? "gap-2 rounded-md border border-border p-3" : "h-full flex-1 gap-3 p-4",
      )}
    >
      <Show when={props.title || headerActions().length > 0 || showFilter()}>
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <Show when={props.title}>
            <h2 class={cn("m-0 font-semibold text-neutral-950", props.compact ? "text-ui" : "text-body")}>{props.title}</h2>
          </Show>
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={showFilter()}>
              <Input
                type="search"
                density="sm"
                class="w-48"
                value={filterText()}
                onInput={(e) => setFilterText(e.currentTarget.value)}
                placeholder={t("shell.plugin.filter")}
                aria-label={t("shell.plugin.filter")}
              />
            </Show>
            <DeclaredActions actions={headerActions()} locale={locale()} busyId={actionBusy()} onRun={(a) => executeAction(a)} />
          </div>
        </div>
      </Show>

      <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>

      <Show
        when={!loading()}
        fallback={
          <p class="m-0 py-4 text-label text-neutral-500" role="status">
            {t("shell.plugin.loading_view")}
          </p>
        }
      >
        <Switch>
          <Match when={props.view.component === "form"}>
            <DeclaredForm
              fields={props.view.fields ?? []}
              locale={locale()}
              busy={loading()}
              values={formValues()}
              onChange={(key, value) => setFormValues((prev) => ({ ...prev, [key]: value }))}
              onSubmit={submitForm}
            />
          </Match>
          <Match when={visibleRecords().length === 0 || (props.view.component === "table" && columns().length === 0)}>
            <DeclaredEmpty>{emptyText()}</DeclaredEmpty>
          </Match>
          <Match when={props.view.component === "table"}>
            <DeclaredTable columns={columns()} records={visibleRecords()} locale={locale()} truncated={props.truncated} />
          </Match>
          <Match when={props.view.component === "card"}>
            <DeclaredCards
              view={props.view}
              records={visibleRecords()}
              locale={locale()}
              compact={props.compact}
              busyId={actionBusy()}
              onRun={executeAction}
            />
          </Match>
          <Match when={props.view.component === "list"}>
            <DeclaredList view={props.view} records={visibleRecords()} />
          </Match>
        </Switch>
      </Show>

      <Show when={actionResult() !== undefined}>
        <ToolResultBlock result={actionResult()} />
      </Show>
    </div>
  );
}

export default DeclaredPluginView;
