import { For, type JSX, Match, Show, Switch } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import { formatProgressPercent, type MigrationState } from "../model.ts";

export type MigrationPanelProps = {
  state: MigrationState;
  retrying?: boolean;
  onRetry: () => void;
  onContinueWithoutMigrating: () => void;
  onAcknowledge: () => void;
  header?: JSX.Element;
};

/**
 * Pantalla de presentación pura de la compuerta de migración en startup.
 * Sigue el sistema visual de Desk, sin marcos de foco ni bordes de selección.
 */
export function MigrationPanel(props: MigrationPanelProps) {
  return (
    <main class="flex h-full flex-col overflow-hidden bg-bg" data-migration-state={props.state.estado}>
      <Show when={props.header}>{props.header}</Show>
      <section class="flex min-h-0 flex-1 flex-col items-start justify-center overflow-y-auto px-10 py-10">
        <div class="w-full max-w-[34rem]">
          <Switch>
            <Match when={props.state.estado === "detectando"}>
              <h1 class="m-0 mb-3 text-3xl leading-tight font-display font-bold tracking-[-0.03em] text-neutral-950">
                {t("launcher.migration.detecting.title")}
              </h1>
              <p class="m-0 text-sm text-neutral-500" aria-live="polite">
                {t("launcher.migration.detecting.body")}
              </p>
            </Match>

            <Match when={props.state.estado === "migrando" ? props.state : null}>
              {(migrating) => {
                const percent = () => formatProgressPercent(migrating().avance);
                const step = () => migrating().avance.paso;
                return (
                  <>
                    <h1 class="m-0 mb-3 text-3xl leading-tight font-display font-bold tracking-[-0.03em] text-neutral-950">
                      {t("launcher.migration.migrating.title")}
                    </h1>
                    <p class="m-0 text-sm text-neutral-500">
                      {t("launcher.migration.migrating.body")}
                    </p>
                    <div class="mt-6 w-full" aria-live="polite">
                      <div class="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                        <div
                          class="h-full rounded-full bg-primary transition-[width] duration-200"
                          style={{ width: `${percent() ?? 35}%` }}
                        />
                      </div>
                      <div class="mt-2.5 flex items-center justify-between gap-3 text-xs text-neutral-500">
                        <span>{step() ?? t("launcher.migration.migrating.step_default")}</span>
                        <Show when={percent() !== null}>
                          <span>{percent()}%</span>
                        </Show>
                      </div>
                    </div>
                  </>
                );
              }}
            </Match>

            <Match when={props.state.estado === "requiere-reautenticar" ? props.state : null}>
              {(reauth) => (
                <>
                  <h1 class="m-0 mb-3 text-3xl leading-tight font-display font-bold tracking-[-0.03em] text-neutral-950">
                    {t("launcher.migration.reauth.title")}
                  </h1>
                  <p class="m-0 text-sm text-neutral-500">
                    {t("launcher.migration.reauth.body")}
                  </p>
                  <Show when={reauth().reconectar.length > 0}>
                    <ul class="m-0 mt-5 flex list-none flex-col gap-2 rounded-lg border border-border bg-surface-muted p-4">
                      <For each={reauth().reconectar}>
                        {(item) => (
                          <li class="flex items-center gap-2.5 text-sm text-neutral-950">
                            <span aria-hidden="true" class="size-2 shrink-0 rounded-full bg-primary" />
                            <span>{item.label}</span>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                  <div class="mt-7 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      class="outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0"
                      onClick={() => props.onAcknowledge()}
                    >
                      {t("launcher.migration.reauth.action")}
                    </Button>
                  </div>
                </>
              )}
            </Match>

            <Match when={props.state.estado === "listo"}>
              <h1 class="m-0 mb-3 text-3xl leading-tight font-display font-bold tracking-[-0.03em] text-neutral-950">
                {t("launcher.migration.ready.title")}
              </h1>
              <p class="m-0 text-sm text-neutral-500">
                {t("launcher.migration.ready.body")}
              </p>
              <div class="mt-7 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  class="outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0"
                  onClick={() => props.onAcknowledge()}
                >
                  {t("launcher.migration.ready.action")}
                </Button>
              </div>
            </Match>

            <Match when={props.state.estado === "fallido" ? props.state : null}>
              {(failed) => (
                <>
                  <h1 class="m-0 mb-3 text-3xl leading-tight font-display font-bold tracking-[-0.03em] text-neutral-950">
                    {t("launcher.migration.failed.title")}
                  </h1>
                  <p class="m-0 text-sm text-neutral-500">
                    {t("launcher.migration.failed.body")}
                  </p>
                  <p class="m-0 mt-4 rounded-md border border-border bg-surface-muted px-3 py-2 font-mono text-xs break-words text-neutral-950 select-text">
                    {failed().causa}
                  </p>
                  <div class="mt-7 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      disabled={props.retrying}
                      class="outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0"
                      onClick={() => props.onRetry()}
                    >
                      {t("launcher.migration.failed.retry")}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      class="outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0"
                      onClick={() => props.onContinueWithoutMigrating()}
                    >
                      {t("launcher.migration.failed.continue_without")}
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
