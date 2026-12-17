/**
 * Renderizador nativo para vistas declaradas de plugins (`render: "declared"`).
 * El plugin solo provee datos y estructura (`table` | `form` | `card` | `list`);
 * Danil aporta todos los estilos, componentes y accesibilidad (cero código JS del plugin).
 */
import { createEffect, createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { Button } from "./Button.tsx";
import { t } from "./lib/i18n.ts";
import { cn } from "./lib/utils.ts";

export type DeclaredLocalizedText = { es: string; en?: string };

export type DeclaredFieldSpec = {
  key: string;
  label: DeclaredLocalizedText;
  kind?: "text" | "number" | "currency" | "boolean" | "date" | "image" | "badge" | "select";
  required?: boolean;
  placeholder?: DeclaredLocalizedText;
  options?: string[];
};

export type DeclaredActionSpec = {
  id: string;
  label: DeclaredLocalizedText;
  tool: string;
  icon?: string;
  style?: "primary" | "secondary" | "danger";
};

export type DeclaredViewSpec = {
  component: "table" | "form" | "card" | "list";
  tool?: string;
  data_path?: string;
  title_field?: string;
  subtitle_field?: string;
  image_field?: string;
  badge_field?: string;
  empty_message?: DeclaredLocalizedText;
  columns?: DeclaredFieldSpec[];
  fields?: DeclaredFieldSpec[];
  actions?: DeclaredActionSpec[];
};

export function pickDeclaredText(
  text: DeclaredLocalizedText | undefined,
  locale: string,
  fallback = "",
): string {
  if (!text) return fallback;
  if (locale.toLowerCase().startsWith("en") && text.en?.trim()) return text.en.trim();
  return text.es || fallback;
}

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

/** Lee una ruta con puntos (incluyendo índices numéricos como `image_read_urls.0`). */
export function readDataPath(input: unknown, path?: string): unknown {
  if (!path) return input;
  let current: unknown = input;
  for (const segment of path.split(".")) {
    if (current === null || current === undefined) return undefined;
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(segment);
      current = Number.isInteger(idx) && idx >= 0 ? current[idx] : undefined;
    } else if (typeof current === "object") {
      const rec = current as Record<string, unknown>;
      current = Object.hasOwn(rec, segment) ? rec[segment] : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

function isSafeDisplayImageUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("https://")) return true;
  if (trimmed.startsWith("data:image/png;base64,") || trimmed.startsWith("data:image/jpeg;base64,") || trimmed.startsWith("data:image/webp;base64,")) {
    return true;
  }
  return false;
}

function formatCellValue(value: unknown, kind?: DeclaredFieldSpec["kind"]): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (kind === "currency") {
    const num = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(num)) {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(num);
    }
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return String(value);
}

