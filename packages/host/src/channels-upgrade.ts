import { createRoot, createSignal } from "solid-js";
import { capabilities } from "./platform.ts";
import { openNativeExternal } from "./native-workspace-add-link.ts";
import { billingHref, WEB_APP_ORIGIN } from "../../platform-client/src/billing-route.ts";

/** Evento DOM interno del shell para abrir el selector de organizaciones desde cualquier aviso de mejora de plan. */
export const OPEN_ORGANIZATION_SELECTOR_EVENT = "danil:open-organization-selector";

const [selectorMounts, setSelectorMounts] = createRoot(() => createSignal(0));

/** Si el selector de organizaciones está montado en la ventana actual. */
export function hasOrganizationSelector(): boolean {
  return selectorMounts() > 0;
}

/**
 * Registra el selector de organizaciones montado para atender `OPEN_ORGANIZATION_SELECTOR_EVENT`
 * y devuelve la función de limpieza para desmontarlo.
 */
export function registerOrganizationSelector(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(OPEN_ORGANIZATION_SELECTOR_EVENT, handler);
  setSelectorMounts((count) => count + 1);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    window.removeEventListener(OPEN_ORGANIZATION_SELECTOR_EVENT, handler);
    setSelectorMounts((count) => Math.max(0, count - 1));
  };
}

/** Abre el selector de organizaciones montado en el riel lateral. */
export function openOrganizationSelector(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_ORGANIZATION_SELECTOR_EVENT));
}

/** Abre el flujo de cobro (`/billing?org=<orgId>`); en Desk lo abre en el navegador. */
export async function openUpgradePlan(orgId?: string | null): Promise<void> {
  if (capabilities().nativeWindow) {
    await openNativeExternal(billingHref(orgId, WEB_APP_ORIGIN));
    return;
  }
  if (typeof window !== "undefined") {
    window.location.assign(billingHref(orgId));
  }
}
