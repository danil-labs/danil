/**
 * Sección «Servidores MCP» dentro de Configuración › Conectores.
 * Lista los servidores MCP del workspace (personalizados e integrados),
 * permite agregar nuevos mediante diálogo y quitar personalizados con confirmación inline.
 */
import Plus from "lucide-solid/icons/plus";
import Server from "lucide-solid/icons/server";
import { type Accessor, createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { isNoMachines } from "../../../../host/src/platform";
import { lockedBy } from "../../../../session/src/governance";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { GovernedNotice } from "../../../../ui/src/Governed";
import { t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { classifyMcpServers } from "../model/custom-mcp";
import { type ConnectionsScope, connectionsStore, unknownAfterError } from "../queries/connections-store";
import { removeMcpServer } from "../queries/engine-mcp";
import { CustomMcpDialog } from "./CustomMcpDialog";
import { MachineRequiredNotice } from "./MachineRequiredNotice";

export function McpServersSection(props: { scope: Accessor<ConnectionsScope> }) {
  const store = connectionsStore();
  const [addOpen, setAddOpen] = createSignal(false);
  const [confirming, setConfirming] = createSignal<string | null>(null);
  const [removing, setRemoving] = createSignal<string | null>(null);
  const [removeFailure, setRemoveFailure] = createSignal<Failure | null>(null);

  const noMachines = createMemo(() => isNoMachines());
  const scopeKey = createMemo(() => store.keyOf(props.scope()));
  const locked = () => lockedBy("mcp_servers") !== null;

  createEffect(
    on([scopeKey, noMachines, store.invalidations], ([, withoutMachine]) => {
      if (withoutMachine) return;
      void store.ensure(props.scope(), ["servers"]);
    }),
  );

  const entry = () => store.peek(props.scope(), "servers");
  const loadFailed = () => unknownAfterError(entry());
  const loading = () => entry().value === null && entry().pending;
  const classified = createMemo(() => classifyMcpServers(entry().value ?? []));

  function refreshServers() {
    store.invalidate(["servers", "known"]);
    if (!noMachines()) return store.ensure(props.scope(), ["servers"]);
  }

  async function confirmRemove(name: string) {
    if (removing()) return;
    setRemoving(name);
    setRemoveFailure(null);
    try {
      await removeMcpServer({ name });
      setConfirming(null);
      await refreshServers();
    } catch (error) {
      setRemoveFailure(asFailure(error));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section class="grid min-w-0 gap-3 border-t border-border pt-6" data-mcp-servers-section="">
      <header class="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div class="grid min-w-0 flex-1 gap-0.5">
          <h3 class="m-0 text-base font-semibold text-neutral-950">{t("settings.connectors.mcp.title")}</h3>
          <p class="m-0 text-ui text-neutral-500">{t("settings.connectors.mcp.summary")}</p>
        </div>
        <Show when={!noMachines()}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            class="shrink-0"
            disabled={locked()}
            onClick={() => {
              setRemoveFailure(null);
              setAddOpen(true);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            {t("settings.connectors.mcp.add")}
          </Button>
        </Show>
      </header>

      <GovernedNotice section="mcp_servers" />

      <Show when={!noMachines()} fallback={<MachineRequiredNotice />}>
        <Show
          when={!loadFailed()}
          fallback={
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised px-3.5 py-2.5">
              <div class="min-w-0 flex-1">
                <StatusNote status={statusFromFailure(asFailure(entry().error))} />
              </div>
              <Button type="button" variant="secondary" size="sm" onClick={() => void refreshServers()}>
                {t("settings.connectors.mcp.retry")}
              </Button>
            </div>
          }
        >
          <Show
            when={!loading()}
            fallback={
              <div class="rounded-lg border border-border bg-surface-raised px-3.5 py-3 text-ui text-neutral-500">
                {t("settings.connectors.mcp.loading")}
              </div>
            }
          >
            <Show
              when={classified().all.length > 0}
              fallback={
                <div class="rounded-lg border border-border bg-surface-raised px-4 py-5 text-ui text-neutral-500">
                  {t("settings.connectors.mcp.empty")}
                </div>
              }
            >
              <ul class="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised p-0">
                <For each={classified().all}>
                  {(server) => (
                    <li
                      class="grid min-w-0 gap-2 px-3.5 py-2.5"
                      data-mcp-server={server.name}
                      data-mcp-managed={server.managed ? "true" : "false"}
                    >
                      <div class="flex min-w-0 items-center gap-3">
                        <span
                          class="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-surface-muted text-neutral-700"
                          aria-hidden="true"
                        >
                          <Server size={14} />
                        </span>
                        <div class="grid min-w-0 flex-1 gap-0.5">
                          <span class="truncate text-ui font-semibold text-neutral-950">{server.name}</span>
                          <span
                            class="truncate font-mono text-caption text-neutral-500"
                            title={server.source || undefined}
                          >
                            {server.source || t("settings.tools.no_source")}
                          </span>
                        </div>
                        <Badge tone={server.managed ? "neutral" : "success"} class="shrink-0">
                          {server.managed
                            ? t("settings.connectors.mcp.badge.builtin")
                            : t("settings.connectors.mcp.badge.connected")}
                        </Badge>
                        <Show when={server.removable}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            class="shrink-0"
                            disabled={locked() || removing() === server.name || confirming() === server.name}
                            onClick={() => {
                              setRemoveFailure(null);
                              setConfirming(server.name);
                            }}
                          >
                            {t("settings.connectors.mcp.remove")}
                          </Button>
                        </Show>
                      </div>

                      <Show when={confirming() === server.name}>
                        <div
                          class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface-muted px-3 py-2"
                          data-mcp-remove-confirm={server.name}
                        >
                          <span class="text-xs text-neutral-950">
                            {t("settings.connectors.mcp.remove_confirm", { name: server.name })}
                          </span>
                          <div class="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="compact"
                              disabled={removing() === server.name}
                              onClick={() => setConfirming(null)}
                            >
                              {t("settings.connectors.cancel")}
                            </Button>
                            <Button
                              type="button"
                              variant="danger"
                              size="compact"
                              disabled={removing() === server.name}
                              onClick={() => void confirmRemove(server.name)}
                            >
                              {t("settings.connectors.mcp.remove_yes")}
                            </Button>
                          </div>
                        </div>
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </Show>
        </Show>

        <Show when={removeFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
      </Show>

      <CustomMcpDialog open={addOpen()} onOpenChange={setAddOpen} onAdded={refreshServers} />
    </section>
  );
}
