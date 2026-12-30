import { createSignal, For, Show } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { t } from "../../../ui/src/lib/i18n";
import { cn } from "../../../ui/src/lib/utils";
import { TITULO_DE_GRUPO } from "../../../ui/src/ContextMenu";
import { KeyedList } from "../../../ui/src/KeyedList";
import { RAIL_MENU_ITEM } from "./rail-menu";
import { organizationDisplayLabel } from "./organization-label";
import { matchesName } from "./hidden-workspaces";
import { emptyReasonKey } from "./session-empty";
import { freeSessionRow, sessionDestination } from "./session-rail-view";
import { planOnboardingVia, workspaceCreationNotYet } from "../../../platform-client/src/plan-onboarding.ts";
import { Input } from "../../../ui/src/Input";
import type { sessionRail } from "./session-groups";
import WorkspaceSearch, { SEARCH_FROM } from "./WorkspaceSearch";
import { WorkspaceSourceStatus } from "./WorkspaceSourceStatus";
import { Pressable } from "../../../ui/src/Pressable";

type Rail = ReturnType<typeof sessionRail>;
const NOTE = "m-0 px-2 py-1.5 text-caption text-neutral-500";
export function SessionAddStep(props: { sessions: Rail; context?: string | null; query: string; onQuery: (s: string) => void; onClose: () => void; onOpen: (id: string, context?: string) => void; onConnect: () => void }) {
  const [error, setError] = createSignal<string | null>(null);
  const [refused, setRefused] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  async function add(context: string, workspace: string, materialize = false) {
    if (busy()) return;
    setBusy(true);
    setError(null);
    setRefused(false);
    try {
      if (materialize) await props.sessions.materializeFree(context);
      else await props.sessions.addAdmitted(context, workspace);
      props.onClose();
      props.onOpen(workspace, context);
    } catch (failure) {
      // Un rechazo de la cuenta se dice como rechazo: el agregado no queda guardado en silencio.
      if ((failure as { detail?: unknown } | null)?.detail === "workspace_add_refused") setRefused(true);
      else setError("shell.workspaces.add_failed");
    } finally {
      setBusy(false);
    }
  }
  // Regla 11 y P1 de Alejandro (2026-11-30): solo organizaciones con algo que hacer; las demás no aparecen.
  const groups = () => (props.sessions.groups() ?? []).filter((g) => (!props.context || g.context_id === props.context) && (g.empty_reason === "session_expired" || sessionDestination(g) !== "hidden"));
  const [naming, setNaming] = createSignal<string>();
  const [firstName, setFirstName] = createSignal("");
  const [notice, setNotice] = createSignal<string | null>(null);
  // Una llave ASCII por intento (nunca el nombre); reintentar el mismo nombre la reusa.
  let attemptKey = crypto.randomUUID();
  const editName = (value: string) => { setFirstName(value); attemptKey = crypto.randomUUID(); };
  async function createFirst(context: string) {
    const name = firstName().normalize("NFC").trim();
    if (busy() || !name) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const send = (method: string, path: string, body?: unknown, key?: string) => props.sessions.sessions.send(context, method, path, body, key);
      await planOnboardingVia(send as Parameters<typeof planOnboardingVia>[0]).createWorkspace(name, attemptKey);
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("danil:workspace-created", { detail: { context } }));
      attemptKey = crypto.randomUUID();
      setNaming(undefined);
      setNotice("shell.workspaces.create_first_preparing");
      void props.sessions.refreshContext(context);
    } catch (failure) {
      if (workspaceCreationNotYet(failure)) setNotice("shell.workspaces.create_first_soon");
      else setError("shell.workspaces.create_first_failed");
    } finally {
      setBusy(false);
    }
  }
  const size = () => groups().reduce((n, g) => n + (g.available?.length ?? 0), 0);
  return <div data-danil-workspaces="">
    <Show when={error()}>{(key) => <p role="alert" class="m-0 px-2 py-1.5 text-caption text-error-strong">{t(key())}</p>}</Show>
    <Show when={refused()}><p role="alert" class="m-0 px-2 py-1.5 text-caption text-error-strong" data-add-refused="">{t("shell.workspaces.add_refused")}</p></Show>
    <Show when={notice()}>{(key) => <p role="status" class={NOTE} data-session-notice="">{t(key())}</p>}</Show>
    <Show when={size() >= SEARCH_FROM}><WorkspaceSearch value={props.query} onInput={props.onQuery} /></Show>
    <div class="max-h-64 overflow-y-auto p-0.5">
      <KeyedList each={groups()} by={(g) => g.context_id}>{(g) => <div data-session-context={g().context_id}>
        <p class={cn("m-0", TITULO_DE_GRUPO)}>{[organizationDisplayLabel({ name: g().org_name ?? g().org, plan: g().plan, personal: g().personal, type: g().org_type }) || (g().org_name ?? g().org), g().email].filter(Boolean).join(" · ")}</p>
        <Show when={g().empty_reason === "session_expired"}><p role="status" class={NOTE}>{t(emptyReasonKey("session_expired"))}</p></Show>
        <Show when={g().expired}><Pressable role="menuitem" class={RAIL_MENU_ITEM} disabled={busy()} data-session-reconnect={g().context_id} onClick={props.onConnect}>{t("shell.workspaces.reconnect")}</Pressable></Show>
        <Show when={sessionDestination(g()) === "create_first"}>
          <Show when={naming() === g().context_id} fallback={
            <Pressable role="menuitem" class={cn(RAIL_MENU_ITEM, "flex min-w-0 items-center gap-2")} disabled={busy()} data-session-create-first={g().context_id}
              onClick={() => { setNaming(g().context_id); setNotice(null); editName(t("onboarding.manual.default_name")); }}>
              <span class="min-w-0 flex-1 truncate">{t("shell.workspaces.create_first")}</span>
            </Pressable>
          }>
            <form class="flex items-center gap-1.5 px-2 py-1" onSubmit={(event) => { event.preventDefault(); void createFirst(g().context_id); }}>
              <Input value={firstName()} maxLength={80} aria-label={t("shell.workspaces.create_first_name")} disabled={busy()} onInput={(event) => editName(event.currentTarget.value)} />
              <Pressable type="submit" role="menuitem" class={cn(RAIL_MENU_ITEM, "shrink-0")} disabled={busy() || !firstName().trim()}>{t("shell.workspaces.create_first_submit")}</Pressable>
            </form>
          </Show>
        </Show>
        <Show when={sessionDestination(g()) === "unavailable"}>
          <WorkspaceSourceStatus available={g().available} onRetry={() => props.sessions.refreshContext(g().context_id)} />
        </Show>
        <For each={(g().available ?? []).filter((w) => !g().empty_reason && !g().added?.has(w.id) && matchesName(w.name, props.query))}>{(w) => <Pressable role="menuitem" class={cn(RAIL_MENU_ITEM, "flex min-w-0 items-center gap-2")} aria-label={t("shell.workspaces.add_named", { name: w.name })} data-add-danil={w.id} disabled={busy()} onClick={() => void add(g().context_id, w.id, freeSessionRow(g())?.id === w.id)}><span class="min-w-0 flex-1 truncate">{w.name}</span><span class="shrink-0 text-caption text-neutral-500">{t("shell.workspaces.add_row")}</span></Pressable>}</For>
      </div>}</KeyedList>
    </div>
    <Pressable
      role="menuitem"
      class={RAIL_MENU_ITEM}
      disabled={busy()}
      data-connect-other-user={capabilities().nativeWindow && (props.sessions.groups()?.length ?? 0) > 0 ? "" : undefined}
      onClick={props.onConnect}
    >
      {capabilities().nativeWindow && (props.sessions.groups()?.length ?? 0) > 0 ? t("shell.workspaces.connect_other_user") : t("shell.workspaces.connect_account")}
    </Pressable>
    <Show when={capabilities().nativeWindow && (props.sessions.groups()?.length ?? 0) > 0}>
      <p class={NOTE} data-other-user-boundary="">{t("shell.workspaces.other_user_boundary")}</p>
    </Show>
  </div>;
}
