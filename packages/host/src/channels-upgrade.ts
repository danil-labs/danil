import { capabilities } from "./platform.ts";
import { openNativeExternal } from "./native-workspace-add-link.ts";
import { createWorkspaceHref, WEB_APP_ORIGIN } from "../../platform-client/src/billing-route.ts";

/** Evento DOM para abrir el selector de organizaciones desde cualquier aviso de mejora de plan. */
export const OPEN_ORGANIZATION_SELECTOR_EVENT = "danil:open-organization-selector";

/** Abre el selector de organizaciones montado en el riel lateral. */
export function openOrganizationSelector(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_ORGANIZATION_SELECTOR_EVENT));
}

/** Abre el flujo de cobro existente (`/billing?create=1`); en Desk lo abre en el navegador. */
export async function openUpgradePlan(): Promise<void> {
  if (capabilities().nativeWindow) {
    await openNativeExternal(createWorkspaceHref(WEB_APP_ORIGIN));
    return;
  }
  if (typeof window !== "undefined") {
    window.location.assign(createWorkspaceHref());
  }
}
