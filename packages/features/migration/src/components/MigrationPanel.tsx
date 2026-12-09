import { createMemo, For, type JSX, Match, Show, Switch } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import {
  ChevronDown,
  CircleCheck,
  GitHubMark,
  KeyRound,
  Link2,
  MarcaAgente,
  McpMark,
  Sparkles,
  TriangleAlert,
} from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { Spinner } from "../../../../ui/src/Spinner";
import { formatProgressPercent, type MigrationState } from "../model.ts";
import { type GroupedReconnectItem, groupReconnectItems } from "../reconnect.ts";

export type MigrationPanelProps = {
  state: MigrationState;
  retrying?: boolean;
  onRetry: () => void;
  onContinueWithoutMigrating: () => void;
  onAcknowledge: () => void;
  header?: JSX.Element;
};

const ACTION_PRIMARY =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-primary-dark";
const ACTION_SECONDARY =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-surface-muted";
const TITLE =
  "m-0 font-display text-2xl leading-[1.15] font-bold tracking-[-0.03em] text-neutral-950 sm:text-[1.75rem]";
const BODY = "m-0 mt-2 text-body leading-relaxed text-neutral-500";
const CARD =
  "flex max-h-full w-full max-w-[30rem] flex-col rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8 motion-safe:animate-entrar";

function reconnectTitle(item: GroupedReconnectItem): string {
  if (item.kind === "danil") return t("launcher.migration.reauth.item.danil");
  if (item.kind === "connections") return t("launcher.migration.reauth.item.connections");
  return item.label;
}

function reconnectHint(item: GroupedReconnectItem): string {
  switch (item.kind) {
    case "danil":
      return t("launcher.migration.reauth.hint.danil");
    case "ai":
      return t("launcher.migration.reauth.hint.ai");
    case "connections":
    case "github":
      return t("launcher.migration.reauth.hint.connections");
    case "mcp":
      return t("launcher.migration.reauth.hint.integration");
    case "other":
      return t("launcher.migration.reauth.hint.other");
  }
}

function ReconnectIcon(props: { item: GroupedReconnectItem }) {
  return (
    <span
      class="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-surface text-neutral-950"
      aria-hidden="true"
    >
      <Switch fallback={<KeyRound size={15} class="text-neutral-700" />}>
        <Match when={props.item.kind === "danil"}>
          <MarcaAgente id="danil" size={16} />
        </Match>
        <Match when={props.item.kind === "ai" && props.item.provider}>
          {(provider) => <MarcaAgente id={provider()} size={16} />}
        </Match>
        <Match when={props.item.kind === "ai"}>
          <Sparkles size={15} class="text-neutral-700" />
        </Match>
        <Match when={props.item.kind === "connections"}>
          <Link2 size={15} class="text-neutral-700" />
        </Match>
        <Match when={props.item.kind === "github"}>
          <GitHubMark size={15} />
        </Match>
        <Match when={props.item.kind === "mcp"}>
          <McpMark size={15} />
        </Match>
      </Switch>
    </span>
  );
}

function BrandBadge() {
  return (
    <span
      class="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-surface-muted text-neutral-950"
      aria-hidden="true"
    >
      <MarcaAgente id="danil" size={20} />
    </span>
  );
}

/**
 * Pantalla de presentación pura de la compuerta de migración en startup.
 * Sigue el sistema visual de Desk en claro y oscuro, sin marcos de foco ni bordes de selección.
 */
