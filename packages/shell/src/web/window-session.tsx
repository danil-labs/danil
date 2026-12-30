import { createEffect, createRoot, createSignal, getOwner, on, runWithOwner, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { webCredentialSource } from '../../../platform-client/src/credentials';
import { clearCsrfCache } from '../../../platform-client/src/csrf-cache';
import { webAccountProfile } from '../../../session/src/account';
import { SessionLoading } from '../../../session/src/auth/SessionLoading';
import { signInError, WorkosAuthPage } from '../../../session/src/auth/workos';
import { forgetMachineNames } from '../../../session/src/known-machine-names';
import { contextMachines, type PlatformProfile, PlatformSessionError, platformSession, platformTransport } from '../../../session/src/platform-session';
import { type CapabilitiesSnapshot, readCapabilities, supports } from '../../../session/src/service-capabilities';
import type { WebSessionDeployment } from '../../../session/src/session-config';
import { sessionEndedChannel } from '../../../session/src/session-ended';
import { clearSessionCopies, DRAFTS_KEPT_KEY } from '../../../session/src/session-storage';
import { leerPref } from '../../../session/src/prefs';
import { activeWorkspaceContext } from '../../../session/src/workspace-context';
import { saveBeforeReload } from '../../../ui/src/lib/new-version';
import { sealSessionCopies } from '../../../ui/src/lib/session-copies';
import { parseEntries } from '../../../features/chat/src/model/outbox';
import { retryWait, sessionExit, workspaceCache } from '../../../session/src/session-wait';
import { setShellCacheScope } from '../../../session/src/shellCache';
import { UpdateNotice } from '../../../session/src/UpdateNotice';
import { keepApprovalLink } from "../../../session/src/approval-link";
import { keepWorkspaceAddLink, openWorkspaceAddLink } from "../../../session/src/workspace-add-link";
import { webEdgeWorkspaceAssets } from '../../../session/src/workspace-assets';
import { webWorkspacePicker } from '../../../session/src/workspace-picker';
import { webEdgeWorkspaceProjects } from '../../../session/src/workspace-projects';
import { webWorkspaceDirectory } from '../../../session/src/workspace-directory';
import { Button } from '../../../ui/src/Button';
import { aplicarLengua, t } from '../../../ui/src/lib/i18n';
import { seguirElTema } from '../../../ui/src/lib/theme';
import { restablecerEscala } from '../../../ui/src/lib/window-zoom';
import { ToastStack } from '../../../ui/src/Toast';
import { webDanilCreditsSource } from './danil-credits-source';
import { mountWindow } from './window';
import '../../../ui/src/phrases';
import { contextMachinesQuery } from '../../../features/machines/src/queries/machines-query';
import { freeRouterEngine } from '../../../features/settings/src/queries/free-router-adapters';
import { freeRouterWebEdge } from '../../../features/settings/src/queries/free-router-web-edge';
import { loadFreeModelPolicy } from '../../../session/src/free-model-policy-load';
import { setFreeRouterHost, signOutPlatform } from '../../../features/settings/src/queries/free-router-session';
import { clearGithubAccountCache } from '../../../features/settings/src/model/github-account-cache';
import { billingHref, payingScope, reactivateHref, setBillingScope } from '../../../platform-client/src/billing-route';
import { platformFetch, setEdgeContext } from '../../../platform-client/src/client';
import { EdgeError, warmEdgeCsrf } from '../../../platform-client/src/edge';
import { freeModelScope } from '../../../session/src/free-model-policy';
import { isWorkosOrganizationId, readLastLoginOrg, readLastWorkspace, requestedWorkspaceFromSearch, writeLastLoginOrg } from '../../../session/src/last-workspace';
import { DEFAULT_RAIL_RETRY_DELAYS_MS, webRailCatalog } from '../../../session/src/web-rail-catalog';
import { mutatesSessionReads, type WebSessionStatus, webSessionCommands } from '../../../session/src/web-session-contexts';
import { windowActiveContext } from '../../../session/src/window-active-context';
import { organizationMachine, windowBilling } from '../../../session/src/window-billing';
import { sessionRailState } from '../shell/session-groups';
import { clearEngineQueries, queryClient } from '../app/query-client';
import { invalidateAfterWrite, QueryObserver } from '../../../platform-client/src/queries';

declare const __DANIL_WEB_RELAY_ORIGINS__: string[];
const FIRST_RETRY_MS = 1000;
const POLL_MS = 30_000;
/** Al volver a la pestaña, la lectura pendiente no sale antes de esto desde la anterior. */
const VISIBLE_MIN_GAP_MS = 5_000;
/** Las capacidades se releen despacio: una `degraded` al arrancar se recupera sin pedirlas en cada vuelta. */
const CAPS_REFRESH_MS = 5 * 60_000;
/** Identity puede no contestar aún al primer montaje; la ventana monta en cuanto da el conjunto. */
const FIRST_MOUNT_ATTEMPTS = 8;
const FIRST_MOUNT_TRANSIENT = [403, 404, 503];

/**
 * La ventana web (ADR danil-workspace 2026-12-06, una organización activa = un contexto): el conjunto de la
 * cookie da una sesión por (correo, organización), pero solo se cargan los datos de la activa (la última activa,
 * `default_context` del conjunto); de las demás no sale ninguna petición. Abrir un workspace de otra organización
 * la vuelve la activa (en el cliente y, con `organizations/select`, en el servidor) sin recargar. Un error de un
 * contexto se queda en su grupo; solo la cookie muerta cierra todo.
 */
export function startWindow(options: WebSessionDeployment, root: HTMLElement) {
  return createRoot(dispose => {
    const owner = getOwner();
    aplicarLengua();
    seguirElTema();
    restablecerEscala();
    const lifetime = new AbortController();
    const request: typeof fetch = (input, init = {}) => lifetime.signal.aborted ? Promise.reject(new DOMException('The page was closed', 'AbortError')) : platformFetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal });
    // El eco de la organización se comprueba con el conjunto de la cookie (M2 del dictamen de seguridad).
    const api = platformSession(options, request, context => sessions.scopeOf(context)?.org ?? null, queryClient);
    const raw = platformTransport(options, request);
    const [caps, setCaps] = createSignal<CapabilitiesSnapshot | null>(null);
    const [error, setError] = createSignal('');
    const [preparing, setPreparing] = createSignal(false);
    const [signedOut, setSignedOut] = createSignal(false);
    const [identified, setIdentified] = createSignal(false);
    const [reauthFailed, setReauthFailed] = createSignal(false);
    const returnError = signInError(window.location.search);
    if (returnError) writeLastLoginOrg(null);
    let windowApp: ReturnType<typeof mountWindow> | undefined;
    let mountedPerson: string | null = null;
    let unsubscribePicker: (() => void) | undefined;
    let disposeGate: (() => void) | undefined;
    let cache: ReturnType<typeof workspaceCache> | undefined;
    let stopped = false;
    let mounted = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = FIRST_RETRY_MS;
    /** Con la pestaña oculta no se sondea: la vuelta pendiente sale al volver a verla. */
    let waitingForVisible = false;
    let lastPoll = 0;
    /** El catálogo del riel pedido en `load`: la primera vuelta tras montar lo reutiliza en vez de pedirlo otra vez. */
    let bootRail: Promise<void> | null = null;
    const home = new URL(import.meta.env.BASE_URL, window.location.origin).href;
    let addLink = openWorkspaceAddLink();
    const keepLink = () => keepWorkspaceAddLink(addLink);
    const returnSearch = new URLSearchParams(window.location.search);
    let harnessWorkspace = addLink;
    keepApprovalLink();
    const permits = (name: string) => supports(caps(), name);
    const gone = () => stopped || signedOut() || exit.leaving();
    const sessions = webSessionCommands(raw, { expired: () => expired(), changed: (status) => replaced(status), queries: queryClient });
    let asking = false;
    /**
     * Alguien vio un 401 sin contexto: identity dice si la sesión terminó (`status` lo confirma y llama a `expired`). Un
     * solo vuelo: su propia lectura también avisa a los observadores del sondeo.
     */
    const recheck = (fresh = true) => {
      if (asking || gone()) return;
      asking = true;
      void sessions.handle('danil_session_status', { fresh }).catch(() => {}).finally(() => { asking = false; });
    };
    const tabs = sessionEndedChannel(() => recheck());
    const active = windowActiveContext(sessions, {
      preferred: () => requestedWorkspaceFromSearch(window.location.search) ?? readLastWorkspace(),
      linked: () => requestedWorkspaceFromSearch(window.location.search) !== null,
    });
    // Las fuentes que llaman directo a `platformFetch` llevan el mismo contexto que `active.scoped`.
    setEdgeContext(options.origin, () => active.current()?.context ?? null);
    // Los enlaces a `/billing` y la vuelta del pago llevan la organización y la cuenta que se están viendo.
    setBillingScope(() => { const now = active.current(); return now ? { org: now.org, account: now.sub } : null; });
    const rail = webRailCatalog(sessions, { retryDelaysMs: DEFAULT_RAIL_RETRY_DELAYS_MS, signal: lifetime.signal, isVisible: () => document.visibilityState === 'visible' });
    /** La lista de máquinas de cada contexto, compartida por la facturación, la ventana y sus pantallas. */
    const machines = contextMachinesQuery(context => contextMachines(`${options.origin}/v1`, raw, __DANIL_WEB_RELAY_ORIGINS__, context), queryClient);
    /** Un 401 sin contexto propio es la cookie muerta; uno con `X-Danil-Session` es de ese contexto. */
    const guarded = (send: typeof raw.call): typeof raw.call => async (path, init) => {
      try { return await send(path, init); }
      catch (cause) {
        if (cause instanceof PlatformSessionError && cause.status === 401 && !new Headers(init?.headers).has('X-Danil-Session')) recheck();
        throw cause;
      }
    };
    /** Una escritura invalida lo leído de su dominio; una de identity o workspaces, también el conjunto y el catálogo. */
    const invalidating = (send: typeof raw.mutation): typeof raw.mutation => (path, init) => send(path, init).finally(() => {
      invalidateAfterWrite(queryClient, path);
      if (mutatesSessionReads(path)) sessions.invalidate();
    });
    const plain = { call: guarded(raw.call), mutation: guarded(invalidating(raw.mutation)) };
    /** Las capacidades del borde en la caché de la app: el arranque y el sondeo las leen por la misma llave. */
    const capsQuery = { queryKey: ['capabilities'] as const, queryFn: () => readCapabilities(plain), staleTime: CAPS_REFRESH_MS };
    const readCaps = () => queryClient.fetchQuery(capsQuery);
    const transport = active.scoped(plain);
    function gate() {
      unsubscribePicker?.();
      unsubscribePicker = undefined;
      windowApp?.close();
      windowApp = undefined;
      disposeGate?.();
      const gateHost = document.createElement('div');
      gateHost.className = 'h-full w-full';
      root.replaceChildren(gateHost);
      const loginOrg = () => {
        if (returnError) return null;
        const fromLink = returnSearch.get('org');
        return isWorkosOrganizationId(fromLink) ? fromLink : readLastLoginOrg();
      };
      disposeGate = render(() => <Show when={identified() && !signedOut() && !preparing() && !!error()} fallback={<><ToastStack><UpdateNotice /></ToastStack><Show when={signedOut() || returnError} fallback={<SessionLoading onSignOut={preparing() ? () => void exit.leave() : undefined} />}><WorkosAuthPage loginUrl={api.loginUrl(home, loginOrg() ?? undefined)} otherOrgUrl={loginOrg() ? api.loginUrl(home) : undefined} onLogin={keepLink} onOtherOrg={() => { keepLink(); writeLastLoginOrg(null); }} error={returnError} /></Show></>}><main class="flex h-full flex-col gap-4 overflow-y-auto bg-bg p-10 text-neutral-950" data-web-gate="">
        <ToastStack><UpdateNotice /></ToastStack>
        <h1 class="m-0 font-display text-lead font-bold">{t('common.brand_name')}</h1>
        <Show when={error()}><p role="alert">{t(error())}</p><Button onClick={() => void load()}>{t('web.computers.retry')}</Button></Show>
        <Button variant="ghost" data-web-sign-out="" onClick={() => void exit.leave()}>{t('web.platform.sign_out')}</Button>
      </main></Show>, gateHost);
    }
    /** Cierra la ventana y borra sus copias, en ese orden: lo que tenía por guardar no vuelve a dejarlas. */
    function wipe(person?: string) {
      stopServices();
      clearCsrfCache(options.origin); clearGithubAccountCache(); clearEngineQueries(queryClient);
      windowApp?.close();
      windowApp = undefined;
      forgetMachineNames();
      cache?.clear();
      clearSessionCopies(person);
      tabs.announce();
      tabs.close();
    }
    /** La persona de esta ventana ya no está en la cookie y hay otra: se borra lo suyo y la página abre con quien está. */
    function replaced(status: WebSessionStatus) {
      if (!mountedPerson || gone() || !status.sessions.length || status.sessions.some((f) => f.sub === mountedPerson)) return;
      const next = person(status).id;
      const live = new Set(status.sessions.flatMap((f) => f.contexts.map((c) => c.context_id)));
      // La ventana guarda todo a nombre de quien la montó: lo que es de una cuenta que sigue pasa a ella.
      const unsent = parseEntries(leerPref('chat.outbox', [])).filter((entry) => entry.context !== null && live.has(entry.context));
      let drafts: string | null = null;
      if (live.has(activeWorkspaceContext() ?? '')) {
        saveBeforeReload();
        try { drafts = sessionStorage.getItem(DRAFTS_KEPT_KEY); } catch { /* sin almacenamiento no se guardaron */ }
      }
      stopped = true;
      sealSessionCopies(true);
      wipe(mountedPerson);
      try {
        const outbox = `danil.web.${next}.preferences.chat.outbox`;
        if (unsent.length) localStorage.setItem(outbox, JSON.stringify([...parseEntries(JSON.parse(localStorage.getItem(outbox) ?? '[]')), ...unsent]));
        if (drafts) sessionStorage.setItem(DRAFTS_KEPT_KEY, drafts);
      } catch { /* Sin almacenamiento no hay dónde pasarlos. */ }
      window.location.reload();
    }
    function expired() {
      if (stopped || signedOut()) return;
      wipe();
      setSignedOut(true);
      setPreparing(false);
      setError('');
      setIdentified(true);
      gate();
    }
    function arm(delay: number) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Armado con la pestaña visible, puede vencer ya oculta: no pide y espera a que vuelva.
        if (mounted && document.visibilityState === 'hidden') { waitingForVisible = true; return; }
        void (mounted ? refresh() : load());
      }, delay);
    }
    function later(delay = wait) {
      clearTimeout(timer);
      if (gone()) return;
      wait = Math.min(wait * 2, POLL_MS);
      if (document.visibilityState === 'hidden') { waitingForVisible = true; return; }
      arm(delay);
    }
    function onVisibility() {
      if (document.visibilityState !== 'visible' || gone()) return;
      rail.onVisible();
      // La sesión pudo terminar, o cambiar de persona, con la página oculta.
      if (mounted) recheck(false);
      if (waitingForVisible) { waitingForVisible = false; arm(Math.max(0, VISIBLE_MIN_GAP_MS - (Date.now() - lastPoll))); }
    }
    document.addEventListener('visibilitychange', onVisibility);
    async function refresh() {
      if (gone()) return;
      lastPoll = Date.now();
      let ready = false;
      try {
        // Las capacidades salen de la caché de la app (`CAPS_REFRESH_MS`); el sondeo las relee.
        if (caps() === null) setCaps(await readCaps());
        const railRead = bootRail ?? rail.refresh();
        bootRail = null;
        if (!gone()) [ready] = await Promise.all([windowApp?.refresh() ?? false, railRead]);
      } catch (cause) { wait = retryWait(cause, wait); }
      finally {
        // Asentada la ventana, el sondeo es de las consultas (`startPolling`); hasta entonces, reintentos con espera.
        if (ready) startPolling();
        else later(wait);
      }
    }
    /**
     * El sondeo de la ventana (cada `POLL_MS`): el conjunto de sesiones, el catálogo del riel, las máquinas de la
     * organización que se está viendo y, cada `CAPS_REFRESH_MS`, las capacidades. Cada uno es un `refetchInterval` sobre
     * su consulta, con la misma llave y lectura que usa la ventana, y se pausa con la pestaña oculta
     * (`refetchIntervalInBackground: false`). Una respuesta igual a la anterior (misma referencia por el reparto
     * estructural de la caché) no dispara nada; solo un cambio relee lo que depende de él.
     */
    let stopPolling: (() => void) | null = null;
    function startPolling() {
      if (stopPolling || gone()) return;
      const stops: (() => void)[] = [];
      const observe = <T,>(options: { queryKey: readonly unknown[]; queryFn: () => Promise<T>; staleTime: number }, every: number, changed: (data: T) => void) => {
        const observer = new QueryObserver(queryClient, { ...options, refetchInterval: every, refetchIntervalInBackground: false, refetchOnMount: false });
        let seen = observer.getCurrentResult().data;
        stops.push(observer.subscribe((result) => {
          if (result.fetchStatus === 'idle' && result.error instanceof EdgeError && result.error.status === 401) { recheck(); return; }
          if (result.data === undefined || result.data === seen) return;
          seen = result.data;
          changed(result.data);
        }));
        return observer;
      };
      observe(sessions.pollable.sessions, POLL_MS, () => { void sessions.handle('danil_session_status').then(() => windowApp?.refresh()).catch(() => {}); });
      observe(sessions.pollable.catalog, POLL_MS, () => { void rail.refresh(); });
      observe(capsQuery, CAPS_REFRESH_MS, setCaps);
      const viewed = () => active.current()?.context ?? null;
      const first = viewed();
      if (first) {
        const listing = observe(machines(first).pollable, POLL_MS, () => { void windowApp?.refresh(); });
        // Abrir otra organización mueve el sondeo de máquinas a la suya.
        runWithOwner(owner, () => createEffect(on(viewed, (context) => { if (context) listing.setOptions({ ...machines(context).pollable, refetchInterval: POLL_MS, refetchIntervalInBackground: false, refetchOnMount: false }); }, { defer: true })));
      }
      stopPolling = () => { for (const stop of stops.splice(0)) stop(); };
    }
    const exit = sessionExit({
      closed: () => stopped || signedOut(), cancel: () => clearTimeout(timer), logout: () => signOutPlatform(() => api.logout()), signedOut: () => { writeLastLoginOrg(null); addLink = null; returnSearch.delete('org'); expired(); },
      unavailable: () => { if (!gone()) { setPreparing(false); setError('web.platform.unavailable'); gate(); } },
    });
    /** La persona según el conjunto de sesiones: monta sin esperar `me`, que solo trae nombre y correo. */
    function person(status: WebSessionStatus): PlatformProfile {
      const first = active.current();
      const family = status.sessions.find(f => f.sub === first?.sub) ?? status.sessions[0];
      return { id: family.sub, name: family.email ?? '', email: family.email, workspace: null, organizations: active.groups(status).filter(g => g.sub === family.sub).map(g => ({ id: g.org, name: g.name, type: g.personal ? 'personal' : null })), active_organization_id: first?.org ?? null };
    }
    /** Nombre y correo según `me` con el contexto de su organización personal (nunca el de por omisión). */
    async function named(profile: PlatformProfile): Promise<Pick<PlatformProfile, 'name' | 'email'> | null> {
      const first = active.current();
      const reply = first ? await sessions.handle('danil_edge_fetch', { method: 'GET', path: '/v1/identity/me', context: first.context }).catch(() => null) as { status: number; body?: { name?: unknown; email?: unknown } } | null : null;
      const body = reply?.status === 200 ? reply.body : null;
      return body ? { name: typeof body.name === 'string' ? body.name : profile.name, email: typeof body.email === 'string' ? body.email : profile.email } : null;
    }
    async function load() {
      if (gone() || mounted) return;
      lastPoll = Date.now();
      setError('');
      try {
        // Arranque progresivo (7b.1/7b.2): estado y capacidades salen a la vez; con la sesión confirmada, el catálogo del
        // riel sale en cuanto llega el estado. Antes de confirmarla no sale nada más (una cookie muerta no paga el
        // catálogo). Ni el catálogo ni `me` bloquean el montaje: `me` llena nombre y correo después (`mount`).
        const statusP = sessions.handle('danil_session_status') as Promise<WebSessionStatus>;
        const capsP = readCaps().catch(() => caps());
        // La app se evalúa mientras la red contesta; evaluarla no monta nada (`mountApp` lo hace `mountWindow`).
        // Su fallo de trozo lo atiende `mountWindow`, que la vuelve a pedir.
        void import('../app/main').catch(() => {});
        const profileP = statusP.then(status => {
          if (status.state !== 'connected' || !status.sessions.length || gone()) return null;
          bootRail = rail.refresh();
          return person(status);
        });
        const [status, capabilities, profile] = await Promise.all([statusP, capsP, profileP]);
        if (gone() || status.state !== 'connected') return;
        setCaps(capabilities);
        if (!status.sessions.length || !profile) throw new PlatformSessionError(503, null);
        if (capabilities !== null && supports(capabilities, 'machines.session')) void warmEdgeCsrf(options.origin, raw, lifetime.signal);
        mount(profile);
      } catch (cause) {
        if (gone()) return;
        const status = cause instanceof PlatformSessionError ? cause.status : (cause as { status?: number } | null)?.status ?? 0;
        const shown = preparing() && !error();
        if (FIRST_MOUNT_TRANSIENT.includes(status) || (cause as { detail?: string } | null)?.detail === 'unavailable') {
          if (++attempts >= FIRST_MOUNT_ATTEMPTS) { setPreparing(false); setError('web.platform.unavailable'); }
          else setPreparing(true);
        } else { setPreparing(false); setError(status === 403 ? 'web.platform.denied' : 'web.platform.unavailable'); }
        setIdentified(true);
        // La carga ya pintada no se repinta en cada reintento.
        if (!(shown && preparing() && !error())) gate();
        later();
      }
    }
    function mount(profile: PlatformProfile) {
      if (gone()) return;
      mounted = true;
      // Abrir un workspace de otra organización la deja como la activa de su cuenta (identity `organizations/select`). La de la
      // cuenta principal es el `default_context` del conjunto: la siguiente carga abre esa y solo esa (ADR 2026-12-06).
      // Sin contexto la elige la cuenta principal del navegador; la de otra persona va con el suyo.
      runWithOwner(owner, () => createEffect(on(() => active.current()?.context ?? null, (context, previous) => {
        const org = active.current()?.org;
        const other = active.current()?.sub !== sessions.last()?.primary;
        if (!context || !org || !previous || context === previous || context === sessions.last()?.active_context) return;
        clearEngineQueries(queryClient); void raw.mutation('identity/organizations/select', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID(), ...(other ? { 'X-Danil-Session': context } : {}) }, body: JSON.stringify({ organization_id: org }) })
          .then(() => queryClient.invalidateQueries({ queryKey: ['identity', 'sessions', 'set'], exact: true, refetchType: 'none' }))
          .catch(() => {});
      }, { defer: true })));
      setPreparing(false);
      setIdentified(true);
      const activeOrg = active.current();
      if (activeOrg && !activeOrg.personal) writeLastLoginOrg(activeOrg.org);
      else {
        const storedOrg = readLastLoginOrg();
        if (storedOrg && !active.groups().some((g) => !g.personal && g.org === storedOrg)) writeLastLoginOrg(null);
      }
      const [account, setAccount] = createSignal({ user_id: profile.id, name: profile.name, email: typeof profile.email === 'string' ? profile.email : null, extra: false });
      mountedPerson = profile.id;
      sealSessionCopies(false);
      cache = workspaceCache(localStorage, profile.id, 'contexts');
      setShellCacheScope({ mine: () => false, prefer: null });
      const picker = webWorkspacePicker(plain, {
        // Plan, rol y estado de los grupos de sesión ya leídos: el picker no repite `identity/sessions`.
        details: (session, org) => sessionRailState()?.groups()?.find((g) => g.family === session && g.org === org),
        store: window.sessionStorage,
        takeHarnessWorkspace: () => { const link = harnessWorkspace; harnessWorkspace = null; return link; },
        // Usado, un login posterior desde esta página ya no lo repite.
        added: () => { addLink = null; }, onWorkspaceCreated: (context) => windowApp?.refreshAdmission(context),
        signIn: organization => { keepLink(); window.location.assign(api.loginUrl(home, organization, undefined, "add")); },
        connect: () => {
          keepLink();
          window.location.assign(api.loginUrl(home, undefined, undefined, "add"));
          return new Promise<void>(() => {});
        },
      });
      unsubscribePicker = picker.subscribe(() => {
        void sessionRailState()?.sessions.refresh();
        void rail.refresh();
      });
      const organizations = active.organizations(() => sessions.handle('danil_session_status'));
      const webIdentity = active.freeRouterIdentity(rail.accountOf);
      setFreeRouterHost({
        edge: freeRouterWebEdge(transport),
        policy: captured => loadFreeModelPolicy(captured, true),
        engine: policy => freeRouterEngine(policy ? freeModelScope(policy) : undefined),
        identity: async (workspace) => { if (!rail.settled() && !rail.retrying()) await rail.refresh().catch(() => {}); return webIdentity(workspace); },
      });
      const billing = windowBilling(active.scoped(plain, () => { const paid = payingScope(); return (paid?.account ? active.of(paid.org, paid.account)() : null) ?? active.of(profile.active_organization_id, profile.id)(); }), profile, organizations, () => undefined, async (id, signal) => {
        const group = active.of(id)();
        const listed = group ? await machines(group.context).list(signal) : null;
        return listed?.kind === 'ok' ? organizationMachine(id, listed.value) : null;
      }, active.billingFor(plain, profile.id), () => active.current()?.org ?? null);
      const current = async () => { const group = active.current(); return group ? { context: group.context, org: group.org, name: group.name, plan: group.plan, role: group.role, personal: group.personal } : null; };
      // Las frases de ajustes y del alta que la app pinta al montar bajan ya, en paralelo con su trozo.
      void Promise.all([import('../../../ui/src/locales/settingsPhrases'), import('../../../ui/src/locales/onboardingPhrases')]).catch(() => {});
      // El directorio de workspaces de la persona: una lectura con el contexto activo para los logos y los proyectos.
      const directory = webWorkspaceDirectory(plain, queryClient, { personOf: context => sessions.scopeOf(context)?.sub ?? null, activeContext: () => active.current()?.context ?? null });
      windowApp = mountWindow({ sessions, rail, contextMachines: machines, permits, relayOrigin: __DANIL_WEB_RELAY_ORIGINS__[0], origin: options.origin, transport, assets: webEdgeWorkspaceAssets(plain, () => active.current()?.context ?? null, {
        directory, viewing: () => active.current()?.context ?? null,
        accountOf: (ctx, ws) => rail.accountOf(ctx, ws),
        catalogWorkspaces: (ctx) => rail.workspaces(ctx),
        waitCatalog: () => (rail.settled() || rail.retrying() ? Promise.resolve() : rail.refresh()),
        onMutated: ({ context, workspace }) => { void import('../shell/logo-src').then((m) => m.invalidateWorkspaceLogo({ context, workspace })).catch(() => {}); },
      }), projects: webEdgeWorkspaceProjects(plain, () => active.current()?.context ?? null, {
        directory, queries: queryClient,
        accountOf: (ctx, ws) => rail.accountOf(ctx, ws),
        waitCatalog: () => (rail.settled() || rail.retrying() ? Promise.resolve() : rail.refresh()),
      }), credentials: webCredentialSource(options.origin, transport),
        profile: webAccountProfile(transport), active,
        onAppMounted: () => { disposeGate?.(); disposeGate = undefined; },
        onUnavailable: () => { setError('web.platform.unavailable'); mounted = false; gate(); later(); },
        services: {
          webWorkspacePicker: picker,
          danilCredits: webDanilCreditsSource({
            current: () => active.current(),
            read: (org, signal, context) => api.creditsBalance(org, signal, context),
            clearCache: () => api.clearCreditsCache(),
            onSessionChange: picker.subscribe,
            billingFor: org => (org ? reactivateHref(org) : billingHref()),
            navigate: href => window.location.assign(href),
          }),
        },
        // W4: una organización con la sesión vencida ofrece volver a entrar a esa organización.
        // Admite solo esa organización (como el «+»): un login completo reemplazaría todo el conjunto de la cookie. Solo
        // si identity exige SSO o MFA (409 organization_auth_required) el selector manda al login de esa organización.
        reauth: { needed: () => !!expiredGroup(), failed: reauthFailed, signIn: () => { const g = expiredGroup(); setReauthFailed(false); if (g) void picker.admit({ session: g.family, sub: '', email: g.email ?? '', org: g.org, organization: g.org_name ?? '', context: null, admission_required: true, catalog_state: 'listed' }, { resume: false }).catch(() => setReauthFailed(true)); } },
        billing, groupAccount: { send: api.groupAccount.send, current, legacy: () => false, contexts: () => active.groups().map(g => g.context) },
      }, { storage: cache.storage, webAccounts: {
        // Getter sobre una señal: quien lea `capabilities().webAccounts.current` ve el nombre de `me` al llegar.
        get current() { return account(); },
        others: () => [], open: () => {}, remove: async () => {}, signOut: () => void exit.leave(),
      } });
      void named(profile).then(read => { if (read && !gone()) setAccount(a => ({ ...a, name: read.name, email: typeof read.email === 'string' ? read.email : a.email })); });
      void refresh();
    }
    const expiredGroup = () => sessionRailState()?.groups()?.find(g => g.empty_reason === 'session_expired') ?? null;
    function stopServices() { stopPolling?.(); stopPolling = null; unsubscribePicker?.(); unsubscribePicker = undefined; clearTimeout(timer); waitingForVisible = false; document.removeEventListener('visibilitychange', onVisibility); setFreeRouterHost(null); lifetime.abort(); }
    const close = () => { window.removeEventListener('pagehide', onPageHide); stopped = true; tabs.close(); stopServices(); setEdgeContext(null); setBillingScope(null); windowApp?.close(); disposeGate?.(); dispose(); };
    // Al bfcache (`persisted`) la página vuelve tal cual: `window.tsx` solo suelta y reabre sus sockets.
    const onPageHide = (event: PageTransitionEvent) => { if (!event.persisted) close(); };
    window.addEventListener('pagehide', onPageHide);
    gate();
    void load();
    return close;
  });
}
