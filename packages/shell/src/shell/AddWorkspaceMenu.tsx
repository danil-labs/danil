import { Pressable } from "../../../ui/src/Pressable";
import { watchWorkspaceAddLinks } from "../../../host/src/native-workspace-add-link";
import { registerOrganizationSelector } from "../../../host/src/channels-upgrade";
import Eye from "lucide-solid/icons/eye";
import FolderPlus from "lucide-solid/icons/folder-plus";
import LogIn from "lucide-solid/icons/log-in";
import Plus from "lucide-solid/icons/plus";
import Trash2 from "lucide-solid/icons/trash-2";
import { type Component, createEffect, createSignal, For, lazy, onCleanup, Show, Suspense } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { t } from "../../../ui/src/lib/i18n";
import { afterIdle } from "../../../ui/src/lib/idle";
import { cn } from "../../../ui/src/lib/utils";
import { SEPARADOR_DE_MENU, TITULO_DE_GRUPO } from "../../../ui/src/ContextMenu";
import { retryableLazy } from "../../../ui/src/LazyPart";
import { Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { accountReturn, accountReturnRevision } from "./account-return-state";
import { createAddWorkspaceMenuState } from "./add-workspace-menu-state";
import { type AttentionState, type TaskAttention, topState } from "./attention";
import { menuArrows, showKeepingFocus } from "./menu-focus";
import { openCreateWorkspace, RAIL_MENU_ICON, RAIL_MENU_ITEM } from "./rail-menu";
import type { sessionRail } from "./session-groups";
import { openRequestedSessionMenu } from "./session-menu-open";
import { freeOnlyGroups, sessionDestination } from "./session-rail-view";

import type { RailWorkspaceTarget } from "./remove-rail-workspace";

// Diálogos y pasos del menú `+`: fuera de la carga inicial.
const AccountReturnFeedback = lazy(() => import("./AccountReturnFeedback").then((m) => ({ default: m.AccountReturnFeedback })));
const SessionAddStep = retryableLazy(async () => ({ default: (await import("./SessionAddMenu")).SessionAddStep }));
const WebWorkspacePicker = retryableLazy(async () => ({ default: (await import("./WebWorkspacePicker")).WebWorkspacePicker }));

export default function AddWorkspaceMenu(props: {
  sessions: ReturnType<typeof sessionRail>;
  hidden: RailWorkspaceTarget[];
  open: string | null;
  activeContext?: string | null;
  tasksOf: (id: string) => TaskAttention[];
  badge: Component<{ state: AttentionState; class?: string }>;
  labelOf: (state: AttentionState) => string;
  onOpenChange?: (open: boolean) => void;
  onOpen: (id: string, context?: string) => void;
  onShow: (workspace: RailWorkspaceTarget) => void;
  onRemove: (workspace: RailWorkspaceTarget) => void;
}) {
  const picker = capabilities().webWorkspacePicker;
  const { open, setOpen, step, setStep, context, setContext, query, setQuery, close } = createAddWorkspaceMenuState();
  const [fromHarness, setFromHarness] = createSignal(picker?.takeHarnessWorkspace());
  if (picker?.resume() || fromHarness()) { setStep("danil"); setOpen(true); }
  createEffect(() => openRequestedSessionMenu(props.sessions, { context: setContext, step: setStep, open: setOpen }));
  createEffect(() => props.onOpenChange?.(open()));
  const openSelectorFromEvent = () => {
    setContext(null);
    setStep(picker || props.sessions.groups()?.length ? "danil" : "menu");
    setOpen(true);
  };
  onCleanup(registerOrganizationSelector(openSelectorFromEvent));
  onCleanup(() => props.onOpenChange?.(false));
  function connect() {
    close();
    void props.sessions.sessions.addAccount().catch(() => {});
  }
  function add() {
    if (picker || props.sessions.groups()?.length) setStep("danil");
    else connect();
  }
  const [returnIdle, setReturnIdle] = createSignal(false);
  void afterIdle().then(() => setReturnIdle(true));
  const showReturnFeedback = () => {
    accountReturnRevision();
    return Boolean(accountReturn.state()) || Boolean(props.sessions.adoptionReport?.()) || returnIdle();
  };
  if (capabilities().nativeWindow) {
    let mounted = true;
    const stop = watchWorkspaceAddLinks((link) => {
      if (!mounted) return;
      void props.sessions.addFromHarness(link).then((target) => {
        if (target) props.onOpen(target.id, target.context);
        else connect();
      }).catch(() => connect());
    }).catch(() => undefined);
    onCleanup(() => { mounted = false; void stop.then((unsubscribe) => unsubscribe?.()); });
  }
  async function addPicked(row: { context: string; engine_workspace_id?: string | null }) {
    if (!row.engine_workspace_id) throw new Error("workspace_not_available");
    await props.sessions.addAdmitted(row.context, row.engine_workspace_id);
    props.onOpen(row.engine_workspace_id, row.context);
  }
  const isOpenInRail = (row: { context: string; engine_workspace_id?: string | null }) => {
    const id = row.engine_workspace_id;
    if (!id) return false;
    const group = props.sessions.groups()?.find((g) => g.context_id === row.context);
    return Boolean(group?.added?.has(id) || (props.open === id && props.activeContext === row.context));
  };
  function selectOpen(row: { context: string; engine_workspace_id?: string | null }) {
    if (!row.engine_workspace_id) return;
    props.onOpen(row.engine_workspace_id, row.context);
    close();
  }
  const waiting = () => topState(props.hidden.filter((w) => w.id !== props.open).flatMap((w) => props.tasksOf(w.id)));
  const label = () => {
    const state = waiting();
    return state ? t("shell.workspaces.add_hidden_state", { state: props.labelOf(state) }) : t("shell.workspaces.add");
  };
  /** Crear un workspace (o contratar un plan) es elegir Pro o Team en `/billing?create=1`: hace falta una sesión. */
  const canCreate = () => !!props.sessions.groups()?.length;
  /**
   * Regla 11 (2026-11-30): Free (todas sus organizaciones son Free) no ve «Crear workspace» sino «Contratar un plan»
   * (mismo destino) y, sin nada que agregar, ni siquiera «Agregar workspace»: solo el mensaje de Danil Desk.
   */
  const freeOnly = () => freeOnlyGroups(props.sessions.groups());
  const freeNothing = () => freeOnly() && !(props.sessions.groups() ?? []).some((group) => ["workspaces", "admit", "create_first"].includes(sessionDestination(group)));
  const entry = cn(RAIL_MENU_ITEM, "flex items-center gap-2");
  return <>
    <Show when={showReturnFeedback()}>
      <Suspense fallback={null}>
        <AccountReturnFeedback sessions={props.sessions} onOpen={props.onOpen} />
      </Suspense>
    </Show>
    <Popover open={open()} onOpenChange={(value) => value ? setOpen(true) : close()} placement="right-start" gutter={4}>
      <PopoverTrigger type="button" data-add-workspace="" data-attention={waiting() ?? undefined}
        class="relative mt-1 grid size-8 shrink-0 place-items-center rounded-md border border-dashed border-neutral-500 text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:bg-neutral-200"
        aria-label={label()} title={label()}>
        <Plus size={16} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent role="menu" class={step() !== "menu" && picker ? "w-76 p-0" : "w-64 p-1"} onKeyDown={menuArrows}>
        <Show when={step() === "menu"} fallback={<Suspense fallback={null}>{picker
          ? <WebWorkspacePicker picker={picker} fromHarness={fromHarness()} onHarnessAttempt={() => setFromHarness(null)} close={close} add={addPicked} isOpen={isOpenInRail} onSelect={selectOpen} />
          : <SessionAddStep sessions={props.sessions} context={context()} query={query()} onQuery={setQuery} onClose={close} onOpen={props.onOpen} onConnect={connect} />}</Suspense>}>
          <Show when={!freeNothing()} fallback={<p role="status" class="m-0 px-2 py-2 text-ui text-neutral-700" data-free-desk="">{t("onboarding.free_empty.body")}</p>}>
            <Pressable role="menuitem" class={entry} data-add-danil-step="" onClick={add}>
              <LogIn size={15} aria-hidden="true" />
              <span>{t("shell.workspaces.add_danil")}<small class="block text-caption text-neutral-500">{t("shell.workspaces.add_subtitle")}</small></span>
            </Pressable>
          </Show>
          <Show when={canCreate()}>
            <Pressable role="menuitem" class={entry} data-create-workspace={freeOnly() ? undefined : ""} data-hire-plan={freeOnly() ? "" : undefined} onClick={() => { close(); void openCreateWorkspace(props.sessions.groups()); }}>
              <FolderPlus size={15} aria-hidden="true" />
              <span>{t(freeOnly() ? "shell.workspaces.hire_plan" : "shell.workspaces.create")}<small class="block text-caption text-neutral-500">{t("shell.workspaces.create_subtitle")}</small></span>
            </Pressable>
          </Show>
          <Show when={props.hidden.length}>
            <span aria-hidden="true" class={cn(SEPARADOR_DE_MENU, "block")} />
            <p class={cn("m-0", TITULO_DE_GRUPO)}>{t("shell.workspaces.hidden_title")}</p>
            <div class="max-h-64 overflow-y-auto p-0.5" data-hidden-workspaces="">
              <For each={props.hidden}>{(workspace) => {
                const name = () => workspace.name || t("shell.directory.unnamed");
                return <div class="flex items-center gap-0.5 px-2 py-0.5" data-hidden-workspace={workspace.id}>
                  <span class="min-w-0 flex-1 truncate text-ui" title={name()}>{name()}</span>
                  <Pressable role="menuitem" class={RAIL_MENU_ICON} aria-label={t("shell.workspaces.show", { name: name() })}
                    title={t("shell.workspaces.show_in_rail")} data-show-workspace={workspace.id}
                    onClick={(event) => {
                      const row = event.currentTarget.parentElement;
                      if (row) showKeepingFocus(row, () => props.onShow(workspace));
                    }}><Eye size={13} aria-hidden="true" /></Pressable>
                  <Pressable role="menuitem" class={cn(RAIL_MENU_ICON, "text-error-strong")} aria-label={t("shell.workspaces.remove_named", { name: name() })}
                    title={t("shell.workspaces.remove_workspace")} onClick={() => { close(); props.onRemove(workspace); }}>
                    <Trash2 size={13} aria-hidden="true" />
                  </Pressable>
                </div>;
              }}</For>
            </div>
          </Show>
        </Show>
      </PopoverContent>
    </Popover>
  </>;
}