function normalizeRecords(raw: unknown, dataPath?: string): Record<string, unknown>[] {
  const target = readDataPath(raw, dataPath);
  if (Array.isArray(target)) {
    return target.filter(
      (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item),
    );
  }
  if (target && typeof target === "object" && !Array.isArray(target)) {
    return [target as Record<string, unknown>];
  }
  return [];
}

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
  const [error, setError] = createSignal<string | null>(null);
  const [filterText, setFilterText] = createSignal("");
  const [formValues, setFormValues] = createSignal<Record<string, string>>({});
  const [actionBusy, setActionBusy] = createSignal<string | null>(null);
  const [actionResult, setActionResult] = createSignal<unknown>(undefined);

  const effectiveData = () => (props.data !== undefined ? props.data : loadedData());

  const runInitialTool = async () => {
    const tool = props.view.tool;
    if (!tool || props.view.component === "form" || props.data !== undefined || props.sheetRows !== undefined) return;
    if (!props.onInvokeTool) return;
    setLoading(true);
    setError(null);
    try {
      const result = await props.onInvokeTool(tool, {});
      setLoadedData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.failure.generic"));
    } finally {
      setLoading(false);
    }
  };

  createEffect(() => {
    // Re-ejecuta si cambia la vista declarada.
    void props.view.tool;
    void props.view.component;
    void runInitialTool();
  });

  const executeAction = async (act: DeclaredActionSpec, row?: Record<string, unknown>) => {
    if (!props.onInvokeTool) return;
    setActionBusy(act.id);
    setError(null);
    try {
      const result = await props.onInvokeTool(act.tool, row ? { ...row } : {});
      setActionResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.failure.generic"));
    } finally {
      setActionBusy(null);
    }
  };

  const submitForm = async (e: SubmitEvent) => {
    e.preventDefault();
    const tool = props.view.tool;
    if (!tool || !props.onInvokeTool) return;
    setLoading(true);
    setError(null);
    try {
      const values = formValues();
      const args: Record<string, unknown> = {};
      for (const field of props.view.fields ?? []) {
        const raw = values[field.key];
        if (raw === undefined || raw === "") continue;
        if (field.kind === "number" || field.kind === "currency") {
          const n = Number(raw);
          if (Number.isFinite(n)) args[field.key] = n;
        } else if (field.kind === "boolean") {
          args[field.key] = raw === "true";
        } else {
          args[field.key] = raw;
        }
      }
      const res = await props.onInvokeTool(tool, args);
      setActionResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("common.failure.generic"));
    } finally {
      setLoading(false);
    }
  };

  const records = createMemo(() => {
    if (props.sheetRows && props.sheetRows.length > 1) {
      const headers = props.sheetRows[0] ?? [];
      return props.sheetRows.slice(1).map((row) => {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          obj[h || `col_${i + 1}`] = row[i] ?? "";
        });
        return obj;
      });
    }
    return normalizeRecords(effectiveData(), props.view.data_path);
  });

  const inferredColumns = createMemo<DeclaredFieldSpec[]>(() => {
    if (props.view.columns && props.view.columns.length > 0) return props.view.columns;
    if (props.sheetRows && props.sheetRows.length > 0) {
      return (props.sheetRows[0] ?? []).map((h, i) => ({
        key: h || `col_${i + 1}`,
        label: { es: h || `Columna ${i + 1}`, en: h || `Column ${i + 1}` },
        kind: "text",
      }));
    }
    const first = records()[0];
    if (!first) return [];
    return Object.keys(first)
      .slice(0, 12)
      .map((key) => ({ key, label: { es: key, en: key }, kind: "text" as const }));
  });

  const filteredRecords = createMemo(() => {
    const q = filterText().trim().toLowerCase();
    const list = records();
    if (!q) return list;
    return list.filter((rec) =>
      Object.values(rec).some((val) => formatCellValue(val).toLowerCase().includes(q)),
    );
  });

  const emptyText = () =>
    pickDeclaredText(props.view.empty_message, locale(), t("shell.plugin.empty"));

  return (
    <div
      data-declared-plugin-view={props.view.component}
      class={cn(
        "flex min-h-0 min-w-0 flex-col bg-surface text-neutral-900",
        props.compact ? "gap-2 rounded-xl border border-border p-3" : "h-full flex-1 gap-3 p-4",
      )}
    >
      <Show when={props.title || (props.view.actions && props.view.actions.length > 0 && props.view.component !== "card")}>
        <div class="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <Show when={props.title}>
            <h2 class={cn("m-0 font-semibold text-neutral-950", props.compact ? "text-sm" : "text-base")}>
              {props.title}
            </h2>
          </Show>
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={props.view.component === "table" && records().length > 5}>
              <input
                type="search"
                value={filterText()}
                onInput={(e) => setFilterText(e.currentTarget.value)}
                placeholder={t("chat.search.placeholder") || "Filtrar…"}
                class="h-7 rounded-md border border-border bg-surface-raised px-2 text-xs text-neutral-900 outline-none focus:border-primary"
              />
            </Show>
            <For each={props.view.actions ?? []}>
              {(act) => (
                <Button
                  size="compact"
                  variant={act.style === "primary" ? "primary" : act.style === "danger" ? "danger" : "secondary"}
                  disabled={actionBusy() === act.id}
                  onClick={() => void executeAction(act)}
                >
                  {pickDeclaredText(act.label, locale(), act.id)}
                </Button>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={error()}>
        {(msg) => (
          <p class="m-0 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
            {msg()}
          </p>
        )}
      </Show>

      <Show when={loading()}>
        <p class="m-0 py-4 text-xs text-neutral-500" role="status">
          {t("shell.plugin.loading_view")}
        </p>
      </Show>

      <Show when={!loading()}>
        <Switch>
          <Match when={props.view.component === "table"}>
            <Show
              when={filteredRecords().length > 0 && inferredColumns().length > 0}
              fallback={<p class="m-0 py-4 text-xs text-neutral-500">{emptyText()}</p>}
            >
              <div class="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
                <table class="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr class="bg-surface-raised">
                      <For each={inferredColumns()}>
                        {(col) => (
                          <th class="sticky top-0 border-b border-r border-border px-2.5 py-1.5 font-semibold whitespace-nowrap text-neutral-700 last:border-r-0">
                            {pickDeclaredText(col.label, locale(), col.key)}
                          </th>
                        )}
                      </For>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={filteredRecords()}>
                      {(row) => (
                        <tr class="odd:bg-surface-muted/40 hover:bg-surface-raised">
                          <For each={inferredColumns()}>
                            {(col) => (
                              <td class="border-b border-r border-border px-2.5 py-1.5 align-top whitespace-pre-wrap last:border-r-0">
                                <Show
                                  when={col.kind === "badge"}
                                  fallback={formatCellValue(readDataPath(row, col.key), col.kind)}
                                >
                                  <span class="inline-flex rounded-full bg-neutral-200/80 px-2 py-0.5 text-[11px] font-medium text-neutral-800">
                                    {formatCellValue(readDataPath(row, col.key), col.kind)}
                                  </span>
                                </Show>
                              </td>
                            )}
                          </For>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              <Show when={props.truncated}>
                <p class="m-0 text-caption text-neutral-500">
                  {t("code.file.table.truncated")}
                </p>
              </Show>
            </Show>
          </Match>

          <Match when={props.view.component === "card"}>
            <Show
              when={records().length > 0}
              fallback={<p class="m-0 py-2 text-xs text-neutral-500">{emptyText()}</p>}
            >
              <div class={cn("grid gap-2.5", props.compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3")}>
                <For each={records()}>
                  {(item) => {
                    const img = () => readDataPath(item, props.view.image_field);
                    const title = () => formatCellValue(readDataPath(item, props.view.title_field ?? "name"));
                    const subtitle = () => formatCellValue(readDataPath(item, props.view.subtitle_field));
                    const badge = () => formatCellValue(readDataPath(item, props.view.badge_field));
                    return (
                      <article
                        data-declared-card=""
                        class="flex flex-col gap-2 rounded-lg border border-border bg-surface-raised p-3"
                      >
                        <div class="flex items-start gap-2.5">
                          <Show when={isSafeDisplayImageUrl(img())}>
                            <img
                              src={(img() as string).trim()}
                              alt={title()}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              class="size-14 shrink-0 rounded-md border border-border object-cover"
                            />
                          </Show>
                          <div class="min-w-0 flex-1">
                            <div class="flex items-start justify-between gap-2">
                              <h3 class="m-0 truncate text-sm font-semibold text-neutral-950">{title() || "—"}</h3>
                              <Show when={badge()}>
                                <span class="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                  {badge()}
                                </span>
                              </Show>
                            </div>
                            <Show when={subtitle()}>
                              <p class="m-0 mt-0.5 truncate font-mono text-[11px] text-neutral-500">{subtitle()}</p>
                            </Show>
                          </div>
                        </div>
                        <Show when={(props.view.fields?.length ?? 0) > 0}>
                          <dl class="m-0 grid gap-1 border-t border-border/60 pt-2 text-xs">
                            <For each={props.view.fields ?? []}>
                              {(field) => {
                                const val = () => formatCellValue(readDataPath(item, field.key), field.kind);
                                return (
                                  <Show when={val()}>
                                    <div class="flex items-baseline justify-between gap-2">
                                      <dt class="shrink-0 text-neutral-500">
                                        {pickDeclaredText(field.label, locale(), field.key)}
                                      </dt>
                                      <dd class="m-0 truncate text-right text-neutral-900">
                                        <Show when={field.kind === "badge"} fallback={val()}>
                                          <span class="rounded-full bg-neutral-200/80 px-1.5 py-0.5 text-[11px] font-medium">
                                            {val()}
                                          </span>
                                        </Show>
                                      </dd>
                                    </div>
                                  </Show>
                                );
                              }}
                            </For>
                          </dl>
                        </Show>
                        <Show when={(props.view.actions?.length ?? 0) > 0}>
                          <div class="flex flex-wrap gap-1.5 pt-1">
                            <For each={props.view.actions ?? []}>
                              {(act) => (
                                <Button
                                  size="compact"
                                  variant={act.style === "primary" ? "primary" : act.style === "danger" ? "danger" : "secondary"}
                                  disabled={actionBusy() === act.id}
                                  onClick={() => void executeAction(act, item)}
                                >
                                  {pickDeclaredText(act.label, locale(), act.id)}
                                </Button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </article>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Match>

          <Match when={props.view.component === "list"}>
            <Show
              when={records().length > 0}
              fallback={<p class="m-0 py-2 text-xs text-neutral-500">{emptyText()}</p>}
            >
              <ul class="m-0 flex list-none flex-col divide-y divide-border rounded-lg border border-border p-0">
                <For each={records()}>
                  {(item) => {
                    const title = () => formatCellValue(readDataPath(item, props.view.title_field ?? "name"));
                    const subtitle = () => formatCellValue(readDataPath(item, props.view.subtitle_field));
                    const badge = () => formatCellValue(readDataPath(item, props.view.badge_field));
                    return (
                      <li class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <div class="min-w-0 flex-1">
                          <p class="m-0 truncate font-medium text-neutral-950">{title() || "—"}</p>
                          <Show when={subtitle()}>
                            <p class="m-0 truncate text-neutral-500">{subtitle()}</p>
                          </Show>
                        </div>
                        <Show when={badge()}>
                          <span class="shrink-0 rounded-full bg-neutral-200/80 px-2 py-0.5 text-[11px] font-medium text-neutral-800">
                            {badge()}
                          </span>
                        </Show>
                      </li>
                    );
                  }}
                </For>
              </ul>
            </Show>
          </Match>

          <Match when={props.view.component === "form"}>
            <form class="flex max-w-xl flex-col gap-3" onSubmit={(e) => void submitForm(e)}>
              <For each={props.view.fields ?? []}>
                {(field) => (
                  <label class="flex flex-col gap-1 text-xs font-medium text-neutral-800">
                    <span>
                      {pickDeclaredText(field.label, locale(), field.key)}
                      <Show when={field.required}>
                        <span class="ml-0.5 text-danger">*</span>
                      </Show>
                    </span>
                    <Show
                      when={field.kind === "select" && field.options && field.options.length > 0}
                      fallback={
                        <input
                          type={field.kind === "number" || field.kind === "currency" ? "number" : field.kind === "date" ? "date" : "text"}
                          required={field.required}
                          placeholder={pickDeclaredText(field.placeholder, locale(), "")}
                          value={formValues()[field.key] ?? ""}
                          onInput={(e) =>
                            setFormValues((prev) => ({ ...prev, [field.key]: e.currentTarget.value }))
                          }
                          class="h-8 rounded-md border border-border bg-surface-raised px-2.5 text-xs text-neutral-950 outline-none focus:border-primary"
                        />
                      }
                    >
                      <select
                        required={field.required}
                        value={formValues()[field.key] ?? ""}
                        onChange={(e) =>
                          setFormValues((prev) => ({ ...prev, [field.key]: e.currentTarget.value }))
                        }
                        class="h-8 rounded-md border border-border bg-surface-raised px-2 text-xs text-neutral-950 outline-none focus:border-primary"
                      >
                        <option value="">—</option>
                        <For each={field.options ?? []}>
                          {(opt) => <option value={opt}>{opt}</option>}
                        </For>
                      </select>
                    </Show>
                  </label>
                )}
              </For>
              <div class="flex items-center gap-2 pt-1">
                <Button type="submit" variant="primary" size="compact" disabled={loading()}>
                  {t("shell.plugin.run")}
                </Button>
              </div>
            </form>
          </Match>
        </Switch>
      </Show>

      <Show when={actionResult() !== undefined}>
        <pre class="m-0 max-h-48 overflow-auto rounded-md border border-border bg-surface-raised p-2 font-mono text-[11px] text-neutral-800">
          {typeof actionResult() === "string"
            ? (actionResult() as string)
            : JSON.stringify(actionResult(), null, 2)}
        </pre>
      </Show>
    </div>
  );
}

export default DeclaredPluginView;
