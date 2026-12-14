import PanelLeftClose from "lucide-solid/icons/panel-left-close";
import PanelLeftOpen from "lucide-solid/icons/panel-left-open";
import SettingsIcon from "lucide-solid/icons/settings";
import { children, createEffect, createSignal, For, type JSX, lazy, Show, Suspense } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { capabilities, type OtherAccount, type OtherWorkspace } from "../../../host/src/platform";
import { createFullscreen, needsTrafficLightPadding, toggleMaximizeFromHeader } from "../../../host/src/window";
import { cn } from "../../../ui/src/lib/utils";
import { BotonConAtajo } from "../../../ui/src/Shortcut";
import { Toast, ToastPortal } from "../../../ui/src/Toast";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../ui/src/Tooltip";
import { taskLabel } from "../../../features/projects/src/screens/TaskStatus";
import { refetchMachines } from "../../../features/machines/src/queries/store";
import { createWorkspaces } from "../../../features/settings/src/queries/workspaces-store";
import AddWorkspaceMenu from "./AddWorkspaceMenu";
import { type RailWorkspaceTarget, removeRailWorkspace } from "./remove-rail-workspace";
import type { WorkspaceAttention } from "./attention";
import { createHiddenWorkspaces } from "./hidden-workspaces";
import { AttentionBadge, MarcaDeWorkspace } from "./WorkspaceMarks";
import { retryableLazy } from "../../../ui/src/LazyPart";

const AccountHeader = lazy(() => import("./AccountHeader").then((m) => ({ default: m.AccountHeader })));
const KeepAwake = lazy(() => import("./KeepAwake"));
const RemoveWorkspaceDialog = retryableLazy(async () => ({ default: (await import("./RemoveWorkspaceDialog")).RemoveWorkspaceDialog }));

export { AttentionBadge } from "./WorkspaceMarks";

import { organizationStartTarget, resolveStartupWorkspace } from "./organization-start-target";
import { readLastWorkspace, writeLastLoginOrg, writeLastWorkspace } from "../../../session/src/last-workspace";
import { isRailGroupPending, readBootWorkspaceGroups, resolveBootWorkspaceGroupSizes, writeBootWorkspaceGroups } from "../../../session/src/rail-boot-hints";
import { preloadOrganizationLogos } from "./organization-logo";
import { displayWorkspaceContext } from "../../../session/src/workspace-context";
import ProfileMenu from "./ProfileMenu";
import { SessionWorkspaceRows } from "./SessionWorkspaceRows";
import { sessionRail } from "./session-groups";
import { sessionVisible } from "./session-rail-view";
import { isOfflineContext } from "./rail-known-groups";
import { Pressable } from "../../../ui/src/Pressable";
import { WorkspaceRailSkeleton } from "./RailLoadingSkeletons";

/** Lo más que el riel espera el logo de la organización activa antes de quitar el esqueleto. */
const ACTIVE_LOGO_WAIT_MS = 400;

/** Cambiar de workspace con un clic y ver, sin entrar, qué espera en cada uno. */

