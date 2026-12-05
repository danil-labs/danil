import { createRoot } from "solid-js";
import { render } from "solid-js/web";
import { contextMachinesQuery } from "../../../../packages/features/machines/src/queries/machines-query";
import { anunciarRenombrado, createWorkspaces } from "../../../../packages/features/settings/src/queries/workspaces-store";
import { capabilities } from "../../../../packages/host/src/platform";
import { contextMachines, platformTransport } from "../../../../packages/session/src/platform-session";
import { webRailCatalog } from "../../../../packages/session/src/web-rail-catalog";
import { webSessionCommands } from "../../../../packages/session/src/web-session-contexts";
import { windowActiveContext } from "../../../../packages/session/src/window-active-context";
import { webEdgeWorkspaceAssets } from "../../../../packages/session/src/workspace-assets";
import { invalidateWorkspaceLogo } from "../../../../packages/shell/src/shell";
import { generacionDeLogo } from "../../../../packages/shell/src/shell/logo-src";
import { cachedOrganizationLogo, preloadOrganizationLogos, readOrganizationLogo } from "../../../../packages/shell/src/shell/organization-logo";
import { mountWindow } from "../../../../packages/shell/src/web/window";

export function bootE5Harness(options: {
  root: HTMLElement;
  origin: string;
  now: () => number;
  fetchImpl: typeof fetch;
}) {
  let machinesPermitted = true;
  const forgetCalls: (string | null)[] = [];
  let disposeRoot = () => {};
  let disposeWorkspaces = () => {};
  let workspaces!: ReturnType<typeof createWorkspaces>;

  const raw = platformTransport({ origin: options.origin, timeoutMs: 5_000 }, options.fetchImpl);
  let sessions!: ReturnType<typeof webSessionCommands>;
  const invalidating: typeof raw.mutation = (path, init) => {
    if (!/^\/?(identity|workspaces)(\/|\?|$)/.test(path)) return raw.mutation(path, init);
    sessions.invalidate();
    return raw.mutation(path, init).finally(sessions.invalidate);
  };
  const plain = { call: raw.call, mutation: invalidating };
  sessions = webSessionCommands(plain, { expired: () => {}, now: options.now });
  const active = windowActiveContext(sessions);
  const rail = webRailCatalog(sessions);
  const machines = contextMachinesQuery((context) =>
    contextMachines(`${options.origin}/v1`, plain, ["wss://connect.danil.ai"], context),
  );
  const baseAssets = webEdgeWorkspaceAssets(plain, () => active.current()?.context ?? null, {
    accountOf: (ctx, ws) => rail.accountOf(ctx, ws),
    catalogWorkspaces: (ctx) => rail.workspaces(ctx),
    waitCatalog: () => (rail.settled() ? Promise.resolve() : rail.refresh()),
    now: options.now,
    onMutated: ({ context, workspace }) => invalidateWorkspaceLogo({ context, workspace }),
  });
  const assets: typeof baseAssets = {
    ...baseAssets,
    forget(context?: string) {
      forgetCalls.push(context ?? null);
      baseAssets.forget(context);
    },
  };

  let win!: ReturnType<typeof mountWindow>;
  createRoot((dispose) => {
    disposeRoot = dispose;
    win = mountWindow(
      {
        sessions,
        rail,
        contextMachines: machines,
        permits: (name: string) => (name === "machines" ? machinesPermitted : true),
        relayOrigin: "wss://connect.danil.ai",
        origin: options.origin,
        transport: active.scoped(plain),
        assets,
        profile: {
          id: "user_1",
          name: "QA",
          email: "qa@example.test",
          workspace: null,
          organizations: [
            { id: "org_a", name: "Org A", type: null },
            { id: "org_b", name: "Org B", type: null },
          ],
          active_organization_id: "org_a",
        },
        billing: {
          account: () => ({ id: "user_1", name: "QA" }),
          returned: () => null,
        } as unknown as Parameters<typeof mountWindow>[0]["billing"],
        services: {
          webWorkspacePicker: undefined,
          danilCredits: undefined,
        },
        active,
        onUnavailable: () => {},
      },
      { storage: window.localStorage },
    );
  });

  const wsHost = document.createElement("div");
  options.root.append(wsHost);
  disposeWorkspaces = render(() => {
    workspaces = createWorkspaces();
    return null;
  }, wsHost);

  return {
    win,
    sessions,
    rail,
    assets,
    workspaces,
    forgetCalls,
    capabilities,
    generacionDeLogo,
    readOrganizationLogo,
    cachedOrganizationLogo,
    preloadOrganizationLogos,
    anunciarRenombrado,
    invalidateWorkspaceLogo,
    setMachinesPermitted(value: boolean) {
      machinesPermitted = value;
    },
    dispose() {
      disposeWorkspaces();
      win.close();
      disposeRoot();
      wsHost.remove();
    },
  };
}
