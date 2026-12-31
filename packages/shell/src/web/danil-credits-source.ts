import type { DanilCreditsReading, DanilCreditsSource } from "../../../features/chat/src/model/danil-credits.ts";
import { canBuyCredits } from "../../../ui/src/lib/tasks/credits-access.ts";
import { onConfirmedWorkspaceSelection } from "../../../session/src/workspace-context.ts";

/**
 * La fuente de Danil Credits de la ventana web: el saldo de la organización activa, su invalidación al cambiar de
 * contexto (organización) o de sesión, y «Agregar créditos» hacia la facturación de esa organización.
 */
export function webDanilCreditsSource(deps: {
  current: () => { org: string; context: string; role?: string | null; personal?: boolean } | null;
  read: (org: string, signal: AbortSignal, context: string) => Promise<Pick<DanilCreditsReading, "amount" | "state"> | null>;
  clearCache: () => void;
  onSessionChange: (listener: () => void) => () => void;
  billingFor: (org: string | null) => string;
  navigate: (href: string) => void;
}): DanilCreditsSource {
  return {
    readBalance: async (signal) => {
      const group = deps.current();
      const read = group && await deps.read(group.org, signal, group.context);
      return read ? { ...read, personal: group.personal ?? null, canBuy: canBuyCredits(group.role) } : null;
    },
    scope: () => deps.current()?.context ?? null,
    clearCache: deps.clearCache,
    subscribe: (clear) => {
      // El saldo es del contexto, no del workspace: confirmar otro workspace del mismo contexto (el arranque lo hace
      // más de una vez) no cambia el saldo; solo un cambio de contexto lo borra.
      let context = deps.current()?.context ?? null;
      const stopSelection = onConfirmedWorkspaceSelection((selection) => {
        const previous = context;
        context = selection.context;
        if (previous !== null && previous !== selection.context) clear();
      });
      const stopSession = deps.onSessionChange(clear);
      return () => { stopSelection(); stopSession(); };
    },
    recharge: async () => { deps.navigate(deps.billingFor(deps.current()?.org ?? null)); },
  };
}
