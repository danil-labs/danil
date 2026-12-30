import { createSignal, lazy, Suspense } from "solid-js";
import { render } from "solid-js/web";
import { createAutoWaker, createContextRelayPool, createRemoteGuestManager, createTaskMachineResolver, membershipLost, createTicketClaims, deriveMachineAvailability, isRemoteGuestMachine, type MachineAvailability, machinesListed, mergeByMachineId, resolveWebWake } from "../../../features/machines/src";
import { Fleet, memberKey, relayLink, type StorageLike, unwrap } from "../../../features/machines/src/model/fleet/index.ts";
import type { MachineStatus } from "../../../features/machines/src/model/SyncNote";
import type { MachinesQuery } from "../../../features/machines/src/queries/machines-query.ts";
import { classifyTicketAdmissionFailure, RelaySession } from "../../../features/machines/src/queries/relay.ts";
import { createRouter } from "../../../features/machines/src/queries/router";
import { MACHINE_ACTION } from "../../../host/src/machine-action";
import { type Capabilities, setCapabilities, type WebAccountsSource } from "../../../host/src/platform";
import { deliver } from "../../../host/src/serviceEvents";
import type { EdgeTransport } from "../../../platform-client/src/edge";
import type { Machine } from "../../../platform-client/src/machines.ts";
import { machineToComputer } from "../../../platform-client/src/machines.ts";
import { composeControlPlane, webEdgeGithubAccount } from "../../../session/src/github-account";
import { deleteGithubAccountCache } from "../../../features/settings/src/model/github-account-cache";
import { installIpc } from "../../../session/src/ipc";
import { openWorkspaceUrl } from "../../../session/src/open-workspace-url";
import { leerPref } from "../../../session/src/prefs";
import { createWebTransport } from "../../../session/src/transport";
import { noticeStaleChunk } from "../../../session/src/update-state";
import { UpdateNotice } from "../../../session/src/UpdateNotice";
import { browser, takeApprovalLink, takeSettingsParam } from "../../../session/src/window-browser";
import { type ContextRow, definitiveMachinesRefusal, transientMachinesFailure, windowContext } from "../../../session/src/window-context";
import { activeWorkspaceContext } from "../../../session/src/workspace-context";
import type { AccountProfileSource } from "../../../ui/src/lib/account-profile";
import { t } from "../../../ui/src/lib/i18n";
import { sessionRailState } from "../shell/session-groups";
import { chunkBootSucceeded, chunkReloadPending, isChunkLoadError } from "./chunk-reload";
import { inventoryChanged, inventorySignature } from "./inventory-signature";
import { createUnauthorizedGuard, onAwakeSignals, slicesChanged, throttleNotice, UNAUTHORIZED_BLOCKED } from "./machine-signals";
import { pageUnavailable } from "./page-unavailable";
import { watchRelayReturn } from "./relay-return";
import { webMachineCall } from "./workspace-runtime";

declare const __DANIL_VERSION__: string;
type Base = { billing: ReturnType<typeof import("../../../session/src/window-billing").windowBilling>; contextMachines: (context: string) => MachinesQuery; sessions: import("../../../session/src/web-session-contexts").WebSessionCommands; active: ReturnType<typeof import("../../../session/src/window-active-context").windowActiveContext>; rail?: Capabilities["webRailCatalog"]; relayOrigin: string; origin?: string; transport?: EdgeTransport; assets?: Capabilities["accountAssets"]; projects?: Capabilities["accountProjects"]; credentials?: Capabilities["accountCredentials"]; permits: (name: string) => boolean; organizations?: Capabilities["organizations"]; promo?: Capabilities["webPromo"]; groupAccount?: Capabilities["groupAccount"]; reauth?: Capabilities["webReauth"]; preparing?: () => boolean; profile: AccountProfileSource; services: Pick<Capabilities, "webWorkspacePicker" | "danilCredits">; onAppMounted?: () => void; onUnavailable: () => void; };
const Picker = lazy(() => import("../../../features/machines/src/screens/MachinePicker").then(m => ({ default: m.MachinePicker })));
const AccountMachines = lazy(() => import("../../../features/machines/src/screens/AccountMachines"));
/** Browser storage is scoped by the authenticated person and selected workspace. */
type Mounted = { storage: StorageLike | null; webAccounts?: WebAccountsSource };

