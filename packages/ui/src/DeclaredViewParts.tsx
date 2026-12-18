/**
 * @layer organism
 * Las formas de una vista declarada de plugin, armadas con los átomos de
 * `packages/ui`: tabla (`DataTable`), tarjetas, lista y formulario
 * (`Input`/`Select`/`Button`). El plugin no pone estilos.
 */
import { For, Show, type JSX } from "solid-js";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { DataTable } from "./DataTable";
import { Input } from "./Input";
import { t } from "./lib/i18n";
import {
  formatCellValue,
  formatResult,
  pickDeclaredText,
  readDataPath,
  safeDisplayImageUrl,
  type DeclaredActionSpec,
  type DeclaredFieldSpec,
  type DeclaredRecord,
  type DeclaredViewSpec,
} from "./lib/declared-view";
import { cn } from "./lib/utils";
import { Select } from "./Select";

const actionVariant = (style: DeclaredActionSpec["style"]) =>
  style === "primary" ? "primary" : style === "danger" ? "danger" : "secondary";

/** @layer molecule — Botones de acción declarados por un plugin. */
export function DeclaredActions(props: {
  actions: readonly DeclaredActionSpec[];
  locale: string;
  busyId: string | null;
  onRun: (action: DeclaredActionSpec) => void;
}) {
  return (
    <For each={props.actions}>
      {(action) => (
        <Button
          size="compact"
          variant={actionVariant(action.style)}
          disabled={props.busyId === action.id}
          onClick={() => props.onRun(action)}
        >
          {pickDeclaredText(action.label, props.locale, action.id)}
        </Button>
      )}
    </For>
  );
}

/** Un valor de celda: texto, o `Badge` si la columna es de tipo `badge`. */
function CellValue(props: { value: unknown; kind?: DeclaredFieldSpec["kind"] }) {
  const text = () => formatCellValue(props.value, props.kind);
  return (
    <Show when={props.kind === "badge" && text()} fallback={text()}>
      <Badge tone="active">{text()}</Badge>
    </Show>
  );
}

/** @layer atom — Texto de vacío de una vista declarada. */
export function DeclaredEmpty(props: { children: JSX.Element }) {
  return <p class="m-0 py-4 text-label text-neutral-500">{props.children}</p>;
}

/** @layer organism — Tabla de registros de una vista declarada. */
export function DeclaredTable(props: {
  columns: readonly DeclaredFieldSpec[];
  records: readonly DeclaredRecord[];
  locale: string;
  truncated?: boolean;
}) {
  return (
    <DataTable
      class="rounded-md border border-border"
      headers={props.columns.map((col) => pickDeclaredText(col.label, props.locale, col.key))}
      rows={props.records}
      cell={(row, column) => {
        const col = props.columns[column];
        return col ? <CellValue value={readDataPath(row, col.key)} kind={col.kind} /> : null;
      }}
      truncatedNote={props.truncated ? t("code.file.table.truncated") : null}
    />
  );
}

function RecordHeading(props: { view: DeclaredViewSpec; item: DeclaredRecord; as: "h3" | "p" }) {
  const title = () => formatCellValue(readDataPath(props.item, props.view.title_field ?? "name")) || "—";
  // Sin campo declarado no hay subtítulo: `readDataPath` sin ruta devuelve el registro entero.
  const subtitle = () =>
    props.view.subtitle_field ? formatCellValue(readDataPath(props.item, props.view.subtitle_field)) : "";
  return (
    <div class="min-w-0 flex-1">
      <Show when={props.as === "h3"} fallback={<p class="m-0 truncate font-medium text-neutral-950">{title()}</p>}>
        <h3 class="m-0 truncate text-ui font-semibold text-neutral-950">{title()}</h3>
      </Show>
      <Show when={subtitle()}>
        <p class="m-0 mt-0.5 truncate text-caption text-neutral-500">{subtitle()}</p>
      </Show>
    </div>
  );
}

function RecordBadge(props: { view: DeclaredViewSpec; item: DeclaredRecord }) {
  const badge = () => formatCellValue(readDataPath(props.item, props.view.badge_field));
  return (
    <Show when={props.view.badge_field && badge()}>
      <Badge tone="active" class="shrink-0">{badge()}</Badge>
    </Show>
  );
}