export default function WorkspaceColumn(props: {
  attention: WorkspaceAttention[];
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  /** Ajustes, en su sección si se da. */
  onSettings: (panel?: string) => void;
  onReportarBug: () => void;
  /** Archivadas, Conexiones y Almacenamiento: lo que avisa de algo. */
  tools?: JSX.Element;
}) {
  const ws = createWorkspaces();
  const apartarSemaforo = needsTrafficLightPadding(() => true, createFullscreen());
  const hidden = createHiddenWorkspaces();
  const [addMenuOpen, setAddMenuOpen] = createSignal(false);
  const [removing, setRemoving] = createSignal<RailWorkspaceTarget | null>(null);
  const [revokeUnavailable, setRevokeUnavailable] = createSignal(false);
  const [offlineFailed, setOfflineFailed] = createSignal(false);
  const sessions = sessionRail(hidden.ids, (ids) => ids.forEach(hidden.show));
  const groupOf = (context?: string) => sessions.groups()?.find((g) => g.context_id === context);
  const hiddenKey = (id: string, context?: string) => {
    const group = groupOf(context);
    if (!group) return id;
    const family = sessions.sessions.families().find((f) => f.family === group.family);
    return JSON.stringify([family?.sub ?? group.email ?? group.family, group.org, id]);
  };
  const isHidden = (id: string, context?: string) => hidden.ids().has(hiddenKey(id, context));
  const visibleGroups = () => (sessions.groups() ?? []).map((g) => ({
    ...g, available: g.available?.filter((w) => !isHidden(w.id, g.context_id)) ?? null, kept: g.kept?.filter((w) => !isHidden(w.id, g.context_id)),
  }));
  // El riel sale del catálogo de cada contexto (agregados y abierto); la máquina no aporta cuadros.
  const visibles = () => sessionVisible(ws.activo() ?? null, visibleGroups());
  const railIds = () => {
    const seen = new Set<string>();
    return (sessions.groups() ?? []).flatMap((g) => (g.available ?? []).flatMap((w) => {
      if (seen.has(w.id)) return [];
      seen.add(w.id);
      return [w.id];
    }));
  };
  const hiddenRows = (): RailWorkspaceTarget[] => (sessions.groups() ?? []).flatMap((g) => (g.available ?? [])
    .filter((w) => g.added?.has(w.id) && isHidden(w.id, g.context_id))
    .map((w) => ({ id: w.id, name: w.name, context: g.context_id })));
  const activeCtx = () => ws.activoContexto() ?? displayWorkspaceContext();
  const isActive = (target: RailWorkspaceTarget) => ws.activo() === target.id && activeCtx() === (target.context ?? null);
  async function moveAway(target: RailWorkspaceTarget) {
    if (!isActive(target)) return;
    const fallback = visibles().find((w) => w.id !== target.id);
    const next = organizationStartTarget(visibleGroups().map((g) => ({
      ...g, available: g.available?.filter((w) => w.id !== target.id || g.context_id !== target.context) ?? null,
    })), target.id, target.context ?? null, sessions.sessions.defaultContext());
    const nextId = next?.id ?? fallback?.id ?? null;
    if (!nextId) writeLastWorkspace(null);
    await ws.cambiarA(nextId, next?.context);
    if (isActive(target)) throw new Error("workspace_still_active");
  }
  function hide(target: RailWorkspaceTarget) {
    void moveAway(target).then(() => hidden.hide(hiddenKey(target.id, target.context))).catch(() => {});
  }
  async function remove(asked: RailWorkspaceTarget) {
    // Sin conexión: se recupera la sesión de su organización antes de revocar o cerrar nada.
    const ghost = isOfflineContext(asked.context) ? groupOf(asked.context) : undefined;
    const target = ghost ? { ...asked, context: (await sessions.recover(ghost.context_id).catch(() => null)) ?? undefined } : asked;
    const found = groupOf(target.context);
    const group = found && !found.added && ghost ? { ...found, added: ghost.added } : found;
    if (!target.context || !group?.added) throw new Error("workspace_preferences_unavailable");
    const key = hiddenKey(target.id, target.context);
    const forgetView = async () => {
      await moveAway(target);
      hidden.show(key);
    };
    await moveAway(target);
    return removeRailWorkspace({
      context: target.context, workspace: target.id, added: group.added, revoke: sessions.revoke,
      removeAdded: (id) => sessions.remove(group.context_id, id),
      forgetView, closeContext: (context) => sessions.sessions.close({ context }),
    });
  }
  createEffect(() => {
    const open = ws.activo();
    const ctx = ws.activoContexto();
    const rows = visibles();
    if (open && ctx && rows.some((w) => w.id === open)) {
      const group = groupOf(ctx);
      const family = group ? sessions.sessions.families().find((f) => f.family === group.family) : undefined;
      const account = family?.sub ?? group?.person ?? group?.email;
      if (group && account) {
        writeLastWorkspace({ workspace: open, org: group.org, account });
        if (!capabilities().nativeWindow && !group.personal && group.org_type !== "personal") writeLastLoginOrg(group.org);
      }
    }
    if (!open || !railIds().includes(open)) return;
    if (!rows.some((w) => w.id === open) || (ctx && !sessions.groups()?.some((group) => group.context_id === ctx))) {
      const target = organizationStartTarget(visibleGroups(), open, ctx, sessions.sessions.defaultContext());
      void ws.cambiarA(target?.id ?? rows.find((row) => row.id !== open)?.id ?? null, target?.context);
    }
  });
  let sessionsSettled = false;
  // Al arrancar abre el de la URL (W6), el último workspace recordado o el primero agregado, sin bloquearse por otras organizaciones.
  const asked = capabilities().nativeWindow ? "" : window.location.search;
  const remembered = readLastWorkspace();
  async function openWorkspace(id: string, asked?: string) {
    sessionsSettled = true;
    // Un cuadro sin conexión (su organización salió del conjunto de sesiones): primero se recupera su sesión.
    const context = isOfflineContext(asked) ? (await sessions.recover(asked!).catch(() => null)) ?? undefined : asked;
    if (isOfflineContext(asked) && !context) return void setOfflineFailed(true);
    if (context && capabilities().nativeWindow) {
      const state = await sessions.ensureLocal(context, id).catch(() => "skipped" as const);
      if (state === "created") {
        window.dispatchEvent(new CustomEvent("harness:machines"));
        void refetchMachines();
      }
    }
    await ws.cambiarA(id, context);
  }
  const ensuredLocal = new Set<string>();
  createEffect(() => {
    if (!capabilities().nativeWindow) return;
    const open = ws.activo();
    const context = ws.activoContexto();
    const groups = sessions.groups();
    if (!open || !context || !groups) return;
    const group = groups.find((g) => g.context_id === context);
    if (!group || group.plan === "free" || group.empty_reason || !group.available?.some((w) => w.id === open)) return;
    const key = `${context}\0${open}`;
    if (ensuredLocal.has(key)) return;
    ensuredLocal.add(key);
    void sessions.ensureLocal(context, open).then(async (state) => {
      if (state !== "created") return;
      await ws.rebindActive(open, context);
      window.dispatchEvent(new CustomEvent("harness:machines"));
      void refetchMachines();
    }).catch(() => {});
  });
  createEffect(() => {
    const groups = sessions.groups() && visibleGroups();
    if (sessionsSettled || !groups?.length) return;
    const decision = resolveStartupWorkspace({
      groups,
      families: sessions.sessions.families(),
      urlSearch: asked,
      remembered,
      open: ws.activo(),
      activeContext: ws.activoContexto(),
      defaultContext: sessions.sessions.defaultContext(),
      nativeWindow: Boolean(capabilities().nativeWindow),
      workspaceLoading: ws.cargando(),
    });
    if (decision.kind === "wait" || decision.kind === "none") return;
    sessionsSettled = true;
    if (decision.id !== ws.activo() || decision.context !== ws.activoContexto()) {
      void openWorkspace(decision.id, decision.context);
    }
  });
  const tasksOf = (id: string) => props.attention.find((w) => w.workspace === id)?.tasks ?? [];

  // Las otras cuentas de Danil de este navegador (solo la web): sus workspaces van debajo, por cuenta.
  const accounts = capabilities().webAccounts;
  const others = () => accounts?.others() ?? [];

  /** Un workspace de otra cuenta: abrirlo recarga la página con esa cuenta; con la sesión caducada, pide volver a entrar. */
  const OtherTile = (p: { w: OtherWorkspace; account: OtherAccount }) => {
    const label = () => {
      const values = { name: p.w.name, email: p.account.email ?? "" };
      return p.account.signedIn ? t("shell.workspaces.other_tile", values) : t("shell.workspaces.expired_tile", values);
    };
    return (
      <TooltipRoot openDelay={RETARDO_TOOLTIP} placement="right" gutter={6}>
        <TooltipTrigger
          as="button"
          type="button"
          data-other-workspace-tile={p.w.id}
          class={cn("group relative grid h-10 w-full shrink-0 place-items-center outline-none select-none", !p.account.signedIn && "opacity-50")}
          aria-label={label()}
          onClick={() => (p.account.signedIn ? accounts?.open(p.w.id) : accounts?.add?.(p.account.email))}
        >
          <span
            aria-hidden="true"
            class="relative grid size-8 place-items-center rounded-md border border-border bg-surface text-label font-semibold text-neutral-700 group-hover:bg-neutral-200 group-hover:text-neutral-950 group-focus-visible:outline-solid group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-primary"
          >
            <span class="absolute inset-0 overflow-hidden rounded-[inherit]">
              <span class="relative grid size-full place-items-center">
                <MarcaDeWorkspace name={p.w.name} load={p.w.logo} />
              </span>
            </span>
          </span>
        </TooltipTrigger>
        <TooltipContent>{label()}</TooltipContent>
      </TooltipRoot>
    );
  };

  const hasWebRailCatalog = () => Boolean(capabilities().webRailCatalog);
  const savedWorkspaceGroups = readBootWorkspaceGroups();
  const skeletonGroups = savedWorkspaceGroups.length > 0 ? savedWorkspaceGroups : [1];
  const hasBootRailHint = savedWorkspaceGroups.length > 0 || hasWebRailCatalog();
  const [railBootSettled, setRailBootSettled] = createSignal(!hasBootRailHint);
  const [railLogosReady, setRailLogosReady] = createSignal(!hasBootRailHint);
  let logoPreloadStarted = false;
  const railGroupsPending = () => {
    const g = sessions.groups();
    if (g === null || g === undefined) return hasWebRailCatalog();
    if (g.some(isRailGroupPending)) return true;
    return visibles().length === 0 && ws.cargando();
  };
  createEffect(() => {
    if (railBootSettled() || logoPreloadStarted || railGroupsPending()) return;
    logoPreloadStarted = true;
    const g = sessions.groups() ?? [];
    const open = ws.activo();
    const ctx = activeCtx();
    const tiles: { context: string; id: string; logo: string | null }[] = [];
    for (const group of g) {
      for (const row of group.available ?? []) {
        if (isHidden(row.id, group.context_id)) continue;
        if (group.added?.has(row.id) || (open === row.id && ctx === group.context_id)) {
          tiles.push({ context: group.context_id, id: row.id, logo: row.logo ?? null });
        }
      }
    }
    // El esqueleto espera solo los logos de la organización activa, y como mucho `ACTIVE_LOGO_WAIT_MS`: los de las
    // demás bajan por detrás y cada cuadro los pinta al llegar (antes, hasta 3 s de riel gris por logos inactivos).
    const first = tiles.filter((tile) => tile.context === ctx);
    if (first.length === 0) {
      setRailLogosReady(true);
    } else {
      void preloadOrganizationLogos(first, ACTIVE_LOGO_WAIT_MS).finally(() => setRailLogosReady(true));
    }
    const rest = tiles.filter((tile) => tile.context !== ctx);
    if (rest.length > 0) void preloadOrganizationLogos(rest);
  });
  const railPending = () => railGroupsPending() || !railLogosReady();
  createEffect(() => {
    if (!railBootSettled() && !railPending()) {
      setRailBootSettled(true);
    }
  });
  const showRailSkeleton = () => !railBootSettled() && railPending();
  createEffect(() => {
    const next = resolveBootWorkspaceGroupSizes(sessions.groups(), {
      openWorkspaceId: ws.activo() ?? null,
      activeContextId: activeCtx() ?? null,
      isHidden,
      workspaceLoading: ws.cargando(),
      visibleCount: visibles().length,
      catalogSettled: capabilities().webRailCatalog?.settled?.() ?? true,
    });
    if (next !== null) writeBootWorkspaceGroups(next);
  });

  // Siempre a la vista: es el único sitio donde se cambia de workspace.
  return (
    <nav
      aria-label={t("shell.workspaces.label")}
      data-workspace-column=""
      class="flex h-full w-12 shrink-0 flex-col"
    >
      <Show when={apartarSemaforo()}>
        <div
          class="h-[38px] shrink-0"
          data-tauri-drag-region=""
          data-traffic-light-pad=""
          onDblClick={toggleMaximizeFromHeader}
        />
      </Show>
      <Show when={props.onToggleSidebar}>
        <div class="flex h-[38px] shrink-0 items-center justify-center" data-sidebar-toggle-wrap="">
          <BotonConAtajo
            variant="ghost"
            size="icon"
            data-sidebar-toggle=""
            data-sidebar-expand={props.sidebarCollapsed ? "" : undefined}
            class="size-8 shrink-0 text-neutral-500 hover:bg-neutral-200 hover:text-neutral-950"
            onClick={() => props.onToggleSidebar?.()}
            aria-pressed={!props.sidebarCollapsed}
            aria-label={props.sidebarCollapsed ? t("shell.sidebar.show") : t("shell.sidebar.hide")}
            accion="sidebar"
            etiqueta={props.sidebarCollapsed ? t("shell.sidebar.show") : t("shell.sidebar.hide")}
          >
            <Show when={props.sidebarCollapsed} fallback={<PanelLeftClose size={16} aria-hidden="true" />}>
              <PanelLeftOpen size={16} aria-hidden="true" />
            </Show>
          </BotonConAtajo>
        </div>
      </Show>
      <div class="flex min-h-0 flex-1 flex-col items-center gap-2 overflow-x-hidden overflow-y-auto pt-1 pb-2">
        <Show when={accounts && others().length > 0}><Suspense fallback={null}><AccountHeader accounts={accounts} id={accounts!.current.user_id} email={accounts!.current.email} extra={accounts!.current.extra} signedIn /></Suspense></Show>
        <Show when={!showRailSkeleton()} fallback={<WorkspaceRailSkeleton groups={skeletonGroups} />}>
          <SessionWorkspaceRows suppressTooltips={addMenuOpen()} sessions={sessions} rows={visibles()} active={ws.activo() && activeCtx() ? { workspace: ws.activo()!, context: activeCtx()! } : null} tasksOf={(id, context) => props.attention.find((row) => row.workspace === id && row.context === context)?.tasks ?? []} staleOf={(id, context) => props.attention.find((row) => row.workspace === id && row.context === context)?.stale ?? false} stateLabel={(state) => state ? taskLabel(state, true) : ""} onOpen={(id, context) => void (groupOf(context)?.expired ? sessions.sessions.addAccount().catch(() => {}) : openWorkspace(id, context))} onHide={hide} onRemove={setRemoving} hidden={isHidden} />
        </Show>
        <AddWorkspaceMenu
          onOpenChange={setAddMenuOpen}
          sessions={sessions}
          hidden={hiddenRows()}
          open={ws.activo() ?? null}
          activeContext={ws.activoContexto()}
          tasksOf={tasksOf}
          badge={AttentionBadge}
          labelOf={(s) => taskLabel(s, true)}
          onOpen={(id, context) => void openWorkspace(id, context)}
          onShow={(w) => hidden.show(hiddenKey(w.id, w.context))}
          onRemove={setRemoving}
        />
        <For each={others()}>
          {(account) => (
            <>
              <Suspense fallback={null}><AccountHeader accounts={accounts} id={account.user_id} email={account.email} extra={account.extra} signedIn={account.signedIn} stale={account.stale} /></Suspense>
              <For each={account.workspaces}>{(w) => <OtherTile w={w} account={account} />}</For>
            </>
          )}
        </For>
      </div>
      <Show when={removing()}><Suspense fallback={null}><RemoveWorkspaceDialog workspace={removing()} onCancel={() => setRemoving(null)} onRemove={remove} onUnavailable={() => setRevokeUnavailable(true)} /></Suspense></Show>
      <ToastPortal><Show when={revokeUnavailable()}><Toast onDismiss={() => setRevokeUnavailable(false)}>{t("shell.workspaces.revoke_unavailable")}</Toast></Show></ToastPortal>
      <ToastPortal><Show when={offlineFailed()}><Toast onDismiss={() => setOfflineFailed(false)}>{t("shell.workspaces.offline_failed")}</Toast></Show></ToastPortal>
      <ColumnFoot tools={props.tools} open={ws.activo() ?? null} activeContext={ws.activoContexto()} onSettings={props.onSettings} onReportarBug={props.onReportarBug} />
    </nav>
  );
}

