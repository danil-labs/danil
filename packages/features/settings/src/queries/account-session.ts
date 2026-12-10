import { createEffect, createMemo, createResource, createSignal, on, onCleanup } from "solid-js";
import { capabilities } from "../../../../host/src/platform";
import {
  type AccountOrganization,
  resolveAccountPlan,
} from "../model/account-plan";
import type { SesionesDeAjustes } from "../model/sessions-port";
import type { SettingsFallbackAccount } from "../model/settings-workspaces";

type OrgSnapshot = {
  items: readonly AccountOrganization[];
  active: string | null;
};

/**
 * Fuente unificada de sesión y organización para Configuración (selector del encabezado y bloque Plan).
 * Combina el riel de sesiones (`groups`), `groupAccount` (Web), `organizations` (Desk/Web)
 * y `webRailCatalog` (Web) en una sola tubería reactiva.
 */
export function createAccountSessionContext(options: {
  sesiones: SesionesDeAjustes;
  workspace: () => string | null;
  context: () => string | null;
  /** Cuando devuelve `false`, pospone la suscripción a `capabilities().organizations()`. */
  loadOrganizations?: () => boolean;
}) {
  const [orgs, setOrgs] = createSignal<OrgSnapshot | null>(null);

  const [webGroup] = createResource(
    () => (!capabilities().nativeWindow ? capabilities().groupAccount : undefined),
    async (source) => {
      if (!source) return null;
      try {
        return await source.current();
      } catch {
        return null;
      }
    },
  );

  const railGroups = () => options.sesiones.sessionRailState()?.groups() ?? null;
  const catalogOrganizations = () => capabilities().webRailCatalog?.organizations?.() ?? null;

  const target = createMemo(() =>
    resolveAccountPlan({
      workspace: options.workspace(),
      context: options.context(),
      groups: railGroups(),
      webGroup: webGroup() ?? null,
      organizations: orgs()?.items ?? null,
      activeOrganizationId: orgs()?.active ?? null,
      catalogOrganizations: catalogOrganizations(),
    }),
  );

  const needsOrganizations = createMemo(() =>
    options.loadOrganizations ? options.loadOrganizations() : !(target()?.role && target()?.plan),
  );

  let started = false;
  let closed = false;
  let unsubscribe: (() => void) | undefined;

  createEffect(
    on(needsOrganizations, (needed) => {
      if (!needed || started || closed) return;
      started = true;
      void (async () => {
        try {
          const selection = await capabilities().organizations?.();
          if (!selection || closed) return;
          const sync = () => {
            const state = selection.state();
            if (state.kind === "ready" && !state.busy) {
              setOrgs({ items: state.items, active: state.active });
            } else {
              setOrgs(null);
            }
          };
          unsubscribe = selection.subscribe(sync);
          sync();
          if (selection.state().kind !== "ready") await selection.load();
        } catch {
          // Sin organizaciones disponibles: los consumidores resuelven con el resto de las fuentes.
        }
      })();
    }),
  );

  onCleanup(() => {
    closed = true;
    unsubscribe?.();
  });

  const fallbackAccount = createMemo<SettingsFallbackAccount | null>(() => {
    const current = target();
    const webCurrent = !capabilities().nativeWindow ? capabilities().webAccounts?.current : null;
    if (!current && !webCurrent) return null;
    return {
      context: options.context() ?? webGroup()?.context ?? null,
      org: current?.org ?? null,
      orgName: current?.orgName ?? null,
      plan: current?.plan ?? null,
      status: current?.status ?? null,
      personal: current?.personal ?? null,
      email: webCurrent?.email ?? null,
      name: webCurrent?.name ?? null,
    };
  });

  return {
    railGroups,
    catalogOrganizations,
    webGroup,
    organizations: orgs,
    target,
    fallbackAccount,
  };
}