/** Mounts the real window before optional machine services are available. */
export function mountWindow(base: Base, mounted: Mounted) {
  let stopped = false;
  let refreshing: Promise<boolean> | undefined;
  const [settled, setSettled] = createSignal(false);
  const [serviceError, setServiceError] = createSignal(false);
  const [permitted, setPermitted] = createSignal(true);
  const [revision, bump] = createSignal(0);
  let listed = new Map<string, Machine>();
  let lastInventorySig: string | null | undefined; // `undefined`: aún sin lista en esta carga (ver `inventoryChanged`).
  const rowsByContext = new Map<string, ContextRow[]>();
  const powers = new Map<string, string>();
  const ON_CHANGE_REFRESH_COOLDOWN_MS = 10_000;
  let lastOnChangeRefreshAt = -Infinity;
  const unavailable = () => ({ what: t("web.machines.unavailable"), detail: "machines_unavailable" });
  const notifyMachines = () => window.dispatchEvent(new CustomEvent("harness:machines"));
  let app: typeof import("../app/main") | undefined; // Su store de máquinas viaja con ella: antes no hay a quién avisar.
  // P1-3: una ráfaga de cambios de encendido es un aviso `harness:machines` cada 10 s (evita relecturas al borde).
  const machinesChanged = throttleNotice(notifyMachines);
  let refetchQueued = false;
  const scheduleInMemoryMachines = () => {
    if (refetchQueued) return;
    refetchQueued = true;
    queueMicrotask(() => { refetchQueued = false; if (!stopped && app) { app.machineNamesChanged(); void app.refetchMachines(); } });
  };
  // P0-1: un 401 de ticket o del relay relee el inventario una vez cada 30 s por contexto; tras 3 seguidos, la sesión se bloquea.
  const unauthorized = createUnauthorizedGuard();
  const ticketUnauthorized = (context: string | undefined) => { const { refresh: now, blocked } = unauthorized.hit(context); if (now) void refresh(); return blocked; };
  // Abren enlaces y piden tickets la activa (ADR 2026-12-06) y la máquina fijada por una tarea abierta, con su contexto; uno en vuelo por máquina.
  const onlyActive = (context?: string, machine?: string) => !!context && (context === confirmedActiveContext() || (!!machine && fleet.pinned(machine, context))), pool = createContextRelayPool(undefined, undefined, onlyActive), claims = createTicketClaims(onlyActive);
  const remoteGuests = createRemoteGuestManager({ onChange: () => { if (!stopped) { fleet.setMachines(remoteGuests.syncHosts()); bump(n => n + 1); notifyMachines(); } } });
  const scope = windowContext({ factory: base.contextMachines, sessions: base.sessions, groups: () => base.active.groups(), fallback: () => base.active.current()?.context ?? null, active: () => active.activeContext(), fleet: () => fleet, revision, onContextsSettled: contexts => { const valid = new Set(contexts); for (const id of [...rowsByContext.keys()]) if (!valid.has(id)) rowsByContext.delete(id); autoWaker.pruneContexts(contexts); active.pruneContexts(contexts); bump(n => n + 1); }, onContextState: (context, expired) => sessionRailState()?.sessions.noteContext(context, expired),
    // Un workspace nuevo (o abrir otro) en la organización invalida su 403 de workspace guardado.
    suppressionKey: (ctx) => {
      const workspaces = (base.rail?.workspaces(ctx) ?? []).map((w) => w.id).sort().join(",");
      const current = active.activeContext() === ctx ? (active.activeWorkspace() ?? "") : "";
      return `${workspaces}|${current}`;
    } });
  const fleet: Fleet = new Fleet({ self: null, storage: mounted.storage,
    connect: info => {
      if (isRemoteGuestMachine(info.id)) return remoteGuests.connect(info);
      const create = () => {
        const relay = new RelaySession({ endpoint: base.relayOrigin, computerId: info.id,
          getAdmission: async () => {
            if (!base.permits("machines.session")) throw unavailable();
            const reply = await claims.admission(
              info.id,
              info.context,
              () => scope.client(info.context).admission(info.id, { allowOffline: true }),
              undefined,
              { allowOffline: true },
            );
            // La máquina fijada por una tarea de otra organización: 401/403 es membresía perdida; se desfija y cierra al momento.
            if (membershipLost(reply) && info.context && info.context !== confirmedActiveContext() && taskMachines.revoke({ machine: info.id, context: info.context })) throw classifyTicketAdmissionFailure(reply as Exclude<typeof reply, { kind: "ok" }>);
            if (reply.kind === "unauthorized" && ticketUnauthorized(info.context)) throw UNAUTHORIZED_BLOCKED;
            if (reply.kind !== "ok") {
              const failure = classifyTicketAdmissionFailure(reply);
              if (failure.kind === "blocked" && failure.code !== "machine_stopped") autoWaker.markUnstartable(info.id, info.context);
              throw failure;
            }
            unauthorized.recovered(info.context);
            return reply.value;
          },
          renewInChannel: () => base.permits("machines.session.renew"),
          // Un cierre por revocación de la máquina fijada de otra organización la suelta al momento; la de la activa relee.
          onUnauthorized: () => { if (info.context && info.context !== confirmedActiveContext() && taskMachines.revoke({ machine: info.id, context: info.context })) return; void ticketUnauthorized(info.context); },
          isHidden: () => typeof document !== "undefined" && document.visibilityState === "hidden", // P1-1: oculta, el ticket espera el techo del backoff.
        });
        const link = relayLink(relay, () => relay.state() === "unknown" ? machineToComputer(listed.get(memberKey(info.id, info.context))!).state : relay.state());
        return { ...link, call: webMachineCall(link, fleet, info.id, info.context) };
      };
      const hostLink = info.context ? pool.link(info.id, create, { onSuspend: () => active.attentionSuspended(info.id, info.context), onResume: (value) => active.attentionResumed(info.id, info.context, value) }, info.context) : create();
      return remoteGuests.attachHost(info, hostLink);
    },
    wake: async (id, context, options) => {
      if (isRemoteGuestMachine(id)) return remoteGuests.wake(id, context);
      return resolveWebWake({
        permitted: base.permits("machines.start"),
        wake: () => claims.wake(id, context, () => scope.client(context).wake(id, options)),
        onRefresh: () => void refresh(),
        onUnauthorized: () => void ticketUnauthorized(context),
        onUnstartable: () => autoWaker.markUnstartable(id, context),
      });
    },
    onChange: (id, context) => {
      const key = memberKey(id, context);
      const prevPower = powers.get(key);
      const present = fleet.has(id, context);
      const power = present ? fleet.power(id, context) : "off";
      const changed = present && prevPower !== undefined && prevPower !== power;
      autoWaker.onPowerChange(id, context, power);
      // Volver con el workspace sin listar no es una mudanza (`harness:workspace` tiraría tarea, borrador y cachés): se relee (A2/A3).
      if (present && power === "on" && prevPower !== "on" && active.unlisted(context)) window.dispatchEvent(new CustomEvent("harness:workspace-relisted"));
      if (present) powers.set(key, power); else powers.delete(key);
      if (!refreshing && changed && !(prevPower === "starting" && power === "off") && power !== "starting" && !isRemoteGuestMachine(id)) {
        const now = Date.now();
        if (now - lastOnChangeRefreshAt >= ON_CHANGE_REFRESH_COOLDOWN_MS) {
          lastOnChangeRefreshAt = now;
          void refresh();
        }
      }
      bump(n => n + 1);
      scheduleInMemoryMachines();
      machinesChanged.schedule();
    },
    onEvents: (_id, events, gap, metadata, context) => {
      // A connection transition requests fresh reads; only a journal page can report missing output.
      if (!context || scope.info(context)) active.events(_id, events, metadata ? { ...metadata, gap } : { resync: gap }, context);
    },
    onSlice: () => bump(n => n + 1), onPin: () => pool.sync(),
  });
  const autoWaker = createAutoWaker({
    fleet: () => fleet,
    activeTarget: () => ({ context: confirmedActiveContext(), workspace: active.activeWorkspace() }),
    onAwake: onAwakeSignals,
    onSettled: () => bump(n => n + 1), onActive: (context) => { taskMachines.release((pin) => pin.context === context); pool.sync(); }, // Otra organización: suelta las tareas de la anterior.
  });
  const stopListing = fleet.onListing(() => bump(n => n + 1));
  const contextCatalog = (context: string) => {
    const rows = base.rail?.workspaces(context);
    if (!rows) return null;
    const org = scope.info(context)?.org ?? null;
    return rows.map((row) => ({ id: row.id, name: row.name, org }));
  };
  const allCatalog = () => {
    if (!base.rail) return null;
    const groups = scope.groups();
    if (!groups.length) return null;
    let resolved = false;
    const seen = new Set<string>();
    const out: { id: string; name: string; org: string | null }[] = [];
    for (const group of groups) {
      const rows = base.rail.workspaces(group.context);
      if (!rows) continue;
      resolved = true;
      for (const row of rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        out.push({ id: row.id, name: row.name, org: group.org ?? null });
      }
    }
    return resolved ? out : null;
  };
  const active = createRouter({ contextInfo: scope.routing, self: null, fleet, native: null, deliver, onSlices: slicesChanged, resolveMachine: (target) => taskMachines.resolve(target),
    catalogWorkspaces: allCatalog,
    contextCatalogWorkspaces: contextCatalog,
    pickedFor: workspace => {
      const picked: Record<string, string> = leerPref("machines.run_on", {});
      return workspace ? picked[workspace] ?? null : null;
    },
  });
  const url = openWorkspaceUrl(active, base.sessions);
  const availability = (): MachineAvailability => {
    revision();
    const context = activeWorkspaceContext() ?? scope.current()?.context ?? base.active.current()?.context ?? undefined;
    const list = context ? fleet.machines(context) : fleet.machines();
    return deriveMachineAvailability({
      permitted: permitted(),
      settled: settled(),
      serviceError: serviceError(),
      machines: list.map((m) => ({ power: fleet.power(m.id, m.context), wakes: m.wakes, child: m.child })),
      scope: "context",
    });
  };
  const missing = () => availability().kind === "unavailable";
  const status = (id: string, context?: string): MachineStatus => { const power = fleet.power(id, context); return power === "on" ? "online" : power === "off" ? "offline" : power; };
  const machines = () => {
    revision();
    const slices = fleet.sliceStatuses(scope.current()?.context);
    return mergeByMachineId(fleet.machines().map(m => ({ machine: listed.get(memberKey(m.id, m.context)) ?? { machine_id: m.id, name: m.name }, organization: { id: m.organizationId ?? m.context ?? "", name: (m.context && scope.info(m.context)?.name) || m.name }, status: status(m.id, m.context), at: slices[m.id]?.status === "cached" ? slices[m.id].at : null })));
  };
  const several = () => (revision(), fleet.machines().length > 1);
  // El chip de la VM en Cuentas de IA se ve aunque sea la única: «Ejecutar en» sí pide más de una.
  const any = () => (revision(), fleet.machines().length > 0);
  const confirmedActiveContext = (): string | null => {
    const candidate = active.activeContext() ?? scope.current()?.context ?? base.active.current()?.context ?? null;
    return candidate && scope.info(candidate) ? candidate : null;
  };
  const rowInfo = (machine: Machine, group: ContextRow["group"], rows: readonly ContextRow[]) => ({ id: machine.machine_id, name: scope.machineName(machine, group, rows),
    wakes: machineToComputer(machine).wakeable === true && base.permits("machines.start"), kind: scope.fleetKind(machine, group), hosted: scope.hosted(machine), context: group.context, organizationId: machine.organization_id ?? null });
  // La máquina de una tarea abierta que no es de la flota: una lectura de su contexto, solo en ese fallo, y se fija; `pinnedRows` guarda su fila.
  const pinnedRows = new Map<string, Machine>(), taskMachines = createTaskMachineResolver({ fleet: () => fleet, orgOf: (context) => scope.info(context)?.org ?? null, list: (context) => scope.client(context).list(),
    infoOf: (machine, context) => rowInfo(machine, scope.info(context)!, [...rowsByContext.values()].flat()), onRow: (machine, context) => { pinnedRows.set(memberKey(machine.machine_id, context), machine); listed.set(memberKey(machine.machine_id, context), machine); },
    usable: (target) => onlyActive(target.context, target.machine) });
  const applyInventoryRows = (rows: ContextRow[], settle: boolean, answered?: readonly string[]) => {
    const held = new Set(taskMachines.held().map((pin) => memberKey(pin.machine, pin.context)));
    for (const key of [...pinnedRows.keys()]) if (!held.has(key)) pinnedRows.delete(key);
    listed = new Map([...pinnedRows, ...rows.map(({ machine, group }) => [memberKey(machine.machine_id, group.context), machine] as const)]);
    setServiceError(false);
    if (settle) setSettled(true);
    fleet.setMachines(remoteGuests.syncHosts(rows.map(({ machine, group }) => rowInfo(machine, group, rows))), { answered });
    for (const { machine, group } of rows) fleet.observe(machine.machine_id, machineToComputer(machine).state, group.context);
    pool.sync();
    bump(n => n + 1);
    machinesListed(fleet);
    fleet.subscribeEvents();
    active.registryChanged();
  };
  /**
   * `true` si el estado quedó asentado (lista o rechazo definitivo); `false` solo ante un fallo transitorio,
   * que la sesión reintenta con backoff. `force` vuelve a pedir los contextos con un rechazo definitivo.
   */
  async function update(force = false) {
    if (stopped) return false;
    if (!base.permits("machines")) { setPermitted(false); setServiceError(false); setSettled(true); lastInventorySig = null; rowsByContext.clear(); taskMachines.release(); fleet.setMachines(remoteGuests.syncHosts([])); return false; }
    setPermitted(true);
    const woken = new Set<string>();
    const wakeActiveOnce = (context: string | null) => {
      if (!context) return;
      const workspace = active.activeWorkspace();
      const key = `${context}\0${workspace ?? ""}`;
      if (woken.has(key)) return;
      woken.add(key);
      autoWaker.wake(context, workspace, { auto: true });
    };
    const inventory = await scope.inventory((group, groupRows) => {
      if (stopped) return;
      rowsByContext.set(group.context, groupRows);
      // El contexto activo se registra y enciende al instante sin esperar organizaciones inactivas lentas.
      const activeContext = confirmedActiveContext();
      if (activeContext && group.context === activeContext) {
        applyInventoryRows([...rowsByContext.values()].flat(), groupRows.length > 0, [group.context]);
        wakeActiveOnce(activeContext);
      }
    }, { force });
    if (!inventory) { if (!settled()) { setServiceError(true); setSettled(true); } bump(n => n + 1); return false; } // Sin estado de sesión, la flota que había sigue: cerrar sus sockets no arregla nada.
    const { answer, rows } = inventory;
    if (stopped) return false;
    if (answer.kind !== "ok") {
      const transient = transientMachinesFailure(answer);
      if (transient && settled()) { bump(n => n + 1); return false; }
      setServiceError(true);
      setSettled(true);
      if (!transient) { lastInventorySig = null; rowsByContext.clear(); fleet.setMachines(remoteGuests.syncHosts([])); }
      bump(n => n + 1);
      // Un rechazo definitivo (licencia, 403, sesión) queda asentado: reintentar cada segundo no lo cambia.
      const refused = definitiveMachinesRefusal(answer) || answer.kind === "unauthorized";
      return refused;
    }
    rowsByContext.clear();
    for (const row of rows) {
      const list = rowsByContext.get(row.group.context) ?? [];
      list.push(row);
      rowsByContext.set(row.group.context, list);
    }
    applyInventoryRows(rows, true, inventory.answered);
    const sig = inventorySignature(rows);
    if (lastInventorySig !== sig) { const notify = inventoryChanged(lastInventorySig, sig); lastInventorySig = sig; if (notify) for (const name of ["harness:service-resync", "harness:machines"]) window.dispatchEvent(new CustomEvent(name)); }
    wakeActiveOnce(confirmedActiveContext());
    return true;
  }
  function refresh(force = false): Promise<boolean> {
    if (force) scope.clearSuppressed();
    // Una lectura forzada no se conforma con la que ya va: espera a que acabe y pide otra.
    if (refreshing) return force ? refreshing.then(() => refresh(true)) : refreshing;
    refreshing = update(force).finally(() => { refreshing = undefined; });
    return refreshing;
  }
  // A file dropped outside the chat would replace the page with it.
  for (const type of ["dragover", "drop"]) window.addEventListener(type, (e) => e.preventDefault());
  setCapabilities({
    nativeWindow: false, computerUseNative: false, updater: false, localSetup: false, computerStatus: true, browserFiles: true, appDownloads: true,
    accountProfile: base.profile, personalAccount: base.billing.account,
    ...base.services,
    organizations: base.organizations,
    initialSettings: takeSettingsParam(),
    initialApproval: takeApprovalLink(),
    machineAvailability: availability,
    activePlan: () => (revision(), base.active.current()?.plan ?? null),
    machineName: id => id === "local" ? (missing() ? t("web.machines.unavailable") : "") : fleet.name(id, scope.current()?.context),
    taskWritable: id => {
      revision();
      const context = scope.current()?.context;
      const remotes = fleet.remotes(context);
      const task = unwrap(id, remotes);
      if (!task) return !settled() || remotes.size === 0;
      if (remoteGuests.canContinue(fleet, task.machine, context)) return true;
      const info = fleet.info(task.machine, context);
      return !!info?.wakes && fleet.power(task.machine, context) !== "outdated";
    },
    taskMachine: id => unwrap(id, fleet.remotes(scope.current()?.context))?.machine ?? null,
    windowMachine: () => { const id = active.createsOn(null)?.machine; return id ? { id, name: fleet.name(id, scope.current()?.context), local: false } : undefined; },
    remoteCreate: workspace => active.createsOn(workspace),
    machineOnCreate: workspace =>
      several() ? (
        <Suspense fallback={null}>
          <div class="flex items-center gap-1 pt-2 text-xs text-neutral-500" data-create-on="">
            <span>{t("web.machines.create_on")}</span>
            <Picker workspace={workspace} />
          </div>
        </Suspense>
      ) : null,
    accountMachines: props =>
      any() ? (
        <Suspense fallback={null}>
          <AccountMachines {...props} machines={machines} />
        </Suspense>
      ) : null,
    machinesLicense: () => {
      revision();
      return fleet.license(scope.current()?.context);
    },
    accountComputers: { list: async () => { const answer = await scope.client(scope.current()?.context).list(); return answer.kind === "ok" ? { kind: "ok", value: answer.value.map(machineToComputer) } : answer.kind === "unavailable" ? { kind: "error", status: answer.status } : answer; }, onRenamed: () => {}, subscribe: changed => { window.addEventListener("harness:machines", changed); return () => window.removeEventListener("harness:machines", changed); } },
    accountAssets: base.assets,
    accountProjects: base.projects,
    accountCredentials: base.credentials,
    webAccounts: mounted.webAccounts,
    webRailCatalog: base.rail, webPromo: base.promo, groupAccount: base.groupAccount, webReauth: base.reauth,
    retryMachines: () => { fleet.retry(); void refresh(true); },
    wakeMachines: () => autoWaker.wakeNow(confirmedActiveContext() ?? scope.current()?.context, active.activeWorkspace()),
  });
  const github = base.origin && base.transport
    ? webEdgeGithubAccount(base.origin, base.transport, () => window.location.href, undefined, {
        scope: () => {
          const cur = base.active.current();
          return cur ? { personId: cur.sub, organizationId: cur.org } : null;
        },
        onInvalidate: (entry) => deleteGithubAccountCache(entry),
      })
    : undefined;
  const engine = scope.engine(active);
  const ipcEngine = {
    handle: async (command: string, args?: Record<string, unknown>, init?: { headers?: HeadersInit }) => {
      const result = await engine.handle(command, args, init);
      if (command === "set_active_workspace" && typeof args?.id === "string" && args.id) {
        const ctx = confirmedActiveContext();
        if (ctx) {
          // El primer workspace de una Team (o elegir otro) desbloquea `/v1/machines` de su organización al instante.
          scope.clearSuppressed(ctx);
          if (missing() || !rowsByContext.get(ctx)?.length) void refresh();
          autoWaker.wake(ctx, args.id, { auto: true });
        }
      }
      return result;
    },
  };
  installIpc(window, createWebTransport(ipcEngine, __DANIL_VERSION__, browser, composeControlPlane(base.sessions, github)));
  let disposeApp: (() => void) | undefined;
  let disposeNotice: (() => void) | undefined;
  let noticeLayer: HTMLElement | undefined;
  // `window-session` ya pidió este trozo al empezar la sesión: aquí se reutiliza evaluado y se monta, con host e IPC puestos.
  void import("../app/main").then(loaded => {
    disposeApp = (app = loaded).disposeWindow;
    void loaded.whenMounted.then(() => { if (!stopped) base.onAppMounted?.(); });
    // The app is up: a chunk that fails from now on brings the update notice back, not a reload.
    chunkBootSucceeded(noticeStaleChunk);
    if (stopped) disposeApp();
    else void loaded.mountApp();
  }).catch(error => {
    if (chunkReloadPending()) return;
    if (!isChunkLoadError(error)) return base.onUnavailable();
    // A chunk that did not arrive and did not reload the page: an in-page retry would only ask for it
    // again. «Reintentar» reloads by hand. A window already closed leaves the root to the session.
    const root = document.getElementById("root");
    if (!stopped && root) pageUnavailable(root);
  });
  const onMachineAction = () => {
    const ctx = confirmedActiveContext();
    if (ctx) autoWaker.wake(ctx, active.activeWorkspace());
  };
  const onFocus = () => {
    // Volver a la ventana relee una flota vacía u offline (p. ej. socket espejo suspendido), no un rechazo definitivo asentado.
    const kind = availability().kind;
    if ((kind === "no_machines" || kind === "offline") && !scope.allSuppressed()) void refresh();
    const ctx = confirmedActiveContext();
    if (ctx) autoWaker.wake(ctx, active.activeWorkspace(), { auto: true });
  };
  const stopReturn = watchRelayReturn(fleet, { onFocus, onRestore: () => void refresh() });
  window.addEventListener(MACHINE_ACTION, onMachineAction);
  void Promise.all([import("../../../features/machines/src/model/SyncNote"), import("../../../session/src/ReauthNote")]).then(([{ MachineStates, MachinesUnavailableNote }, { ReauthNote, WorkspaceNote }]) => {
    if (stopped) return;
    const layer = document.createElement("div");
    noticeLayer = layer;
    document.body.append(layer);
    disposeNotice = render(() => (
      <>
        <MachineStates machines={machines} /><MachinesUnavailableNote unavailable={missing()} />
        <UpdateNotice />{base.billing.returned()}<ReauthNote reauth={base.reauth} /><WorkspaceNote preparing={base.preparing} />
      </>
    ), layer);
  });
  return { refresh, refreshAdmission: (context?: string) => fleet.refreshAdmission(context), close: () => { stopped = true; taskMachines.release(); machinesChanged.stop(); autoWaker.close(); stopReturn(); window.removeEventListener(MACHINE_ACTION, onMachineAction); stopListing(); remoteGuests.close(); url.close(); active.close(); disposeApp?.(); disposeNotice?.(); noticeLayer?.remove(); } };
}
