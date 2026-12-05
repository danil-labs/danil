import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { setMachineRoute } from "../../../../packages/engine-client/src/client";
import { ConexionesMenu } from "../../../../packages/features/settings/src/connections";
import {
  CHANNELS_CHANGED_EVENT,
  CONNECTIONS_TTL_MS,
  connectionsStore,
  createConnectionsStore,
} from "../../../../packages/features/settings/src/queries/connections-store";
import { setCapabilities } from "../../../../packages/host/src/platform";
import { setEdgeContext } from "../../../../packages/platform-client/src/client";

export { CHANNELS_CHANGED_EVENT, CONNECTIONS_TTL_MS, connectionsStore, createConnectionsStore, createSignal };

export type PlatformCtx = { contextId: string | null; orgId: string | null; workspaceId: string | null };

/**
 * La ventana web de verdad, sin servidor: borde configurado (`__DANIL_WEB_API__`
 * lo pone la prueba con `define`), contexto de sesión que la prueba controla y
 * el reparto del motor (`setMachineRoute`) en manos de un espía. Así las
 * llamadas que cuenta la prueba son las mismas que saldrían en producción.
 */
export function setupWebWindow(options: {
  edgeOrigin: string;
  session: () => string | null;
  route: (command: string, args?: unknown, options?: unknown) => Promise<unknown>;
}) {
  setCapabilities({ nativeWindow: false, updater: false, localSetup: false, computerStatus: true, danilAccount: false, radiant: false });
  setEdgeContext(options.edgeOrigin, options.session);
  setMachineRoute(options.route as Parameters<typeof setMachineRoute>[0]);
  connectionsStore().reset();
}

/** El menú tal cual lo monta el riel (`principal-columns.tsx`), con canales y APIs HTTP. */
export function mountConnectionsMenu(root: HTMLElement, ctx: () => PlatformCtx) {
  return render(
    () => (
      <ConexionesMenu
        triggerClass="size-8 rounded-md"
        onManage={() => {}}
        onOpenChannels={() => {}}
        onOpenConnectors={() => {}}
        platformContext={ctx}
      />
    ),
    root,
  );
}