export function MigrationPanel(props: MigrationPanelProps) {
  const groupedReconnect = createMemo(() =>
    props.state.estado === "requiere-reautenticar" ? groupReconnectItems(props.state.reconectar) : [],
  );

  return (
    <main class="flex h-full flex-col overflow-hidden bg-bg" data-migration-state={props.state.estado}>
      <Show when={props.header}>{props.header}</Show>
      <section class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 sm:px-10">
        <div class={CARD}>
          <Switch>
            <Match when={props.state.estado === "detectando"}>
              <div class="mb-5 flex items-center justify-between gap-3">
                <BrandBadge />
              </div>
              <h1 class={TITLE}>{t("launcher.migration.detecting.title")}</h1>
              <p class={BODY}>{t("launcher.migration.detecting.body")}</p>
              <div
                class="mt-6 flex items-center gap-3 rounded-xl border border-border bg-surface-muted px-4 py-3 text-ui text-neutral-700"
                role="status"
                aria-live="polite"
              >
                <Spinner size={16} class="text-primary" />
                <span>{t("launcher.migration.detecting.status")}</span>
              </div>
            </Match>

            <Match when={props.state.estado === "migrando" ? props.state : null}>
              {(migrating) => {
                const percent = () => formatProgressPercent(migrating().avance);
                const step = () => migrating().avance.paso;
                return (
                  <>
                    <div class="mb-5 flex items-center justify-between gap-3">
                      <BrandBadge />
                      <Show when={percent() !== null}>
                        <span class="rounded-full bg-surface-muted px-2.5 py-1 font-mono text-caption font-medium text-neutral-700 tabular-nums">
                          {percent()}%
                        </span>
                      </Show>
                    </div>
                    <h1 class={TITLE}>{t("launcher.migration.migrating.title")}</h1>
                    <p class={BODY}>{t("launcher.migration.migrating.body")}</p>
                    <div
                      class="mt-6 grid gap-3 rounded-xl border border-border bg-surface-muted p-4"
                      aria-live="polite"
                    >
                      <div
                        class="relative h-1.5 w-full overflow-hidden rounded-full bg-surface"
                        role="progressbar"
                        aria-label={t("launcher.migration.migrating.progress")}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent() ?? undefined}
                      >
                        <Show
                          when={percent() !== null}
                          fallback={
                            <div class="h-full w-1/3 rounded-full bg-primary motion-safe:animate-barrido" />
                          }
                        >
                          <div
                            class="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
                            style={{ width: `${percent()}%` }}
                          />
                        </Show>
                      </div>
                      <div class="flex items-center gap-2.5 text-ui text-neutral-700">
                        <Spinner size={14} class="text-primary" />
                        <span class="min-w-0 truncate">
                          {step() ?? t("launcher.migration.migrating.step_default")}
                        </span>
                      </div>
                    </div>
                  </>
                );
              }}
            </Match>

            <Match when={props.state.estado === "requiere-reautenticar"}>
              <div class="mb-5 flex items-center justify-between gap-3">
                <BrandBadge />
                <span class="inline-flex items-center gap-1.5 rounded-full bg-success/15 px-2.5 py-1 text-caption font-medium text-success-strong">
                  <CircleCheck size={13} aria-hidden="true" />
                  {t("launcher.migration.reauth.data_safe")}
                </span>
              </div>
              <h1 class={TITLE}>{t("launcher.migration.reauth.title")}</h1>
              <p class={BODY}>{t("launcher.migration.reauth.body")}</p>
              <Show when={groupedReconnect().length > 0}>
                <div class="mt-5 min-h-0 flex-1 overflow-y-auto rounded-xl border border-border bg-surface-muted max-h-[min(23rem,52vh)]">
                  <ul
                    class="m-0 list-none divide-y divide-border p-0"
                    data-migration-reconnect-list=""
                  >
                    <For each={groupedReconnect()}>
                      {(item) => (
                        <li
                          class="flex items-center gap-3 px-3.5 py-2.5"
                          data-migration-reconnect-item={item.id}
                        >
                          <ReconnectIcon item={item} />
                          <div class="min-w-0 flex-1">
                            <span class="block truncate text-ui font-medium text-neutral-950">
                              {reconnectTitle(item)}
                            </span>
                            <span class="block truncate text-caption text-neutral-500">
                              {reconnectHint(item)}
                            </span>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>
              <div class="mt-6 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                <p class="m-0 min-w-0 flex-1 text-caption text-neutral-500">
                  {t("launcher.migration.reauth.hint")}
                </p>
                <Button
                  size="md"
                  class={ACTION_PRIMARY}
                  onClick={() => props.onAcknowledge()}
                >
                  {t("launcher.migration.reauth.action")}
                </Button>
              </div>
            </Match>

            <Match when={props.state.estado === "listo"}>
              <div class="mb-5 flex items-center gap-3">
                <span
                  class="grid size-11 shrink-0 place-items-center rounded-xl bg-success/15 text-success-strong"
                  aria-hidden="true"
                >
                  <CircleCheck size={22} />
                </span>
              </div>
              <h1 class={TITLE}>{t("launcher.migration.ready.title")}</h1>
              <p class={BODY}>{t("launcher.migration.ready.body")}</p>
              <div class="mt-6 flex items-center justify-end border-t border-border pt-5">
                <Button
                  size="md"
                  class={ACTION_PRIMARY}
                  onClick={() => props.onAcknowledge()}
                >
                  {t("launcher.migration.ready.action")}
                </Button>
              </div>
            </Match>

            <Match when={props.state.estado === "fallido" ? props.state : null}>
              {(failed) => (
                <>
                  <div class="mb-5 flex items-center gap-3">
                    <span
                      class="grid size-11 shrink-0 place-items-center rounded-xl bg-error/15 text-error-strong"
                      aria-hidden="true"
                    >
                      <TriangleAlert size={22} />
                    </span>
                  </div>
                  <h1 class={TITLE}>{t("launcher.migration.failed.title")}</h1>
                  <p class={BODY}>{t("launcher.migration.failed.body")}</p>
                  <details class="group mt-5 overflow-hidden rounded-xl border border-border bg-surface-muted">
                    <summary class="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-label font-medium text-neutral-700 select-none outline-none hover:bg-neutral-200/50 focus-visible:bg-neutral-200/60 focus-visible:outline-none">
                      <span>{t("launcher.migration.failed.details")}</span>
                      <ChevronDown
                        size={14}
                        class="shrink-0 text-neutral-500 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                        aria-hidden="true"
                      />
                    </summary>
                    <p class="m-0 border-t border-border px-3.5 py-2.5 font-mono text-caption break-words text-neutral-700 select-text">
                      {failed().causa}
                    </p>
                  </details>
                  <div class="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-5">
                    <Button
                      size="md"
                      variant="secondary"
                      class={ACTION_SECONDARY}
                      onClick={() => props.onContinueWithoutMigrating()}
                    >
                      {t("launcher.migration.failed.continue_without")}
                    </Button>
                    <Button
                      size="md"
                      disabled={props.retrying}
                      class={ACTION_PRIMARY}
                      onClick={() => props.onRetry()}
                    >
                      <Show when={props.retrying}>
                        <Spinner size={14} />
                      </Show>
                      {t("launcher.migration.failed.retry")}
                    </Button>
                  </div>
                </>
              )}
            </Match>
          </Switch>
        </div>
      </section>
    </main>
  );
}
