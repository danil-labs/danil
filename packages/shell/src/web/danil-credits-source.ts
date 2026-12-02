import type { DanilCreditsSource } from "../../../features/chat/src/model/danil-credits.ts";
import { onConfirmedWorkspaceSelection } from "../../../session/src/workspace-context.ts";

/**
 * La fuente de Danil Credits de la ventana web: el saldo de la organización activa, su invalidación al cambiar de
 * workspace, organización o sesión, y «Agregar créditos» hacia la facturación de esa organización.
 */
export function webDanilCreditsSource(deps: {
  current: () => { org: string; context: string } | null;
  read: (org: string, signal: AbortSignal, context: string) => Promise<number | null>;
  clearCache: () => void;
  onSessionChange: (listener: () => void) => () => void;
  billingFor: (org: string | null) => string;
  navigate: (href: string) => void;
}): DanilCreditsSource {
  return {
    readBalance: async (signal) => { const group = deps.current(); return group ? deps.read(group.org, signal, group.context) : null; },
    scope: () => deps.current()?.context ?? null,
    clearCache: deps.clearCache,
    subscribe: (clear) => {
      const stopSelection = onConfirmedWorkspaceSelection(() => clear());
      const stopSession = deps.onSessionChange(clear);
      return () => { stopSelection(); stopSession(); };
    },
    recharge: async () => { deps.navigate(deps.billingFor(deps.current()?.org ?? null)); },
  };
}
