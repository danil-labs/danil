/**
 * Montaje post-sesión de la ventana web: flota, relay, router, picker de workspaces,
 * facturación, Free router y adaptadores de plataforma. Se importa perezosamente
 * desde `window-session.tsx` solo cuando la sesión está confirmada, para que quien
 * todavía no entró no descargue el runtime de máquinas ni los adaptadores de sesión.
 */
import { createSignal } from 'solid-js';
import { freeRouterEngine } from '../../../features/settings/src/queries/free-router-adapters';
import { setFreeRouterHost } from '../../../features/settings/src/queries/free-router-session';
import { freeRouterWebEdge } from '../../../features/settings/src/queries/free-router-web-edge';
import type { StorageLike } from '../../../features/machines/src/model/fleet/index.ts';
import type { MachinesQuery } from '../../../features/machines/src/queries/machines-query';
import { billingHref, payingScope, reactivateHref } from '../../../platform-client/src/billing-route';
import { webCredentialSource } from '../../../platform-client/src/credentials';
import type { EdgeTransport } from '../../../platform-client/src/edge';
import { webAccountProfile } from '../../../session/src/account';
import { freeModelScope } from '../../../session/src/free-model-policy';
import { loadFreeModelPolicy } from '../../../session/src/free-model-policy-load';
import type { PlatformProfile, platformSession } from '../../../session/src/platform-session';
import type { WebSessionDeployment } from '../../../session/src/session-config';
import type { WebSessionCommands } from '../../../session/src/web-session-contexts';
import type { webRailCatalog } from '../../../session/src/web-rail-catalog';
import type { windowActiveContext } from '../../../session/src/window-active-context';
import { organizationMachine, windowBilling } from '../../../session/src/window-billing';
import type { WorkspaceAddLink } from '../../../session/src/workspace-add-link';
import { webEdgeWorkspaceAssets } from '../../../session/src/workspace-assets';
import { webWorkspaceDirectory } from '../../../session/src/workspace-directory';
import { webWorkspacePicker } from '../../../session/src/workspace-picker';
import { webEdgeWorkspaceProjects } from '../../../session/src/workspace-projects';
import { queryClient } from '../app/query-client';
import { sessionRailState } from '../shell/session-groups';
import { webDanilCreditsSource } from './danil-credits-source';
import { mountWindow } from './window';

export type MountedAuthenticatedWindow = {
  refresh: () => Promise<boolean>;
  close: () => void;
  setAccountName: (read: Pick<PlatformProfile, 'name' | 'email'>) => void;
};

