import { sessionWorkspaceCatalog, type Workspace, workspaceCatalog } from "../../../platform-client/src/workspaces.ts";
import { type DeskCatalogEntry, toDeskCatalogEntry } from "./desk-catalog-entry.ts";
import type { WorkspaceAddLink } from "../../../session/src/workspace-add-link.ts";
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { invoke } from "../../../engine-client/src/client.ts";
import { bridgePersonSession } from "../../../session/src/person-session.ts";
import { capabilities, setCapabilities } from "../../../host/src/platform.ts";
import { escribirPref, leerPref } from "../../../session/src/prefs.ts";
import { listen } from "../../../host/src/serviceEvents.ts";
import { createAccountRequests } from "./account-requests.ts";
import { engineAdoptionReport, engineOwnsAdoption, onEngineAdoption, retryEngineAdoption } from "./engine-adoption.ts";
import { engineFeatures } from "./engine-features.ts";
import { createPersonalOpener } from "./personal-open.ts";
import { createAccountWorkspaces } from "./session-account-workspaces.ts";
import { type ContextGroup, createSessionContexts } from "./session-contexts.ts";
import { handAdoptionReport, handedReport } from "./session-gate.ts";
import type { EmptyReason } from "./session-empty.ts";
import { coalesceSessionReturn as createSessionReturn, onWindowReturn } from "./session-return.ts";
import { sessionSeedInputs, sessionSyncKey } from "./session-seeding.ts";
import { createAddedSync } from "./workspace-added-sync.ts";
import { createKnownGroups, forgetKnown, isOfflineContext, KNOWN_GROUPS_KEY, keptFields, offlineGroups, recoverOffline, rememberGroups } from "./rail-known-groups.ts";
import { addRoute } from "./workspace-add-route.ts";
import { ADDED_KEY, deferredSessionContext, prefsAddedStore, sessionAddedTransport } from "./workspace-added-transport.ts";
import { activeWorkspaceContext, clearWorkspacePersonalPolicy, setWorkspacePersonalPolicy } from "../../../session/src/workspace-context.ts";
import { pickActiveWorkspaceName } from "../../../session/src/rail-boot-hints.ts";
import { selectOrganizationWithContext, sendIdentityMe } from "../../../platform-client/src/identity.ts";
import { deleteGithubAccountCache } from "../../../features/settings/src/model/github-account-cache.ts";

/** `role`: el de la persona en ese workspace, cuando el catálogo lo trae (`GET /v1/workspaces`). */
type WorkspaceRow = { id: string; name: string; logo?: string | null; account?: string | null; role?: string | null };
export type SessionRailGroup = ContextGroup & { available: readonly WorkspaceRow[] | null; added: ReadonlySet<string> | null; person: string | null; org_type?: string | null; free?: { id: string; name: string }; empty_reason?: EmptyReason | null; settled?: boolean;
  /** Desk: los últimos cuadros conocidos mientras el catálogo o los agregados no contestan; `offline`, un grupo sin contexto (`rail-known-groups.ts`). */
  kept?: readonly WorkspaceRow[]; offline?: boolean };
let instance: ReturnType<typeof wire> | undefined;
export const [sessionRailState, setSessionRailState] = createRoot(() => createSignal<ReturnType<typeof wire>>());
export const hasSessionGroups = () => !!instance?.groups();
export const sessionRail = (hidden: () => ReadonlySet<string>, seeded: (ids: readonly string[]) => void, shown: () => readonly string[] = () => []) => instance ??= createRoot(() => { const next = wire(hidden, seeded, shown); setSessionRailState(next); return next; });

const NUMERIC_PLATFORM_WORKSPACE_RE = /^[1-9][0-9]{0,18}$/;

