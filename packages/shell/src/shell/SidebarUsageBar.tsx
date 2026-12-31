import AlertTriangle from "lucide-solid/icons/triangle-alert";
import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import { limitingWindow } from "../../../ui/src/lib/account-usage.ts";
import { t } from "../../../ui/src/lib/i18n";
import { cuandoVuelve, left, legible, type Window } from "../../../ui/src/lib/limits";
import { type Agent } from "../../../ui/src/lib/model.ts";
import { formatCreditsCount, formatCreditsInteger, isRetiredAgent, providerDisplayLabel } from "../../../ui/src/lib/tasks/index.ts";
import { cn } from "../../../ui/src/lib/utils";
import { MarcaAgente } from "../../../ui/src/icons";
import { ProviderQuota, providerQuotaBox, ProviderQuotaStrip } from "../../../ui/src/ProviderQuota";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { capabilities, isNoMachines } from "../../../host/src/platform";
import {
  type BootProviderUsage,
  readBootCredits,
  readBootUsageSnapshot,
  resolveCachedRemaining,
  sortSidebarProviders,
  writeBootCredits,
  writeBootUsageSnapshot,
} from "../../../session/src/rail-boot-hints";
import { displayWorkspaceContext } from "../../../session/src/workspace-context";
import { UsagePanel } from "../app/lazy-screens";
import { hasDanilCreditsCapability, useDanilCreditsStatus } from "./UsageTool";
import { type ActiveCard, type Usage, usageKey } from "./usage";

type SidebarProviderItem = {
  id: string;
  label: string;
  card: ActiveCard | null;
  remaining: number | null;
  resetsAt: number | null;
  /** Todos los límites que dio el proveedor, para el detalle al pasar el cursor. */
  windows: readonly Window[];
  failed: boolean;
  stale: boolean;
};

/**
 * Compact AI providers & quota strip pinned to the bottom of the left sidebar:
 * Danil Credits appears first with its numeric balance, followed by external providers
 * with an account, in a fixed canonical order, using cached consumption hints until live
 * reads arrive. `ProviderQuotaStrip` picks lines or rings from the width left.
 */
