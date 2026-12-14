import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import AlertTriangle from "lucide-solid/icons/triangle-alert";
import ChevronDown from "lucide-solid/icons/chevron-down";
import ChevronUp from "lucide-solid/icons/chevron-up";
import Lock from "lucide-solid/icons/lock";
import Square from "lucide-solid/icons/square";
import X from "lucide-solid/icons/x";
import { hasNativeComputerUse } from "../../../host/src/computerUse";
import { getComputerUseStore, type ComputerUseStore } from "../../../session/src/computer-use";
import { Badge } from "../../../ui/src/Badge";
import { Button } from "../../../ui/src/Button";
import { t } from "../../../ui/src/lib/i18n";
import { Pressable } from "../../../ui/src/Pressable";
import { StatusNote } from "../../../ui/src/StatusNote";
import { CuaMark } from "../../../ui/src/toolMarks";

function formatClock(epochSecs: number): string {
  const ms = epochSecs > 1_000_000_000_000 ? epochSecs : epochSecs * 1000;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "--:--:--";
  return date.toTimeString().slice(0, 8);
}

export default function CuaLiveBanner(props: { store?: ComputerUseStore }) {
  const store = () => props.store ?? getComputerUseStore();
  const [auditOpen, setAuditOpen] = createSignal(false);
  const [dismissedSeq, setDismissedSeq] = createSignal<number>(0);

  const sessions = () => store().activeSessions();
  const isActive = () => sessions().length > 0;
  const primarySession = createMemo(
    () => sessions().find((s) => s.scope === "act") ?? sessions()[0] ?? null,
  );
  const auditEntries = createMemo(() => [...store().recentAudit()].reverse());
  const latestSeq = createMemo(() => auditEntries()[0]?.seq ?? 0);
  const lastAudit = () => store().runtime()?.last_audit_entry ?? auditEntries()[0] ?? null;
  const killSwitch = () => store().killSwitch();
  const killSwitchConflict = () => Boolean(killSwitch()?.conflict && store().enabledOnMachine());
  const actorLock = () => store().actorLock();
  const storeError = () => store().error();

  createEffect(() => {
    if (isActive() || latestSeq() < dismissedSeq()) {
      setDismissedSeq(0);
    }
  });

  const visible = createMemo(() => {
    if (!hasNativeComputerUse()) return false;
    if (isActive()) return true;
    if (storeError()) return true;
    if (killSwitchConflict()) return true;
    if (latestSeq() > 0 && latestSeq() > dismissedSeq()) return true;
    return false;
  });

  return (
    <Show when={visible()}>
      <section
        data-cua-live-banner=""
        aria-live="polite"
        class="shrink-0 border-b border-border bg-surface-raised px-3.5 py-2 text-xs text-neutral-950"
      >
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1.5 font-medium">
              <CuaMark size={14} />
              <span>{t("shell.cua.banner_title")}</span>
            </span>

            <Show when={primarySession()}>
              {(session) => (
                <Badge tone={session().scope === "act" ? "warning" : "info"}>
                  {session().scope === "act"
                    ? t("shell.cua.mode_act")
                    : t("shell.cua.mode_observe")}
                </Badge>
              )}
            </Show>

            <Show when={lastAudit()?.target_app || primarySession()?.last_tool}>
              <span class="truncate font-mono text-caption text-neutral-500">
                {[lastAudit()?.target_app, primarySession()?.last_tool ?? lastAudit()?.tool]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </Show>

            <Show when={actorLock()}>
              <Badge forma="dato" tone="neutral">
                <Lock size={11} aria-hidden="true" />
                {t("shell.cua.actor_lock_active")}
              </Badge>
            </Show>

            <Show when={killSwitchConflict()}>
              <Badge tone="warning">
                <AlertTriangle size={11} aria-hidden="true" />
                {t("shell.cua.shortcut_conflict", {
                  shortcut: killSwitch()?.shortcut || "Cmd+Shift+Esc",
                })}
              </Badge>
            </Show>
          </div>

          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={auditEntries().length > 0}>
              <Pressable
                class="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-neutral-700 outline-none hover:bg-surface-muted"
                aria-expanded={auditOpen()}
                onClick={() => setAuditOpen((open) => !open)}
              >
                <span>{t("shell.cua.audit_toggle", { count: auditEntries().length })}</span>
                <Show when={auditOpen()} fallback={<ChevronDown size={12} aria-hidden="true" />}>
                  <ChevronUp size={12} aria-hidden="true" />
                </Show>
              </Pressable>
            </Show>

            <Show when={isActive()}>
              <Button
                variant="danger"
                size="compact"
                disabled={store().busy().stop}
                title={killSwitch()?.shortcut || "Cmd+Shift+Esc"}
                onClick={() => void store().stopAll(true)}
              >
                <Square size={11} aria-hidden="true" />
                {t("shell.cua.stop")}
              </Button>
            </Show>

            <Show when={!isActive() && !killSwitchConflict() && !storeError()}>
              <Pressable
                class="inline-flex size-7 items-center justify-center rounded-md text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950"
                aria-label={t("shell.cua.dismiss")}
                onClick={() => {
                  setAuditOpen(false);
                  setDismissedSeq(latestSeq());
                }}
              >
                <X size={13} aria-hidden="true" />
              </Pressable>
            </Show>
          </div>
        </div>

        <Show when={storeError()}>
          {(err) => (
            <div class="mt-2" data-cua-banner-error="">
              <StatusNote
                status={{
                  code: store().errorCode() ?? "cua_error",
                  clase: "error",
                  what: err(),
                  detail: err(),
                  reportable: false,
                }}
                text={err()}
                extra={
                  <Button variant="ghost" size="compact" onClick={() => store().clearError()}>
                    {t("shell.cua.dismiss")}
                  </Button>
                }
              />
            </div>
          )}
        </Show>

        <Show when={auditOpen() && auditEntries().length > 0}>
          <div
            data-cua-audit-panel=""
            class="mt-2 max-h-44 overflow-auto rounded-md border border-border bg-surface p-2"
          >
            <div class="grid gap-1">
              <For each={auditEntries()}>
                {(entry) => (
                  <div class="grid grid-cols-[66px_minmax(0,1fr)_auto] items-center gap-2 border-b border-border/60 py-1 last:border-b-0">
                    <span class="font-mono text-caption text-neutral-500">
                      {formatClock(entry.timestamp)}
                    </span>
                    <div class="flex min-w-0 items-center gap-1.5">
                      <span class="truncate font-mono text-caption text-neutral-950">
                        {entry.tool}
                      </span>
                      <Show when={entry.target_app}>
                        {(app) => (
                          <span class="truncate text-caption text-neutral-500">· {app()}</span>
                        )}
                      </Show>
                      <Show when={entry.error_code}>
                        {(code) => (
                          <span class="truncate font-mono text-caption text-error-strong">
                            {code()}
                          </span>
                        )}
                      </Show>
                    </div>
                    <div class="flex shrink-0 items-center gap-1.5">
                      <Badge
                        forma="dato"
                        tone={
                          entry.outcome === "allowed"
                            ? "success"
                            : entry.outcome === "blocked"
                              ? "warning"
                              : "danger"
                        }
                      >
                        {entry.outcome}
                      </Badge>
                      <span class="font-mono text-caption text-neutral-500">
                        {entry.duration_ms}ms
                      </span>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </section>
    </Show>
  );
}