/** Resuelve `contextId`, `orgId` y el `account_id` numérico de plataforma del mismo grupo activo de forma atómica. */
export function resolveActivePlatformContext(
  engineWorkspaceId: string | null | undefined,
  contextId?: string | null,
): { contextId: string | null; orgId: string | null; workspaceId: string | null } {
  const groups = sessionRailState()?.groups() ?? [];
  const activeGroup =
    (contextId ? groups.find((g) => g.context_id === contextId) : undefined) ??
    (engineWorkspaceId
      ? groups.find((g) => g.available?.some((w) => w.id === engineWorkspaceId))
      : undefined) ??
    groups[0];
  const resolvedContextId = activeGroup?.context_id ?? null;
  const orgId = activeGroup?.org ?? null;
  if (engineWorkspaceId && NUMERIC_PLATFORM_WORKSPACE_RE.test(engineWorkspaceId)) {
    return { contextId: resolvedContextId, orgId, workspaceId: engineWorkspaceId };
  }
  const match = engineWorkspaceId
    ? activeGroup?.available?.find((w) => w.id === engineWorkspaceId)
    : undefined;
  const accountId =
    match?.account && NUMERIC_PLATFORM_WORKSPACE_RE.test(match.account)
      ? match.account
      : null;
  return { contextId: resolvedContextId, orgId, workspaceId: accountId };
}

export { pickActiveWorkspaceName } from "../../../session/src/rail-boot-hints.ts";

/** Resuelve un nombre legible del workspace activo para la cabecera del riel (evitando mostrar el id interno cuando el motor no trae nombre). */
export function resolveActiveWorkspaceName(
  engineWorkspaceId: string | null | undefined,
  engineName?: string | null,
  contextId: string | null = activeWorkspaceContext(),
): string | null {
  const rail = sessionRailState();
  const groups = rail ? rail.groups() : capabilities().webRailCatalog ? null : [];
  return pickActiveWorkspaceName(groups, engineWorkspaceId, engineName, contextId);
}