export default function SidebarUsageBar(props: {
  usage: Usage;
  agent: string;
  agents: readonly Agent[];
  workspace?: string | null;
  activeWorkspace?: string | null;
  onManage: () => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [selectedAgent, setSelectedAgent] = createSignal<string | null>(null);
  const showCredits = () => hasDanilCreditsCapability();
  const credits = useDanilCreditsStatus(showCredits);
  const creditsScope = () => capabilities().danilCredits?.scope?.() ?? displayWorkspaceContext() ?? null;
  const cached = createMemo(() => readBootUsageSnapshot(props.workspace));
  const cachedCredits = createMemo(() => readBootCredits(creditsScope()));

  const cardRead = (card: ActiveCard) => {
    const k = usageKey(card.agent, card.cuenta.id);
    const fresh = legible(props.usage.reads()[k]);
    if (fresh) return { read: fresh, stale: false };
    const old = props.usage.lastGoodReads()[k];
    return old ? { read: old, stale: true } : null;
  };

  const cardFailed = (card: ActiveCard) => {
    if (cardRead(card)) return false;
    const mode = props.usage.reads()[usageKey(card.agent, card.cuenta.id)]?.mode;
    return mode === "failed" || mode === "revoked" || mode === "waiting";
  };

  const displayCreditsAmount = () => {
    const live = credits.amount();
    if (typeof live === "number" && Number.isFinite(live)) return live;
    return cachedCredits();
  };

  const displayCreditsCompact = () => {
    const value = displayCreditsAmount();
    return value !== null ? formatCreditsCount(value) : null;
  };

  const displayCreditsInteger = () => {
    const value = displayCreditsAmount();
    return value !== null ? formatCreditsInteger(value) : null;
  };

  const creditsTitle = () => {
    const live = credits.amount();
    if (typeof live === "number" && Number.isFinite(live)) {
      return t("usage.tool.credits_title", { balance: credits.label() });
    }
    const compact = displayCreditsCompact();
    if (compact !== null) {
      return t("usage.tool.credits_title", {
        balance: t("chat.credits.amount", { count: compact }),
      });
    }
    return t("usage.tool.credits_title", { balance: credits.label() });
  };

  const liveAccountsReady = () => {
    const loadedFor = props.usage.accountsLoadedFor;
    if (loadedFor) {
      return Boolean(props.activeWorkspace && loadedFor() === props.activeWorkspace);
    }
    return props.usage.accountsByAgent().length > 0 || props.usage.activeCards().length > 0;
  };

  const liveProvidersList = createMemo(() => {
    const active = props.usage.activeCards();
    const byId = new Map<string, { id: string; label: string; card: ActiveCard | null }>();
    for (const a of props.agents) {
      if (isRetiredAgent(a.id) || byId.has(a.id)) continue;
      byId.set(a.id, { id: a.id, label: a.label, card: null });
    }
    for (const card of active) {
      if (isRetiredAgent(card.agent)) continue;
      const prev = byId.get(card.agent);
      byId.set(card.agent, {
        id: card.agent,
        label: prev?.label || card.label,
        card,
      });
    }
    return sortSidebarProviders([...byId.values()]);
  });

  const orderedProviders = createMemo<SidebarProviderItem[]>(() => {
    const liveList = liveProvidersList();
    const cachedProviders = cached()?.providers ?? [];
    const cachedById = new Map(cachedProviders.map((entry) => [entry.id, entry]));

    const sourceList: Array<{ id: string; label: string; card: ActiveCard | null }> =
      liveList.length > 0
        ? liveList
        : isNoMachines()
          ? []
          : sortSidebarProviders(
              cachedProviders
                .filter((p) => !isRetiredAgent(p.id))
                .map((p) => ({
                  id: p.id,
                  label: p.label || providerDisplayLabel(p.id),
                  card: null as ActiveCard | null,
                })),
            );

    const accountsReady = liveAccountsReady();
    return sourceList.flatMap((entry) => {
      const cachedEntry = cachedById.get(entry.id) ?? null;
      const connected = accountsReady ? Boolean(entry.card) : Boolean(entry.card || cachedEntry?.connected);
      if (!connected) return [];
      const liveRead = entry.card ? cardRead(entry.card) : null;
      const liveWin = liveRead ? limitingWindow(liveRead.read.windows) : null;
      const liveRemaining = liveWin ? left(liveWin) : null;
      const failed = Boolean(entry.card && cardFailed(entry.card));
      const remaining = liveRemaining ?? (failed ? null : resolveCachedRemaining(cachedEntry));
      return [{
        id: entry.id,
        label: entry.label,
        card: entry.card,
        remaining,
        resetsAt: (liveWin ? liveWin.resets_at : cachedEntry?.resetsAt) ?? null,
        windows: liveRead?.read.windows ?? [],
        failed,
        stale: Boolean(liveRead?.stale),
      }];
    });
  });

  // Persist latest Danil Credits amount into organization/context-scoped cache (never per-workspace).
  createEffect(() => {
    const live = credits.amount();
    if (typeof live !== "number" || !Number.isFinite(live)) return;
    const cScope = capabilities().danilCredits?.scope?.() ?? null;
    const wCtx = displayWorkspaceContext() ?? null;
    if (cScope && wCtx && cScope !== wCtx) return;
    const scope = cScope ?? wCtx;
    if (!scope) return;
    writeBootCredits(scope, live);
  });

  // Persist settled provider connection & latest quota readings without wiping on transient failures.
  createEffect(() => {
    const ws = props.activeWorkspace;
    if (!ws || !liveAccountsReady() || isNoMachines()) return;
    const liveList = liveProvidersList();
    if (liveList.length === 0) return;

    const prevSnap = untrack(() => readBootUsageSnapshot(ws));
    const prevById = new Map((prevSnap?.providers ?? []).map((p) => [p.id, p]));
    const providers: BootProviderUsage[] = liveList.map((entry) => {
      if (!entry.card) {
        return {
          id: entry.id,
          label: entry.label,
          connected: false,
          remaining: null,
          resetsAt: null,
        };
      }
      const liveRead = cardRead(entry.card);
      if (liveRead) {
        const w = limitingWindow(liveRead.read.windows);
        return {
          id: entry.id,
          label: entry.label,
          connected: true,
          remaining: w ? left(w) : null,
          resetsAt: w?.resets_at ?? null,
        };
      }
      const prevEntry = prevById.get(entry.id);
      return {
        id: entry.id,
        label: entry.label,
        connected: true,
        remaining: prevEntry?.connected ? (prevEntry.remaining ?? null) : null,
        resetsAt: prevEntry?.connected ? (prevEntry.resetsAt ?? null) : null,
      };
    });
    writeBootUsageSnapshot(ws, { providers });
  });

  const hasAny = () => showCredits() || orderedProviders().length > 0;
  const focusedAgent = () => selectedAgent() ?? props.agent;

  let pressed: HTMLElement | null = null;
  let keepFocus = false;
  const openFor = (agentId: string, e: MouseEvent) => {
    pressed = e.currentTarget as HTMLElement;
    keepFocus = false;
    if (open() && selectedAgent() === agentId) {
      // Con el mouse no se devuelve el foco: pintaría el anillo del teclado.
      keepFocus = e.detail > 0;
      setOpen(false);
      return;
    }
    setSelectedAgent(agentId);
    setOpen(true);
  };

  return (
    <Show when={hasAny()}>
      <div
        data-sidebar-usage-bar=""
        class="shrink-0 border-t border-border px-2 pt-2 pb-1.5"
      >
        <Popover open={open()} onOpenChange={setOpen} placement="top-start">
          <PopoverTrigger
            as={(trigger: object) => (
              <div
                {...trigger}
                role="group"
                // Kobalte hace enfocable cualquier disparador que no sea botón; aquí solo se enfocan sus botones.
                tabIndex={-1}
                aria-label={t("usage.bar.aria")}
                class="flex min-h-8 min-w-0 items-center gap-0.5"
                onClick={(e: MouseEvent) => {
                  // Only buttons inside toggle; ignore clicks on empty gap.
                  if (e.target === e.currentTarget) e.stopPropagation();
                }}
              >
                <Show when={showCredits()}>
                  <Pressable
                    data-provider-usage="danil"
                    aria-label={creditsTitle()}
                    title={creditsTitle()}
                    aria-pressed={open() && selectedAgent() === "danil"}
                    class={cn(
                      "relative inline-flex h-7 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border/70 bg-surface/50 px-2 text-neutral-950 transition-colors hover:border-border-strong hover:bg-neutral-200/70 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary",
                      open() && selectedAgent() === "danil" && "border-border-strong bg-neutral-200/80",
                    )}
                    onClick={(e) => {
                      e.stopPropagation();
                      openFor("danil", e);
                    }}
                  >
                    <MarcaAgente id="danil" size={17} />
                    <Show when={displayCreditsInteger()}>
                      {(saldo) => (
                        <span
                          class="inline-flex items-center whitespace-nowrap pt-px text-caption font-bold leading-none tracking-tight tabular-nums text-neutral-950/90"
                          data-danil-credits-balance=""
                        >
                          {saldo()}
                        </span>
                      )}
                    </Show>
                  </Pressable>
                </Show>

                <Show when={showCredits() && orderedProviders().length > 0}>
                  <span aria-hidden="true" class="mx-0.5 h-4 w-px shrink-0 bg-border" />
                </Show>

                <Show when={orderedProviders().length > 0}>
                  <ProviderQuotaStrip items={orderedProviders()}>
                    {(item, mode) => {
                      const title = () => {
                        if (item.remaining === null) return item.label;
                        const lines = item.windows.map((w) => `${w.label}: ${left(w)}% · ${cuandoVuelve(w.resets_at, w.used_pct)}`);
                        return [t("usage.tool.title", { agent: item.label, left: item.remaining }), ...lines].join("\n");
                      };
                      return (
                        <Pressable
                          data-provider-usage={item.id}
                          aria-label={title()}
                          title={title()}
                          aria-pressed={open() && selectedAgent() === item.id}
                          class={cn(
                            providerQuotaBox(mode(), item.remaining),
                            "transition-colors hover:bg-neutral-200/70 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                            open() && selectedAgent() === item.id && "bg-neutral-200/80",
                          )}
                          onClick={(e) => {
                            e.stopPropagation();
                            openFor(item.id, e);
                          }}
                        >
                          <ProviderQuota
                            id={item.id}
                            mode={mode()}
                            remaining={item.remaining}
                            resetsAt={item.resetsAt}
                            stale={item.stale}
                          />
                          <Show when={item.remaining === null && item.failed}>
                            <span
                              class="pointer-events-none absolute top-[1px] right-[1px] grid size-[11px] place-items-center rounded-full bg-surface/90 text-warning-strong"
                              aria-hidden="true"
                            >
                              <AlertTriangle size={9} />
                            </span>
                          </Show>
                        </Pressable>
                      );
                    }}
                  </ProviderQuotaStrip>
                </Show>
              </div>
            )}
          />
          <PopoverContent
            class="flex max-h-[min(460px,70vh)] w-[320px] flex-col overflow-hidden p-0"
            onCloseAutoFocus={(e: Event) => {
              // El foco vuelve al botón que abrió el panel, no a la barra entera.
              if (!pressed?.isConnected) return;
              e.preventDefault();
              if (!keepFocus) pressed.focus({ preventScroll: true });
            }}
            onInteractOutside={() => (keepFocus = true)}
          >
            <UsagePanel
              usage={props.usage}
              agent={focusedAgent()}
              onManage={() => {
                setOpen(false);
                props.onManage();
              }}
              onClose={() => setOpen(false)}
            />
          </PopoverContent>
        </Popover>
      </div>
    </Show>
  );
}
