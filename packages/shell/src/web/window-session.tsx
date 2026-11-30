import { parseWorkspaceAddLink } from "../../../session/src/workspace-add-link";
import { createRoot, createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { forgetMachineNames } from '../../../session/src/known-machine-names';
import { aplicarLengua, t } from '../../../ui/src/lib/i18n';
import { setShellCacheScope } from '../../../session/src/shellCache';
import { seguirElTema } from '../../../ui/src/lib/theme';
import { Button } from '../../../ui/src/Button';
import { ToastStack } from '../../../ui/src/Toast';
import { SessionLoading } from '../../../session/src/auth/SessionLoading';
import { signInError, WorkosAuthPage } from '../../../session/src/auth/workos';
import { webWorkspacePicker } from '../../../session/src/workspace-picker';
import { webCredentialSource } from '../../../platform-client/src/credentials';
import { webEdgeWorkspaceAssets } from '../../../session/src/workspace-assets';
import { webAccountProfile } from '../../../session/src/account';
import { contextMachines, type PlatformProfile, PlatformSessionError, platformSession, platformTransport } from '../../../session/src/platform-session';
import { type CapabilitiesSnapshot, readCapabilities, supports } from '../../../session/src/service-capabilities';
import type { WebSessionDeployment } from '../../../session/src/session-config';
import { clearWebCaches, retryWait, sessionExit, workspaceCache } from '../../../session/src/session-wait';
import { UpdateNotice } from '../../../session/src/UpdateNotice';
import { mountWindow } from './window';
import '../../../ui/src/phrases';
import { organizationMachine, windowBilling } from '../../../session/src/window-billing';
import { webSessionCommands, type WebSessionStatus } from '../../../session/src/web-session-contexts';
import { webRailCatalog } from '../../../session/src/web-rail-catalog';
import { windowActiveContext } from '../../../session/src/window-active-context';
import { isWorkosOrganizationId, readLastLoginOrg, readLastWorkspace, requestedWorkspaceFromSearch, writeLastLoginOrg } from '../../../session/src/last-workspace';
import { freeModelScope } from '../../../session/src/free-model-policy';
import { freeRouterEngine, freeRouterWebEdge } from '../../../features/settings/src/queries/free-router-adapters';
import { setFreeRouterHost, signOutPlatform } from '../../../features/settings/src/queries/free-router-session';
import { sessionRailState } from '../shell';
import { platformFetch, setEdgeContext } from '../../../platform-client/src/client';
import { isEmbedHost, startEmbedPopupLogin } from '../../../platform-client/src/embed-auth';
import { contextMachinesQuery } from '../../../features/machines/src/queries/machines-query';

declare const __DANIL_WEB_RELAY_ORIGINS__: string[];
const FIRST_RETRY_MS = 1000;
const POLL_MS = 30_000;
/** Identity puede no contestar aún al primer montaje; la ventana monta en cuanto da el conjunto. */
const FIRST_MOUNT_ATTEMPTS = 8;
const FIRST_MOUNT_TRANSIENT = [403, 404, 503];

/**
 * La ventana web con varias sesiones a la vez (plan web varias sesiones, W1–W4 y W6): el conjunto de
 * la cookie da una sesión por (correo, organización) y cada workspace del riel abre con la suya. Abrir
 * un workspace es un cambio en el cliente: no hay `organizations/select` ni `workspaces/select`, y la
 * página no recarga. Un error de un contexto se queda en su grupo; solo la cookie muerta cierra todo.
 */
export function startWindow(options: WebSessionDeployment, root: HTMLElement) {
  return createRoot(dispose => {
    aplicarLengua();
    seguirElTema();
    let lifetime = new AbortController();
    const request: typeof fetch = (input, init = {}) => lifetime.signal.aborted ? Promise.reject(new DOMException('The page was closed', 'AbortError')) : platformFetch(input, { ...init, signal: init.signal ? AbortSignal.any([init.signal, lifetime.signal]) : lifetime.signal });
    // El eco de la organización se comprueba con el conjunto de la cookie (M2 del dictamen de seguridad).
    const api = platformSession(options, request, context => sessions.scopeOf(context)?.org ?? null);
    const raw = platformTransport(options, request);
    const [caps, setCaps] = createSignal<CapabilitiesSnapshot | null>(null);
    const [error, setError] = createSignal('');
    const [preparing, setPreparing] = createSignal(false);
    const [signedOut, setSignedOut] = createSignal(false);
    const [identified, setIdentified] = createSignal(false);
    const [reauthFailed, setReauthFailed] = createSignal(false);
    const [embedAuthError, setEmbedAuthError] = createSignal('');
    const [embedSigningIn, setEmbedSigningIn] = createSignal(false);
    const returnError = signInError(window.location.search);
    if (returnError) writeLastLoginOrg(null);
    let windowApp: ReturnType<typeof mountWindow> | undefined;
    let unsubscribePicker: (() => void) | undefined;
    let disposeGate: (() => void) | undefined;
    let cache: ReturnType<typeof workspaceCache> | undefined;
    let stopped = false;
    let mounted = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = FIRST_RETRY_MS;
    const home = new URL(import.meta.env.BASE_URL, window.location.origin).href;
    const returnSearch = new URLSearchParams(window.location.search);
    let harnessWorkspace = parseWorkspaceAddLink(returnSearch);
    const loginReturn = new URL(home);
    if (harnessWorkspace) {
      for (const key of ["add_workspace", "org", "workspace", "account"]) {
        const value = returnSearch.get(key);
        if (value) loginReturn.searchParams.set(key, value);
      }
    }
    const permits = (name: string) => supports(caps(), name);
    const gone = () => stopped || signedOut() || exit.leaving();
    const sessions = webSessionCommands(raw, { expired: () => expired() });
    const active = windowActiveContext(sessions, {
      preferred: () => requestedWorkspaceFromSearch(window.location.search) ?? readLastWorkspace(),
    });
    // Las fuentes que llaman directo a `platformFetch` llevan el mismo contexto que `active.scoped`.
    setEdgeContext(options.origin, () => active.current()?.context ?? null);
    const rail = webRailCatalog(sessions);
    /** La lista de máquinas de cada contexto, compartida por la facturación, la ventana y sus pantallas. */
    const machines = contextMachinesQuery(context => contextMachines(`${options.origin}/v1`, raw, __DANIL_WEB_RELAY_ORIGINS__, context));
    /** Un 401 sin contexto propio es la cookie muerta; uno con `X-Danil-Session` es de ese contexto. */
    const guarded = (send: typeof raw.call): typeof raw.call => async (path, init) => {
      try { return await send(path, init); }
      catch (cause) {
        if (cause instanceof PlatformSessionError && cause.status === 401 && !new Headers(init?.headers).has('X-Danil-Session')) expired();
        throw cause;
      }
    };
    /** Una escritura de identity o workspaces cambia el conjunto, el catálogo o la persona: las lecturas compartidas se olvidan. */
    const invalidating = (send: typeof raw.mutation): typeof raw.mutation => (path, init) => {
      if (!/^\/?(identity|workspaces)(\/|\?|$)/.test(path)) return send(path, init);
      sessions.invalidate();
      return send(path, init).finally(sessions.invalidate);
    };
    const plain = { call: guarded(raw.call), mutation: guarded(invalidating(raw.mutation)) };
    const transport = active.scoped(plain);
    const runEmbedLogin = (e?: MouseEvent, organizationId?: string) => {
      e?.preventDefault();
      if (embedSigningIn()) return;
      setEmbedSigningIn(true);
      setEmbedAuthError('');
      void startEmbedPopupLogin(options.origin, { ...(organizationId ? { organizationId } : {}), prompt: 'login' })
        .then(() => {
          setEmbedSigningIn(false);
          if (stopped) return;
          if (lifetime.signal.aborted) lifetime = new AbortController();
          mounted = false;
          embedOrgsSynced = false;
          setSignedOut(false);
          setPreparing(false);
          setError('');
          attempts = 0;
          wait = FIRST_RETRY_MS;
          sessions.invalidate();
          void load();
        })
        .catch(() => {
          setEmbedSigningIn(false);
          setEmbedAuthError('callback_failed');
        });
    };
    function gate() {
      unsubscribePicker?.();
      unsubscribePicker = undefined;
      windowApp?.close();
      windowApp = undefined;
      disposeGate?.();
      root.replaceChildren();
      const loginOrg = () => {
        if (returnError) return null;
        const fromLink = returnSearch.get('org');
        return isWorkosOrganizationId(fromLink) ? fromLink : readLastLoginOrg();
      };
      const embed = isEmbedHost();
      disposeGate = render(() => <Show when={identified() && !signedOut() && !preparing()} fallback={<><ToastStack><UpdateNotice /></ToastStack><Show when={signedOut() || returnError} fallback={<SessionLoading onSignOut={preparing() ? () => void exit.leave() : undefined} />}><WorkosAuthPage loginUrl={api.loginUrl(loginReturn.href, loginOrg() ?? undefined)} onLogin={embed ? (e) => runEmbedLogin(e, loginOrg() ?? undefined) : undefined} otherOrgUrl={loginOrg() ? api.loginUrl(loginReturn.href) : undefined} onOtherOrg={embed ? (e) => { writeLastLoginOrg(null); runEmbedLogin(e); } : () => writeLastLoginOrg(null)} error={returnError || embedAuthError()} /></Show></>}><main class="flex h-full flex-col gap-4 overflow-y-auto bg-bg p-10 text-neutral-950" data-web-gate="">
        <ToastStack><UpdateNotice /></ToastStack>
        <h1 class="m-0 font-display text-lead font-bold">{t('common.brand_name')}</h1>
        <Show when={error()}><p role="alert">{t(error())}</p><Button onClick={() => void load()}>{t('web.computers.retry')}</Button></Show>
        <Button variant="ghost" data-web-sign-out="" onClick={() => void exit.leave()}>{t('web.platform.sign_out')}</Button>
      </main></Show>, root);
    }
    function expired() {
      if (stopped || signedOut()) return;
      stopServices();
      if (cache) cache.clear();
      else clearWebCaches(localStorage);
      setSignedOut(true);
      setPreparing(false);
      setError('');
      setIdentified(true);
      gate();
    }
    function later(delay = wait) {
      clearTimeout(timer);
      if (gone()) return;
      timer = setTimeout(() => void (mounted ? refresh() : load()), delay);
      wait = Math.min(wait * 2, POLL_MS);
    }
    async function refresh() {
      if (gone()) return;
      let ready = false;
      try {
        setCaps(await readCapabilities(plain));
        if (!gone()) [ready] = await Promise.all([windowApp?.refresh() ?? false, rail.refresh()]);
      } catch (cause) { wait = retryWait(cause, wait); }
      finally { later(ready ? POLL_MS : wait); }
    }
    const exit = sessionExit({
      closed: () => stopped || signedOut(), cancel: () => clearTimeout(timer), logout: async () => { await signOutPlatform().catch(() => {}); await api.logout(); }, signedOut: () => { forgetMachineNames(); writeLastLoginOrg(null); expired(); },
      unavailable: () => { if (!gone()) { setPreparing(false); setError('web.platform.unavailable'); gate(); } },
    });
    /** La persona según `me` con el contexto de su organización personal (nunca el de por omisión). */
    async function person(status: WebSessionStatus): Promise<PlatformProfile> {
      const first = active.current();
      const family = status.sessions.find(f => f.sub === first?.sub) ?? status.sessions[0];
      const reply = first ? await sessions.handle('danil_edge_fetch', { method: 'GET', path: '/v1/identity/me', context: first.context }).catch(() => null) as { status: number; body?: { name?: unknown; email?: unknown } } | null : null;
      const body = reply?.status === 200 ? reply.body : null;
      return { id: family.sub, name: typeof body?.name === 'string' ? body.name : family.email ?? '', email: typeof body?.email === 'string' ? body.email : family.email, workspace: null, organizations: active.groups(status).filter(g => g.sub === family.sub).map(g => ({ id: g.org, name: g.name, type: g.personal ? 'personal' : null })), active_organization_id: first?.org ?? null };
    }
    let embedOrgsSynced = false;
    async function syncEmbedOrganizations(status: WebSessionStatus): Promise<WebSessionStatus> {
      if (!isEmbedHost() || embedOrgsSynced || !status.sessions.length) return status;
      embedOrgsSynced = true;
      const primary = status.sessions[0]!;
      const existing = new Set(status.sessions.flatMap(f => f.contexts.map(c => c.org)));
      const orgsRes = await plain.call('identity/organizations').catch(() => null);
      if (!orgsRes) return status;
      const orgsBody = (await orgsRes.json().catch(() => null)) as { items?: Array<{ id?: unknown; status?: unknown }> } | null;
      const missing = (Array.isArray(orgsBody?.items) ? orgsBody.items : []).flatMap(o => {
        const id = typeof o?.id === 'string' && /^org_[A-Za-z0-9]+$/.test(o.id) ? o.id : null;
        const st = typeof o?.status === 'string' ? o.status.trim().toLowerCase() : '';
        if (!id || existing.has(id) || st === 'blocked' || st === 'suspended' || st === 'terminated') return [];
        return [id];
      });
      if (!missing.length) return status;
      const results = await Promise.allSettled(
        missing.map(organization =>
          plain.mutation('identity/contexts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({ organization, session_id: primary.family }),
          }),
        ),
      );
      if (!results.some(r => r.status === 'fulfilled')) return status;
      sessions.invalidate();
      return (await sessions.handle('danil_session_status')) as WebSessionStatus;
    }
    async function load() {
      if (gone() || mounted) return;
      setError('');
      try {
        let [status, capabilities] = await Promise.all([sessions.handle('danil_session_status') as Promise<WebSessionStatus>, readCapabilities(plain).catch(() => caps())]);
        if (gone() || status.state !== 'connected') return;
        status = await syncEmbedOrganizations(status);
        if (gone() || status.state !== 'connected') return;
        setCaps(capabilities);
        if (!status.sessions.length) throw new PlatformSessionError(503, null);
        mount(await person(status));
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
      setPreparing(false);
      setIdentified(true);
      const activeOrg = active.current();
      if (activeOrg && !activeOrg.personal) writeLastLoginOrg(activeOrg.org);
      else {
        const storedOrg = readLastLoginOrg();
        if (storedOrg && !active.groups().some((g) => !g.personal && g.org === storedOrg)) writeLastLoginOrg(null);
      }
      cache = workspaceCache(localStorage, profile.id, 'contexts');
      setShellCacheScope({ mine: () => false, prefer: null });
      disposeGate?.();
      disposeGate = undefined;
      const picker = webWorkspacePicker(plain, {
        // Plan, rol y estado de los grupos de sesión ya leídos: el picker no repite `identity/sessions`.
        details: (session, org) => sessionRailState()?.groups()?.find((g) => g.family === session && g.org === org),
        store: window.sessionStorage,
        takeHarnessWorkspace: () => { const link = harnessWorkspace; harnessWorkspace = null; return link; },
        signIn: organization => {
          if (isEmbedHost()) { runEmbedLogin(undefined, organization); return; }
          window.location.assign(api.loginUrl(loginReturn.href, organization, undefined, "add"));
        },
        connect: () => {
          if (isEmbedHost()) {
            return startEmbedPopupLogin(options.origin).then(() => {
              sessions.invalidate();
              void sessionRailState()?.sessions.refresh();
              void rail.refresh();
            });
          }
          window.location.assign(api.loginUrl(loginReturn.href, undefined, undefined, "add"));
          return new Promise<void>(() => {});
        },
      });
      unsubscribePicker = picker.subscribe(() => {
        void sessionRailState()?.sessions.refresh();
        void rail.refresh();
      });
      const organizations = active.organizations(() => sessions.handle('danil_session_status'));
      setFreeRouterHost({ edge: freeRouterWebEdge(transport), engine: policy => freeRouterEngine(policy ? freeModelScope(policy) : undefined),
        identity: active.freeRouterIdentity(rail.accountOf) });
      const billing = windowBilling(active.scoped(plain, active.of(profile.active_organization_id, profile.id)), profile, organizations, () => undefined, async (id, signal) => {
        const group = active.of(id)();
        const listed = group ? await machines(group.context).list(signal) : null;
        return listed?.kind === 'ok' ? organizationMachine(id, listed.value) : null;
      }, active.billingFor(plain, profile.id));
      const current = async () => { const group = active.current(); return group ? { context: group.context, org: group.org, name: group.name, plan: group.plan, role: group.role, personal: group.personal } : null; };
      windowApp = mountWindow({ sessions, rail, contextMachines: machines, permits, relayOrigin: __DANIL_WEB_RELAY_ORIGINS__[0], origin: options.origin, transport, assets: webEdgeWorkspaceAssets(plain, () => active.current()?.context ?? null), credentials: webCredentialSource(options.origin, transport),
        profile: webAccountProfile(transport), active,
        onUnavailable: () => { setError('web.platform.unavailable'); mounted = false; gate(); later(); },
        services: {
          webWorkspacePicker: picker,
          danilCredits: {
            readBalance: async signal => { const group = active.current(); return group ? api.creditsBalance(group.org, signal, group.context) : null; },
            scope: () => active.current()?.context ?? null,
            clearCache: () => api.clearCreditsCache(),
          },
        },
        // W4: una organización con la sesión vencida ofrece volver a entrar a esa organización.
        // Admite solo esa organización (como el «+»): un login completo reemplazaría todo el conjunto de la cookie. Solo
        // si identity exige SSO o MFA (409 organization_auth_required) el selector manda al login de esa organización.
        reauth: { needed: () => !!expiredGroup(), failed: reauthFailed, signIn: () => { const g = expiredGroup(); setReauthFailed(false); if (g) void picker.admit({ session: g.family, sub: '', email: g.email ?? '', org: g.org, organization: g.org_name ?? '', context: null, admission_required: true, catalog_state: 'listed' }, { resume: false }).catch(() => setReauthFailed(true)); } },
        billing, groupAccount: { send: api.groupAccount.send, current, legacy: () => false, contexts: () => active.groups().map(g => g.context) },
      }, { storage: cache.storage, webAccounts: {
        current: { user_id: profile.id, name: profile.name, email: typeof profile.email === 'string' ? profile.email : null, extra: false },
        others: () => [], open: () => {}, remove: async () => {}, signOut: () => void exit.leave(),
      } });
      void refresh();
    }
    const expiredGroup = () => sessionRailState()?.groups()?.find(g => g.empty_reason === 'session_expired') ?? null;
    function stopServices() { unsubscribePicker?.(); unsubscribePicker = undefined; clearTimeout(timer); lifetime.abort(); }
    const close = () => { stopped = true; stopServices(); setEdgeContext(null); windowApp?.close(); disposeGate?.(); dispose(); };
    window.addEventListener('pagehide', close, { once: true });
    gate();
    void load();
    return close;
  });
}
