import { For, Show } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { Button } from "../../../ui/src/Button";
import { MarcaAgente } from "../../../ui/src/icons";
import { QuotaRing } from "../../../ui/src/QuotaRing";
import { formatCreditsInteger } from "../../../ui/src/lib/tasks/danil-services.ts";
import {
  readBootAgentsCount,
  readBootProjectsCount,
  readBootRailCollapsed,
  readBootUsageSnapshot,
  readBootWorkspaceGroups,
  resolveCachedRemaining,
} from "../rail-boot-hints";

function StaticIcon(props: { size: number; d: string | readonly string[]; rects?: readonly { width: string; height: string; x: string; y: string; rx?: string; ry?: string }[]; circles?: readonly { cx: string; cy: string; r: string }[]; lines?: readonly { x1: string; x2: string; y1: string; y2: string }[]; polylines?: readonly string[] }) {
  const paths = () => (Array.isArray(props.d) ? props.d : [props.d]);
  return (
    <svg
      width={props.size}
      height={props.size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="shrink-0"
      aria-hidden="true"
    >
      {props.rects?.map((r) => (
        <rect width={r.width} height={r.height} x={r.x} y={r.y} rx={r.rx} ry={r.ry} />
      ))}
      {paths().map((d) => (d ? <path d={d} /> : null))}
      {props.polylines?.map((points) => (
        <polyline points={points} />
      ))}
      {props.circles?.map((c) => (
        <circle cx={c.cx} cy={c.cy} r={c.r} />
      ))}
      {props.lines?.map((l) => (
        <line x1={l.x1} x2={l.x2} y1={l.y1} y2={l.y2} />
      ))}
    </svg>
  );
}

function readSavedSidebarState(): { width: number; collapsed: boolean } {
  let width = 260;
  let collapsed = false;
  try {
    if (typeof localStorage !== "undefined") {
      const storedWidth = JSON.parse(localStorage.getItem("harness.layout.sidebar.width") ?? "null");
      if (typeof storedWidth === "number" && Number.isFinite(storedWidth)) {
        width = Math.min(420, Math.max(220, Math.round(storedWidth)));
      }
      collapsed = JSON.parse(localStorage.getItem("harness.layout.sidebar.collapsed") ?? "false") === true;
    }
  } catch {
    // Ignore storage read issues during boot.
  }
  return { width, collapsed };
}

/** Static shell placeholder rendered while web auth/session status resolves (replaces the old splash). */
export function SessionLoading(props: { onSignOut?: () => void; minimal?: boolean }) {
  document.title = "Danil";
  if (props.minimal) {
    return (
      <main class="h-full bg-bg" data-web-loading="">
        <span class="sr-only" role="status">{t("web.auth.waiting")}</span>
      </main>
    );
  }

  const saved = readSavedSidebarState();
  const savedWorkspaceGroups = readBootWorkspaceGroups();
  const savedCollapsed = readBootRailCollapsed();
  const savedAgentsCount = readBootAgentsCount();
  const savedProjectsCount = readBootProjectsCount();
  const savedUsage = readBootUsageSnapshot();

  return (
    <main
      class="relative isolate flex h-full w-full flex-col overflow-hidden bg-surface font-sans text-neutral-950 antialiased"
      data-web-loading=""
      aria-busy="true"
    >
      <span class="sr-only" role="status">{t("web.auth.waiting")}</span>
      <div class="tab-veil window-frame relative flex min-h-0 flex-1 overflow-hidden py-2 pr-2">
        {/* Left 48px static icon rail matching WorkspaceColumn */}
        <div class="flex h-full w-12 shrink-0 flex-col items-center">
        <div class="flex h-[38px] shrink-0 items-center justify-center text-neutral-500">
          <Show
            when={saved.collapsed}
            fallback={
              <StaticIcon
                size={16}
                rects={[{ width: "18", height: "18", x: "3", y: "3", rx: "2" }]}
                d={["M9 3v18", "m16 15-3-3 3-3"]}
              />
            }
          >
            <StaticIcon
              size={16}
              rects={[{ width: "18", height: "18", x: "3", y: "3", rx: "2" }]}
              d={["M9 3v18", "m14 9 3 3-3 3"]}
            />
          </Show>
        </div>
        <div class="flex min-h-0 w-full flex-1 flex-col items-center gap-2 pt-1 pb-2">
          <Show when={savedWorkspaceGroups.length > 0}>
            <div class="flex w-full flex-col" aria-hidden="true">
              <For each={savedWorkspaceGroups}>
                {(count, groupIdx) => (
                  <div class="flex w-full flex-col items-center gap-2" classList={{ "mt-3": groupIdx() > 0 }}>
                    <For each={Array.from({ length: count })}>
                      {() => (
                        <div class="grid h-[calc(2rem+8px)] min-h-10 w-full shrink-0 place-items-center">
                          <span class="size-8 rounded-md bg-neutral-200/70 motion-safe:animate-skeleton" />
                        </div>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </Show>
          <div class="mt-1 grid size-8 shrink-0 place-items-center rounded-md border border-dashed border-neutral-500 text-neutral-500">
            <StaticIcon size={16} d={["M5 12h14", "M12 5v14"]} />
          </div>
        </div>
        <div class="flex shrink-0 flex-col items-center gap-1 pt-1 pb-2 text-neutral-500">
          <span class="grid size-8 place-items-center">
            <StaticIcon
              size={17}
              d={[
                "M12 22v-5",
                "M15 8V2",
                "M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z",
                "M9 8V2",
              ]}
            />
          </span>
          <span class="grid size-8 place-items-center">
            <StaticIcon
              size={16}
              d=""
              rects={[
                { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2" },
                { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2" },
              ]}
              lines={[
                { x1: "6", x2: "6.01", y1: "6", y2: "6" },
                { x1: "6", x2: "6.01", y1: "18", y2: "18" },
              ]}
            />
          </span>
          <span aria-hidden="true" class="my-1 h-px w-6 shrink-0 bg-border-strong" />
          <span class="grid size-8 place-items-center">
            <StaticIcon
              size={17}
              d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"
              circles={[{ cx: "12", cy: "12", r: "3" }]}
            />
          </span>
          <span class="grid size-8 place-items-center">
            <StaticIcon
              size={17}
              d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"
              circles={[{ cx: "12", cy: "7", r: "4" }]}
            />
          </span>
        </div>
      </div>

      {/* Rounded main container: static sidebar + composer surface */}
      <div class="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-[10px] bg-surface">
        <Show when={!saved.collapsed}>
          <div
            class="sidebar-tone glass-panel hidden min-h-0 shrink-[1000] flex-col overflow-hidden sm:flex"
            style={{ width: `${saved.width}px`, "min-width": "220px" }}
          >
            <div class="flex h-[38px] shrink-0 items-center gap-0.5 pl-[18px] pr-3 text-neutral-500">
              <span class="min-w-0 flex-1" />
              <span class="grid size-7 shrink-0 place-items-center">
                <StaticIcon
                  size={15}
                  d={["M10 5H3", "M12 19H3", "M14 3v4", "M16 17v4", "M21 12h-9", "M21 19h-5", "M21 5h-7", "M8 10v4", "M8 12H3"]}
                />
              </span>
              <span class="grid size-7 shrink-0 place-items-center">
                <StaticIcon size={15} d="m21 21-4.34-4.34" circles={[{ cx: "11", cy: "11", r: "8" }]} />
              </span>
            </div>

            <div class="flex min-h-0 flex-1 flex-col gap-1 pt-1">
              <div class="shrink-0 px-2">
                <div class="grid h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)] items-center gap-2.5 rounded-md border border-transparent bg-surface-muted px-2.5 text-sm font-medium text-neutral-700">
                  <StaticIcon
                    size={16}
                    d={[
                      "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",
                      "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z",
                    ]}
                  />
                  <span class="truncate">{t("shell.sidebar.new_task")}</span>
                </div>
              </div>
              <div class="shrink-0 px-2">
                <div class="grid h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)] items-center gap-2.5 rounded-md border border-transparent px-2.5 text-sm font-medium text-neutral-700">
                  <StaticIcon
                    size={16}
                    polylines={["22 12 16 12 14 15 10 15 8 12 2 12"]}
                    d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"
                  />
                  <span class="truncate">{t("shell.sidebar.inbox")}</span>
                </div>
              </div>
              <div class="shrink-0 px-2">
                <div class="grid h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)] items-center gap-2.5 rounded-md border border-transparent px-2.5 text-sm font-medium text-neutral-700">
                  <StaticIcon
                    size={16}
                    d={[
                      "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z",
                      "M12 22V12",
                      "m7.5 4.27 9 5.15",
                    ]}
                    polylines={["3.29 7 12 12 20.71 7"]}
                  />
                  <span class="truncate">{t("shell.sidebar.inventory")}</span>
                </div>
              </div>
              <div class="shrink-0 px-2">
                <div class="grid h-9 min-h-9 grid-cols-[16px_minmax(0,1fr)] items-center gap-2.5 rounded-md border border-transparent px-2.5 text-sm font-medium text-neutral-700">
                  <StaticIcon
                    size={16}
                    d={[
                      "M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
                      "M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14",
                      "M8 6v8",
                    ]}
                  />
                  <span class="truncate">{t("shell.sidebar.campaigns")}</span>
                </div>
              </div>

              <div class="mt-0.5 flex shrink-0 flex-col">
                <div class="flex h-8 items-center justify-between pl-3.5 pr-3 text-ui font-medium text-neutral-500">
                  <span class="flex min-w-0 items-center gap-1 px-1">
                    <span class="truncate">{t("shell.agent_dock.team")}</span>
                    <StaticIcon size={14} d="m9 18 6-6-6-6" />
                  </span>
                  <span class="flex shrink-0 items-center gap-1">
                    <Show when={savedAgentsCount > 0}>
                      <span class="flex shrink-0 items-center" aria-hidden="true">
                        <For each={Array.from({ length: savedAgentsCount })}>
                          {() => (
                            <span class="-ml-1.5 size-6 shrink-0 rounded-full border border-surface bg-neutral-200/70 first:ml-0 motion-safe:animate-skeleton" />
                          )}
                        </For>
                      </span>
                    </Show>
                    <span class="grid size-6 shrink-0 place-items-center">
                      <StaticIcon size={16} d={["M5 12h14", "M12 5v14"]} />
                    </span>
                  </span>
                </div>
              </div>

              <div class="mt-0.5 flex shrink-0 flex-col">
                <div class="flex h-8 items-center justify-between pl-3.5 pr-3 text-ui font-medium text-neutral-500">
                  <span class="flex min-w-0 items-center gap-1 px-1">
                    <span class="truncate">{t("shell.sidebar.projects")}</span>
                    <StaticIcon size={14} d={savedCollapsed.projects ? "m9 18 6-6-6-6" : "m6 9 6 6 6-6"} />
                  </span>
                  <span class="grid size-6 shrink-0 place-items-center">
                    <StaticIcon size={16} d={["M5 12h14", "M12 5v14"]} />
                  </span>
                </div>
                <Show when={!savedCollapsed.projects && savedProjectsCount > 0}>
                  <div class="mt-1 flex min-w-0 flex-col gap-0.5 px-2 pb-1" aria-hidden="true">
                    <For each={Array.from({ length: savedProjectsCount })}>
                      {() => <div class="h-[2.125rem]" />}
                    </For>
                  </div>
                </Show>
              </div>

              <div class="mt-0.5 flex shrink-0 flex-col">
                <div class="flex h-8 items-center justify-between pl-3.5 pr-3 text-ui font-medium text-neutral-500">
                  <span class="flex min-w-0 items-center gap-1 px-1">
                    <span class="truncate">{t("shell.sidebar.tasks")}</span>
                    <StaticIcon size={14} d={savedCollapsed.tasks ? "m9 18 6-6-6-6" : "m6 9 6 6 6-6"} />
                  </span>
                  <span class="flex shrink-0 items-center gap-0.5">
                    <span class="grid size-6 place-items-center">
                      <StaticIcon size={14} d={["M2 5h20", "M6 12h12", "M9 19h6"]} />
                    </span>
                    <span class="grid size-6 place-items-center">
                      <StaticIcon size={16} d={["M5 12h14", "M12 5v14"]} />
                    </span>
                  </span>
                </div>
              </div>
            </div>
            <Show when={savedUsage && (savedUsage.credits !== null || savedUsage.providers.length > 0)}>
              <div class="shrink-0 border-t border-border px-2 pt-2 pb-1.5" aria-hidden="true">
                <div class="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <span class="relative inline-flex h-7 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border/70 bg-surface/50 px-2 text-neutral-950">
                    <MarcaAgente id="danil" size={17} />
                    <Show when={savedUsage!.credits !== null}>
                      <span class="inline-flex items-center whitespace-nowrap pt-px text-caption font-bold leading-none tracking-tight tabular-nums text-neutral-950/90">
                        {formatCreditsInteger(savedUsage!.credits!)}
                      </span>
                    </Show>
                  </span>
                  <Show when={savedUsage!.providers.length > 0}>
                    <span class="mx-0.5 h-4 w-px shrink-0 bg-border" />
                  </Show>
                  <For each={savedUsage!.providers}>
                    {(provider) => {
                      const remaining = resolveCachedRemaining(provider);
                      return (
                        <span
                          class={
                            provider.connected
                              ? "relative grid size-8 shrink-0 place-items-center rounded-md text-neutral-950"
                              : "relative grid size-8 shrink-0 place-items-center rounded-md text-neutral-500 opacity-55 grayscale"
                          }
                        >
                          <MarcaAgente id={provider.id} size={18} />
                          <Show when={provider.connected && remaining !== null}>
                            <QuotaRing remaining={remaining!} />
                          </Show>
                        </span>
                      );
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </Show>

        <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
          <div class="flex h-[38px] shrink-0 items-center justify-end gap-1 px-3 text-neutral-500">
            <span class="grid size-7 place-items-center">
              <StaticIcon size={15} d="m21 21-4.34-4.34" circles={[{ cx: "11", cy: "11", r: "8" }]} />
            </span>
            <span class="grid size-7 place-items-center">
              <StaticIcon
                size={15}
                d="M15 6a9 9 0 0 0-9 9V3"
                circles={[
                  { cx: "18", cy: "6", r: "3" },
                  { cx: "6", cy: "18", r: "3" },
                ]}
              />
            </span>
            <span class="grid size-7 place-items-center">
              <StaticIcon
                size={15}
                d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"
              />
            </span>
          </div>

          <div class="flex flex-1 flex-col items-center justify-center px-6">
            <div class="w-full max-w-[860px] rounded-xl border border-border bg-surface-raised/80 px-4 py-3">
              <div class="h-10" />
              <div class="flex items-center justify-between pt-2">
                <span class="grid size-8 place-items-center text-neutral-500">
                  <StaticIcon
                    size={16}
                    d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"
                  />
                </span>
                <span class="size-8 rounded-full bg-surface-muted" aria-hidden="true" />
              </div>
            </div>
            <Show when={props.onSignOut}>
              {(signOut) => (
                <Button class="mt-6" variant="ghost" data-web-sign-out="" onClick={() => signOut()()}>
                  {t("web.platform.sign_out")}
                </Button>
              )}
            </Show>
          </div>
        </div>
      </div>
      </div>
    </main>
  );
}