function wire(hidden: () => ReadonlySet<string>, onSeeded: (ids: readonly string[]) => void, shown: () => readonly string[]) {
  const [revision, bump] = createSignal(0);
  const changed = () => bump((n) => n + 1);
  const memory = createKnownGroups(() => leerPref<unknown>(KNOWN_GROUPS_KEY, {}), (value) => escribirPref(KNOWN_GROUPS_KEY, value));
  const sessions = createSessionContexts(invoke, changed, undefined, (gone) => { memory.update((value) => forgetKnown(value, gone)); for (const scope of gone.scopes ?? []) deleteGithubAccountCache(scope); });
  const accounts = createAccountWorkspaces(invoke, !!capabilities().nativeWindow, changed, engineFeatures);
  accounts.forgetRefusals();
  const groups = () => (revision(), sessions.groups());
  const [laterContext, setLaterContext] = createSignal<string | null>(null);
  const [organizationNotice, setOrganizationNotice] = createSignal(false);
  const [menuNotice, setMenuNotice] = createSignal(false);
  const requests = createAccountRequests(invoke, { groups: sessions.groups });
  let seenRemoved = 0;
  createEffect(() => {
    revision();
    const count = sessions.removed().length;
    if (count > seenRemoved) setMenuNotice(true);
    seenRemoved = count;
    // El motor quitó el contexto por `organization_access_denied`: es definitivo, sus cuadros salen.
    memory.update((value) => forgetKnown(value, { contexts: sessions.removed().map((r) => r.context_id) }));
  });
  const catalog = capabilities().webRailCatalog;
  const deskLists = new Map<string, readonly WorkspaceRow[]>();
  const deskLoaded = new Set<string>();
  const deskMeta = new Map<string, Map<string, DeskCatalogEntry>>();
  const materializing = new Map<string, Promise<"present" | "created" | "skipped">>();
  const reading = new Map<string, Promise<void>>();
  const availableFor = (context: string) => {
    revision();
    return catalog ? catalog.workspaces(context) : deskLists.get(context) ?? null;
  };
  function refreshContext(context: string) {
    if (catalog) return catalog.refresh();
    const group = active(context);
    if (!group) return Promise.resolve();
    const pending = reading.get(context);
    if (pending) return pending;
    const read = sessionWorkspaceCatalog(sessions.send, context).then((items) => {
      if (!items || active(context)?.org !== group.org) return;
      // El directorio puede incluir otras membresías de la persona.
      const meta = new Map<string, DeskCatalogEntry>();
      clearWorkspacePersonalPolicy(context);
      deskLists.set(context, items.flatMap((item) => {
        const row = item;
        const id = row.engine_workspace_id;
        if (row.org !== group.org || typeof id !== "string" || !id) return [];
        const entry = toDeskCatalogEntry(row, group.org);
        if (entry) {
          meta.set(id, entry);
          setWorkspacePersonalPolicy(context, id, entry.allowsPersonal);
        }
        return [{ id, name: typeof row.name === "string" ? row.name : id, account: typeof row.id === "string" ? row.id : null, role: typeof row.role === "string" && row.role ? row.role : null }];
      }));
      deskMeta.set(context, meta);
      changed();
    }).finally(() => {
      reading.delete(context);
      if (!deskLoaded.has(context)) {
        deskLoaded.add(context);
        changed();
      }
    });
    reading.set(context, read);
    return read;
  }
  const refreshCatalog = () => catalog?.refresh() ?? Promise.all((groups() ?? []).map((g) => refreshContext(g.context_id))).then(() => undefined);
  const opener = createPersonalOpener({ send: sessions.send, reread: async () => { await sessions.refresh(); return sessions.groups(); }, defaultContext: sessions.defaultContext, groups: sessions.groups });
  const refreshAccounts = () => accounts.refresh(groups() ?? [], sessions.send, (context) => records.get(context)?.person ?? null, opener);
  const accountKey = createMemo(() => JSON.stringify(groups()?.map((g) => [g.context_id, g.org, g.plan]) ?? null));
  createEffect(on(accountKey, () => {
    if (!catalog) {
      for (const context of deskLists.keys()) if (!active(context)) { deskLists.delete(context); deskMeta.delete(context); clearWorkspacePersonalPolicy(context); }
      void refreshCatalog();
    }
    void refreshAccounts();
  }));
  // Una persona nueva recibe su organización personal después del login. Se reintenta sin otro
  // inicio de sesión hasta que identity liga el contexto y el reclamo se hace, o se agota el plazo.
  const adoption = {
    attempt: null as Promise<void> | null,
    retry() {
      this.attempt ??= (async () => {
        for (let attempt = 0; attempt < 5; attempt++) {
          await sessions.refresh();
          // Sin sesión (un cierre de sesión también emite `danil-connect`) no hay nada que reclamar.
          if (!groups()?.length) return;
          await refreshAccounts();
          if (!(await accounts.hasAdoptionCandidates())) break;
          await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
        }
      })().finally(() => { adoption.attempt = null; });
      return this.attempt;
    },
  };
  let adoptionStarted = false;
  // Con `engine_adoption_v1` (y la sesión en el motor) el reintento lo hace el motor.
  let engineAdopts = false;
  createEffect(() => {
    if (adoptionStarted || !groups()?.length) return;
    adoptionStarted = true;
    void adoption.retry();
  });
  const records = new Map<string, { org: string; person: string | null; orgType: string | null; orgRole: string | null; asking: boolean; checked: boolean; sync: ReturnType<typeof createAddedSync> }>();
  const known = new Set<string>();
  /** Lo agregado que se vio de cada contexto: una sesión vencida no puede releerlo y conserva sus cuadros. */
  const lastAdded = new Map<string, ReadonlySet<string>>();
  const active = (id: string) => groups()?.find((g) => g.context_id === id);
  const store = prefsAddedStore(() => leerPref<unknown>(ADDED_KEY, {}), (all) => escribirPref(ADDED_KEY, all));
  const ensure = (g: ContextGroup) => {
    // Un registro es de su organización: si el contexto cambiara de organización, nace otro (los agregados no se mezclan).
    const existing = records.get(g.context_id)?.org === g.org ? records.get(g.context_id) : undefined;
    if (existing?.person || existing?.asking) return;
    if (!existing && g.workspaces === "later") setLaterContext(g.context_id);
    const record = existing ?? { org: g.org, person: null as string | null, orgType: null as string | null, orgRole: null as string | null, asking: false, checked: false, sync: null as unknown as ReturnType<typeof createAddedSync> };
    if (!existing) record.sync = createAddedSync({
      seed: g.workspaces === "later" ? "explicit" : "rail",
      transport: sessionAddedTransport((method, path, body) => sessions.send(g.context_id, method, path, body), () => record.person, g.org),
      store, deferred: () => deferredSessionContext(!!catalog)(g.context_id), owner: (id) => ownerOf(id),
      scope: () => record.person && active(g.context_id) && !sessions.emptyReason(g.context_id) ? { person: record.person, organization: g.org } : null,
      available: () => sessions.emptyReason(g.context_id) ? [] : active(g.context_id) ? availableFor(g.context_id) : null,
      shown: () => sessionSeedInputs(active(g.context_id), availableFor(g.context_id), new Set([...leerPref<string[]>("workspaces.order", []), ...shown()]), hidden()).shown,
      hidden: () => sessionSeedInputs(active(g.context_id), availableFor(g.context_id), new Set(), hidden()).hidden,
      onSeeded, onChange: changed,
    });
    records.set(g.context_id, record);
    record.asking = true;
    void sendIdentityMe(sessions.send, g.context_id).then((r) => {
      const body = r.body as { id?: unknown; organizations?: unknown } | null;
      const id = body?.id;
      if (r.status === 200 && typeof id === "string" && active(g.context_id)) {
        record.person = id;
        const orgs = Array.isArray(body?.organizations) ? body.organizations : [];
        const match = orgs.find((item) => item && typeof item === "object" && (item as { id?: unknown }).id === g.org) as { type?: unknown; role?: unknown } | undefined;
        if (typeof match?.type === "string" && match.type) record.orgType = match.type;
        if (typeof match?.role === "string" && match.role) record.orgRole = match.role;
        // La lectura de agregados la lanza `syncKey` cuando ya hay persona y catálogo: sin catálogo no sirve y repetiría el GET.
        changed();
      }
    }).catch(() => {}).finally(() => {
      record.asking = false;
      if (!record.checked) {
        record.checked = true;
        if (!record.person) changed();
      }
    });
  };
  const ownerOf = (id: string) => (groups() ?? []).find((g) => availableFor(g.context_id)?.some((w) => w.id === id))?.org ?? null;
  const rows = createMemo(() => {
    revision();
    for (const id of accounts.known()) known.add(id);
    const live = groups()?.map((g): SessionRailGroup => {
    const empty_reason = sessions.emptyReason(g.context_id);
    // Una sesión vencida conserva sus cuadros: el grupo se queda con su aviso «Vuelve a entrar».
    const available = empty_reason && empty_reason !== "session_expired" ? [] : availableFor(g.context_id);
    for (const w of available ?? []) known.add(w.id);
    const record = records.get(g.context_id);
    const added = record?.sync.added() ?? null;
    if (added) lastAdded.set(g.context_id, added);
    const free = accounts.free(g.context_id);
    const availableSettled = available !== null || (catalog ? (catalog.settled?.() ?? false) : deskLoaded.has(g.context_id));
    const addedSettled = added !== null || Boolean(empty_reason) || Boolean(record?.checked && (!record.person || record.sync.settled()));
    return {
      ...g,
      ...(!g.role && record?.orgRole ? { role: record.orgRole } : {}),
      ...(record?.orgType ? { org_type: record.orgType } : {}),
      available,
      free: free && !accounts.known().includes(free.id) ? free : undefined,
      empty_reason,
      added: added ?? (empty_reason === "session_expired" ? lastAdded.get(g.context_id) ?? null : null),
      person: record?.person ?? null,
      settled: Boolean(empty_reason) || (availableSettled && (available === null || addedSettled)),
      ...(catalog ? {} : keptFields(memory.value(), g, record?.person ?? null)),
    };
    }) ?? null;
    return live && !catalog ? [...live, ...offlineGroups(memory.value(), live)] : live;
  });
  if (!catalog) createEffect(() => { const value = rows(); if (value) memory.update((known) => rememberGroups(known, value)); });
  const recover = (context: string) => recoverOffline(context, { rows, refresh: sessions.refresh, select: (via, org) => selectOrganizationWithContext(sessions.send, via, org) });
  createEffect(() => {
    for (const g of groups() ?? []) ensure(g);
  });
  const syncKey = createMemo(() => sessionSyncKey(rows() ?? []));
  // Abrir un workspace de otra organización la vuelve la que se está viendo: sus agregados se leen entonces.
  if (catalog) createEffect(on(activeWorkspaceContext, (context) => { if (context) { changed(); void records.get(context)?.sync.sync(); } }, { defer: true }));
  createEffect(on(syncKey, () => {
    for (const g of rows() ?? []) if (g.available && g.person) void records.get(g.context_id)?.sync.sync();
  }));
  if (catalog) onWindowReturn(createSessionReturn(async () => { await sessions.refresh(); await catalog.refresh(); }), { now: true });
  if (capabilities().nativeWindow) {
    void hydrateDeskAccountCapabilities(sessions.send, () => sessions.defaultContext() ?? groups()?.[0]?.context_id ?? null, () => (groups() ?? []).map((g) => g.context_id));
    // Las peticiones de la CLI (`account.request`); al arrancar se drenan las que llegaron antes.
    void sessions.refresh().then(() => requests.pump());
    void listen("danil-connect", () => { void adoption.retry(); }).catch(() => {});
    // Un login de `danil login` llega del motor; los oyentes de la sesión escuchan `danil-connect`.
    void bridgePersonSession().catch(() => {});
    void listen("account.request", () => void requests.pump()).catch(() => {});
    // Lo que el motor liga después, en segundo plano, llega al mismo aviso.
    void engineFeatures().then((f) => {
      if (!engineOwnsAdoption(f)) return;
      engineAdopts = true;
      void onEngineAdoption(listen, (a) => {
        const group = groups()?.find((g) => g.org === a.org);
        const report = engineAdoptionReport(a, group?.context_id, group?.org_name ?? null);
        if (report?.adopted.length) handAdoptionReport(report);
      }).catch(() => {});
    });
    const refreshed = createSessionReturn(refreshAccounts); window.addEventListener("harness:machines", refreshed);
    onWindowReturn(createSessionReturn(async () => { await sessions.refresh(); refreshed(); await refreshCatalog(); }));
  }
  async function ensureLocal(context: string, id: string, options?: { strict?: boolean; entry?: DeskCatalogEntry }): Promise<"present" | "created" | "skipped"> {
    if (!capabilities().nativeWindow) return "skipped";
    const group = active(context);
    if (!group) return "skipped";
    if (accounts.available(group.org).some((w) => w.id === id)) return "present";
    if (accounts.sealedElsewhere(group.org).some((w) => w.id === id)) return "skipped";
    const key = `${context}\0${id}`;
    const running = materializing.get(key);
    if (running) return running;
    const task = (async (): Promise<"present" | "created" | "skipped"> => {
      let entry = options?.entry ?? deskMeta.get(context)?.get(id) ?? null;
      if (!entry) {
        const items = await workspaceCatalog(sessions.send, context).catch(() => []);
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          const candidate = toDeskCatalogEntry(item as Workspace, group.org);
          if (candidate?.id === id) { entry = candidate; break; }
        }
      }
      if (!entry) return "skipped";
      setWorkspacePersonalPolicy(context, id, entry.allowsPersonal);
      if (!entry.allowsPersonal) return "skipped";
      try {
        await accounts.materialize(group.org, entry.accountId, id, entry.name);
      } catch (error) {
        const detail = (error as { detail?: unknown } | null)?.detail;
        if (options?.strict && entry.personalOnly && detail !== "account_conflict" && detail !== "workspace_exists") throw error;
        return "skipped";
      }
      await refreshAccounts();
      return "created";
    })().finally(() => { materializing.delete(key); });
    materializing.set(key, task);
    return task;
  }
  async function addAdmitted(asked: string, id: string) {
    // Cada agregado viaja con el contexto de la organización del workspace, no con el de la que se está viendo.
    const context = addRoute(rows() ?? [], asked, id) ?? (isOfflineContext(asked) ? await recover(asked) : asked);
    if (!context) throw { detail: "session_not_in_set" };
    for (let attempt = 0; attempt < 40 && !records.get(context)?.person; attempt++) {
      if (!active(context) && attempt % 5 === 0) await sessions.refresh();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    const record = records.get(context);
    if (!active(context) || !record?.person) throw { detail: "session_not_in_set" };
    await ensureLocal(context, id, { strict: true });
    // Sin alcance (sin persona o sin sesión) el agregado no entra a la cola: se dice, no se abre como si se hubiera guardado.
    if (!record.sync.add(id)) throw { detail: "workspace_add_refused", code: record.sync.refused().find((r) => r.id === id)?.code ?? "no_scope" };
    await record.sync.sync();
    const refused = record.sync.refused().find((r) => r.id === id);
    if (refused) throw { detail: "workspace_add_refused", code: refused.code };
    await catalog?.refresh();
  }
  return {
    adoptionReport: () => accounts.adoptionReport() ?? handedReport(), clearAdoptionReport: () => { accounts.clearAdoptionReport(); handAdoptionReport(null); },
    retryAdoption: () => { if (engineAdopts) return void retryEngineAdoption(invoke); accounts.clearAdoptionUnavailable(); void adoption.retry(); },
    adoptionProgress: accounts.adoptionProgress, personalOutcome: accounts.personalOutcome, sealedElsewhere: (org: string) => (revision(), accounts.sealedElsewhere(org)), hasAdoptionCandidates: accounts.hasAdoptionCandidates,
    organizationNotice, clearOrganizationNotice: () => setOrganizationNotice(false), notifyOrganization: () => { setOrganizationNotice(true); setMenuNotice(true); },
    sessions, groups: rows, known, menuNotice, acknowledgeNotice: () => setMenuNotice(false), emptyReason: () => (revision(), sessions.emptyReason()), removed: () => (revision(), sessions.removed()), laterContext, acknowledgeLater: () => setLaterContext(null), ready: () => (revision(), sessions.ready()), connected: () => (revision(), sessions.connected()),
    materializeFree: async (context: string) => {
      const group = active(context);
      if (!group) throw { detail: "no_session" };
      const id = await accounts.create(group, refreshAccounts);
      if (!active(context)) throw { detail: "no_session" };
      await addAdmitted(context, id);
      return id;
    },
    ensureLocal: (context: string, id: string) => ensureLocal(context, id),
    addAdmitted,
    addFromHarness: async (target: WorkspaceAddLink) => {
      await sessions.refresh();
      const matches = (groups() ?? []).filter((g) => g.org === target.organization
        && (!target.person || sessions.families().find((f) => f.family === g.family)?.sub === target.person));
      if (matches.length !== 1) return null;
      const group = matches[0];
      const context = group.context_id;
      const rows = await workspaceCatalog(sessions.send, context);
      const row = rows.find((item) => item !== null && typeof item === "object" && "org" in item && item.org === group.org && "id" in item && String(item.id) === target.accountId) as Workspace | undefined;
      const id = row?.engine_workspace_id;
      if (typeof id !== "string" || !id || (target.workspace && target.workspace !== id)) return null;
      const entry = toDeskCatalogEntry(row, group.org) ?? undefined;
      await ensureLocal(context, id, { strict: true, entry });
      await addAdmitted(context, id);
      await refreshContext(context);
      return { id, context };
    },
    recover,
    /** Quitar un cuadro sin conexión recupera antes la sesión de su organización. */
    remove: async (asked: string, id: string) => {
      const context = isOfflineContext(asked) ? await recover(asked) : asked;
      for (let attempt = 0; context && attempt < 40 && !records.get(context)?.person; attempt++) await new Promise((resolve) => setTimeout(resolve, 150));
      const record = context ? records.get(context) : undefined;
      if (!context || !active(context) || !record?.person) throw { detail: "session_not_in_set" };
      record.sync.remove(id);
      await record.sync.sync();
    },
    revoke: capabilities().revokeWorkspaceAccess,
    refreshContext,
    refresh: () => { void refreshAccounts(); void refreshCatalog(); },
  };
}

/** Carga en diferido los adaptadores de cuenta de Desk e invalida la caché negativa de logotipos del riel. */
export function hydrateDeskAccountCapabilities(
  send: Parameters<typeof import("../../../session/src/workspace-assets.ts").deskEdgeWorkspaceAssets>[0], defaultContext: () => string | null, allContexts: () => string[],
  load: () => Promise<readonly [typeof import("../../../session/src/workspace-assets.ts"), typeof import("../../../session/src/workspace-projects.ts"), { invalidateWorkspaceLogo: () => void }]> = () => Promise.all([import("../../../session/src/workspace-assets.ts"), import("../../../session/src/workspace-projects.ts"), import("./logo-src.ts")] as const),
): Promise<void> {
  if (capabilities().accountAssets && capabilities().accountProjects) return Promise.resolve();
  return load().then(([a, p, logo]) => { if (capabilities().accountAssets && capabilities().accountProjects) return; setCapabilities({ ...capabilities(), accountAssets: capabilities().accountAssets ?? a.deskEdgeWorkspaceAssets(send), accountProjects: capabilities().accountProjects ?? p.deskEdgeWorkspaceProjects(send, defaultContext, allContexts) }); logo.invalidateWorkspaceLogo(); }).catch(() => {});
}