/** @layer organism — Tarjetas de registros de una vista declarada. */
export function DeclaredCards(props: {
  view: DeclaredViewSpec;
  records: readonly DeclaredRecord[];
  locale: string;
  compact?: boolean;
  busyId: string | null;
  onRun: (action: DeclaredActionSpec, item: DeclaredRecord) => void;
}) {
  return (
    <div class={cn("grid grid-cols-1 gap-2.5 sm:grid-cols-2", !props.compact && "lg:grid-cols-3")}>
      <For each={props.records}>
        {(item) => {
          const image = () => (props.view.image_field ? safeDisplayImageUrl(readDataPath(item, props.view.image_field)) : null);
          return (
            <article data-declared-card="" class="flex flex-col gap-2 rounded-md border border-border bg-surface-raised p-3">
              <div class="flex items-start gap-2.5">
                <Show when={image()}>
                  {(src) => (
                    <img
                      src={src()}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      class="size-14 shrink-0 rounded-md border border-border object-cover"
                    />
                  )}
                </Show>
                <RecordHeading view={props.view} item={item} as="h3" />
                <RecordBadge view={props.view} item={item} />
              </div>
              <Show when={(props.view.fields?.length ?? 0) > 0}>
                <dl class="m-0 grid gap-1 border-t border-border pt-2 text-label">
                  <For each={props.view.fields ?? []}>
                    {(field) => (
                      <Show when={formatCellValue(readDataPath(item, field.key), field.kind)}>
                        <div class="flex items-baseline justify-between gap-2">
                          <dt class="shrink-0 text-neutral-500">{pickDeclaredText(field.label, props.locale, field.key)}</dt>
                          <dd class="m-0 truncate text-right text-neutral-950">
                            <CellValue value={readDataPath(item, field.key)} kind={field.kind} />
                          </dd>
                        </div>
                      </Show>
                    )}
                  </For>
                </dl>
              </Show>
              <Show when={(props.view.actions?.length ?? 0) > 0}>
                <div class="flex flex-wrap gap-1.5 pt-1">
                  <DeclaredActions
                    actions={props.view.actions ?? []}
                    locale={props.locale}
                    busyId={props.busyId}
                    onRun={(action) => props.onRun(action, item)}
                  />
                </div>
              </Show>
            </article>
          );
        }}
      </For>
    </div>
  );
}

/** @layer organism — Lista de registros de una vista declarada. */
export function DeclaredList(props: { view: DeclaredViewSpec; records: readonly DeclaredRecord[] }) {
  return (
    <ul class="m-0 flex list-none flex-col divide-y divide-border rounded-md border border-border p-0">
      <For each={props.records}>
        {(item) => (
          <li class="flex items-center justify-between gap-3 px-3 py-2 text-label">
            <RecordHeading view={props.view} item={item} as="p" />
            <RecordBadge view={props.view} item={item} />
          </li>
        )}
      </For>
    </ul>
  );
}

/** @layer organism — Formulario declarado por un plugin. */
export function DeclaredForm(props: {
  fields: readonly DeclaredFieldSpec[];
  locale: string;
  busy: boolean;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  onSubmit: () => void;
}) {
  const inputType = (kind: DeclaredFieldSpec["kind"]) =>
    kind === "number" || kind === "currency" ? "number" : kind === "date" ? "date" : "text";
  return (
    <form
      class="flex max-w-xl flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
    >
      <For each={props.fields}>
        {(field) => (
          <label class="flex flex-col gap-1 text-label font-medium text-neutral-700">
            <span>
              {pickDeclaredText(field.label, props.locale, field.key)}
              <Show when={field.required}>
                <span class="ml-0.5 text-error-strong" aria-hidden="true">*</span>
              </Show>
            </span>
            <Show
              when={field.kind === "select" && (field.options?.length ?? 0) > 0}
              fallback={
                <Input
                  density="sm"
                  type={inputType(field.kind)}
                  required={field.required}
                  placeholder={pickDeclaredText(field.placeholder, props.locale, "")}
                  value={props.values[field.key] ?? ""}
                  onInput={(e) => props.onChange(field.key, e.currentTarget.value)}
                />
              }
            >
              <Select
                density="sm"
                required={field.required}
                value={props.values[field.key] ?? ""}
                onChange={(e) => props.onChange(field.key, e.currentTarget.value)}
              >
                <option value="">—</option>
                <For each={field.options ?? []}>{(option) => <option value={option}>{option}</option>}</For>
              </Select>
            </Show>
          </label>
        )}
      </For>
      <div class="flex items-center gap-2 pt-1">
        <Button type="submit" variant="primary" size="compact" disabled={props.busy}>
          {t("shell.plugin.run")}
        </Button>
      </div>
    </form>
  );
}

/**
 * El resultado crudo de una herramienta (acción o menú), en la tipografía de datos.
 * @layer molecule — Resultado crudo de una herramienta de plugin.
 */
export function ToolResultBlock(props: { result: unknown }) {
  return (
    <pre class="m-0 max-h-48 overflow-auto rounded-md border border-border bg-surface-raised p-2 font-mono text-caption whitespace-pre-wrap text-neutral-700">
      {formatResult(props.result)}
    </pre>
  );
}