/** Lo que avisa de algo, Configuración y el perfil, al pie de la columna. */
function ColumnFoot(props: {
  tools?: JSX.Element;
  onSettings: (panel?: string) => void;
  onReportarBug: () => void;
  open: string | null;
  activeContext?: string | null;
}) {
  const boton = "grid size-8 shrink-0 place-items-center rounded-md text-neutral-500 outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
  // Leer `props.tools` dos veces montaría dos copias, y cada una consulta por su cuenta.
  const tools = children(() => props.tools);
  return (
    <div class="flex shrink-0 flex-col items-center gap-1 pt-1 pb-2" data-workspace-column-foot="">
      <Show when={tools.toArray().length > 0}>
        {tools()}
        <span aria-hidden="true" class="my-1 h-px w-6 shrink-0 bg-border-strong" />
      </Show>
      {/* Sólo la computadora de esta ventana: en la web la orden iría a una máquina remota. */}
      <Show when={import.meta.env.MODE !== "web"}><Suspense fallback={null}><KeepAwake /></Suspense></Show>
      <Pressable class={boton} aria-label={t("settings.title")} title={t("settings.title")} onClick={() => props.onSettings()}>
        <SettingsIcon size={17} aria-hidden="true" />
      </Pressable>
      <ProfileMenu open={props.open} context={props.activeContext} onAccount={() => props.onSettings("cuenta-danil")} onReportarBug={props.onReportarBug} />
    </div>
  );
}