export function mountAuthenticatedWindow(deps: {
  options: WebSessionDeployment;
  relayOrigin: string;
  home: string;
  profile: PlatformProfile;
  api: ReturnType<typeof platformSession>;
  plain: EdgeTransport;
  transport: EdgeTransport;
  sessions: WebSessionCommands;
  active: ReturnType<typeof windowActiveContext>;
  rail: ReturnType<typeof webRailCatalog>;
  machines: (context: string) => MachinesQuery;
  permits: (name: string) => boolean;
  storage: StorageLike | null;
  takeHarnessWorkspace: () => WorkspaceAddLink | null;
  onAdded: () => void;
  keepLink: () => void;
  onAppMounted: () => void;
  onUnavailable: () => void;
  onSignOut: () => void;
  reauthFailed: () => boolean;
  setReauthFailed: (value: boolean) => void;
}): MountedAuthenticatedWindow {
  const {
    options, relayOrigin, home, profile, api, plain, transport, sessions, active, rail, machines,
    permits, storage, takeHarnessWorkspace, onAdded, keepLink, onAppMounted, onUnavailable,
    onSignOut, reauthFailed, setReauthFailed,
  } = deps;
  const [account, setAccount] = createSignal({
    user_id: profile.id,
    name: profile.name,
    email: typeof profile.email === 'string' ? profile.email : null,
    extra: false,
  });
  let mountedApp: ReturnType<typeof mountWindow> | undefined;
  const picker = webWorkspacePicker(plain, {
    // Plan, rol y estado de los grupos de sesión ya leídos: el picker no repite `identity/sessions`.
    details: (session, org) => sessionRailState()?.groups()?.find((g) => g.family === session && g.org === org),
    store: window.sessionStorage,
    takeHarnessWorkspace,
    // Usado, un login posterior desde esta página ya no lo repite.
    added: onAdded,
    onWorkspaceCreated: (context) => mountedApp?.refreshAdmission(context),
    signIn: organization => { keepLink(); window.location.assign(api.loginUrl(home, organization, undefined, 'add')); },
    connect: () => {
      keepLink();
      window.location.assign(api.loginUrl(home, undefined, undefined, 'add'));
      return new Promise<void>(() => {});
    },
  });
  const unsubscribePicker = picker.subscribe(() => {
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
  const billing = windowBilling(
    active.scoped(plain, () => {
      const paid = payingScope();
      return (paid?.account ? active.of(paid.org, paid.account)() : null) ?? active.of(profile.active_organization_id, profile.id)();
    }),
    profile,
    organizations,
    () => undefined,
    async (id, signal) => {
      const group = active.of(id)();
      const listed = group ? await machines(group.context).list(signal) : null;
      return listed?.kind === 'ok' ? organizationMachine(id, listed.value) : null;
    },
    active.billingFor(plain, profile.id),
    () => active.current()?.org ?? null,
  );
  const current = async () => {
    const group = active.current();
    return group ? { context: group.context, org: group.org, name: group.name, plan: group.plan, role: group.role, personal: group.personal } : null;
  };
  const expiredGroup = () => sessionRailState()?.groups()?.find(g => g.empty_reason === 'session_expired') ?? null;
  // El directorio de workspaces de la persona: una lectura con el contexto activo para los logos y los proyectos.
  const directory = webWorkspaceDirectory(plain, queryClient, {
    personOf: context => sessions.scopeOf(context)?.sub ?? null,
    activeContext: () => active.current()?.context ?? null,
  });
  const windowApp = mountWindow({
    sessions,
    rail,
    contextMachines: machines,
    permits,
    relayOrigin,
    origin: options.origin,
    transport,
    assets: webEdgeWorkspaceAssets(plain, () => active.current()?.context ?? null, {
      directory,
      viewing: () => active.current()?.context ?? null,
      accountOf: (ctx, ws) => rail.accountOf(ctx, ws),
      catalogWorkspaces: (ctx) => rail.workspaces(ctx),
      waitCatalog: () => (rail.settled() || rail.retrying() ? Promise.resolve() : rail.refresh()),
      onMutated: ({ context, workspace }) => { void import('../shell/logo-src').then((m) => m.invalidateWorkspaceLogo({ context, workspace })).catch(() => {}); },
    }),
    projects: webEdgeWorkspaceProjects(plain, () => active.current()?.context ?? null, {
      directory,
      queries: queryClient,
      accountOf: (ctx, ws) => rail.accountOf(ctx, ws),
      waitCatalog: () => (rail.settled() || rail.retrying() ? Promise.resolve() : rail.refresh()),
    }),
    credentials: webCredentialSource(options.origin, transport),
    profile: webAccountProfile(transport),
    active,
    onAppMounted,
    onUnavailable,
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
    reauth: {
      needed: () => !!expiredGroup(),
      failed: reauthFailed,
      signIn: () => {
        const g = expiredGroup();
        setReauthFailed(false);
        if (g) {
          void picker.admit(
            { session: g.family, sub: '', email: g.email ?? '', org: g.org, organization: g.org_name ?? '', context: null, admission_required: true, catalog_state: 'listed' },
            { resume: false },
          ).catch(() => setReauthFailed(true));
        }
      },
    },
    billing,
    groupAccount: { send: api.groupAccount.send, current, legacy: () => false, contexts: () => active.groups().map(g => g.context) },
  }, {
    storage,
    webAccounts: {
      // Getter sobre una señal: quien lea `capabilities().webAccounts.current` ve el nombre de `me` al llegar.
      get current() { return account(); },
      others: () => [],
      open: () => {},
      remove: async () => {},
      signOut: onSignOut,
    },
  });
  mountedApp = windowApp;

  let closed = false;
  return {
    refresh: () => windowApp.refresh(),
    close: () => {
      if (closed) return;
      closed = true;
      unsubscribePicker();
      setFreeRouterHost(null);
      windowApp.close();
    },
    setAccountName: (read) => setAccount(a => ({ ...a, name: read.name, email: typeof read.email === 'string' ? read.email : a.email })),
  };
}
