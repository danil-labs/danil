import type { OpcionDeModelo } from "../../../../ui/src/lib/models.ts";
import {
  DANIL_CREDITS_CLAUDE_SURFACE,
  normalizeDanilCreditsModelId,
  parseAffordableDanilCreditsModel,
} from "../../../../ui/src/lib/tasks/index.ts";

/**
 * Resuelve la opción de modelo sugerida por el servidor (`affordable_model`),
 * solo si ese modelo está en la lista de modelos que la app muestra y es utilizable
 * (y sin ofrecer el mismo nivel ni uno más capaz cuando el modelo actual también está en el catálogo).
 * La app nunca deduce qué modelo cabe ni fija una lista de niveles en código.
 */
export function lighterCreditsOption(params: {
  affordableModel?: string | null;
  currentModel?: string | null;
  currentSurface?: string | null;
  options?: readonly OpcionDeModelo[];
  modelLocked?: boolean;
  lockedAgent?: string;
}): OpcionDeModelo | null {
  if (params.modelLocked) return null;
  const targetId = parseAffordableDanilCreditsModel(params.affordableModel);
  if (!targetId) return null;
  const currentId = normalizeDanilCreditsModelId(params.currentModel);
  if (!currentId || currentId === targetId) return null;

  const usableOptions = (params.options ?? []).filter(
    (option) => option.usable && (!params.lockedAgent || option.agent === params.lockedAgent),
  );
  const candidates = usableOptions.filter((option) => option.model.id === targetId);
  if (candidates.length === 0) return null;

  const chosen =
    candidates.find((option) => params.currentSurface && option.superficie === params.currentSurface) ??
    candidates.find((option) => option.superficie === DANIL_CREDITS_CLAUDE_SURFACE) ??
    candidates[0];

  // Exige comprobar el orden relativo en la lista ordenada del catálogo de la misma superficie:
  // si el modelo actual no aparece en `sameSurface` (orden no demostrable) o el sugerido no es
  // estrictamente anterior, falla cerrado para nunca ofrecer un nivel igual o más capaz.
  const sameSurface = usableOptions.filter((option) => option.superficie === chosen.superficie);
  const currentIndex = sameSurface.findIndex((option) => option.model.id === currentId);
  const targetIndex = sameSurface.findIndex((option) => option.model.id === targetId);
  if (currentIndex === -1 || targetIndex === -1 || targetIndex >= currentIndex) {
    return null;
  }

  return chosen;
}

/** Manejadores de `StatusNote` para un hito de fallo en el hilo. */
export function threadStatusHandlers(handlers: {
  onReintentar?: () => void;
  onCuentas?: () => void;
  onComprarCreditos?: () => void;
  onElegirModelo?: () => void;
  onLiberarEspacio?: () => void;
  onElegirEspacio?: () => void;
  onAjustes?: () => void;
  onRecargar?: () => void;
  onNuevaTarea?: () => void;
}) {
  const buy = handlers.onComprarCreditos ?? handlers.onCuentas;
  return {
    retry: handlers.onReintentar,
    switch_account: handlers.onCuentas,
    reauth: handlers.onCuentas,
    top_up: buy,
    pick_model: handlers.onElegirModelo,
    manage_plan: handlers.onComprarCreditos,
    raise_spend_limit: handlers.onComprarCreditos,
    reclaim_storage: handlers.onLiberarEspacio,
    select_workspace: handlers.onElegirEspacio,
    select_org: handlers.onElegirEspacio,
    settings: handlers.onAjustes,
    reload: handlers.onRecargar,
    new_task: handlers.onNuevaTarea,
  };
}
