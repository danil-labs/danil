import "../../../../packages/ui/src/styles/global.css";
import "../lib/sharedClock";
import { chunkBootSucceeded, chunkReloadPending } from "../../../../packages/shell/src/web/chunk-reload";
import { pageUnavailable } from "../../../../packages/shell/src/web/page-unavailable";
import { billingEntry } from "./billing-route";
import { phoneRoute } from "./phone";

declare const __DANIL_WEB_API__: import("../../../../packages/session/src/session-config").WebSessionDeployment;
/** La compilación publica la versión del teléfono en `<base>m/` (`DANIL_WEB_PHONE=1`, `web-mobile.mjs`). */
declare const __DANIL_WEB_PHONE__: boolean;

/** A page that did not load says so with «Reintentar», unless it is already reloading for a chunk (`bootstrap.ts`). */
const unavailable = (root: HTMLElement) => () => {
  if (!chunkReloadPending()) pageUnavailable(root);
};

const phone = __DANIL_WEB_PHONE__ ? phoneRoute(window.location, import.meta.env.BASE_URL, window) : null;
const billing = billingEntry(window.location, sessionStorage);
if (billing && billing.href !== window.location.href) window.location.replace(billing.href);
else if (billing) {
  const root = document.getElementById("root") as HTMLElement;
  void import("./BillingPage").then(m => {
    m.startBilling(__DANIL_WEB_API__, root);
    chunkBootSucceeded();
  }).catch(unavailable(root));
}
else if (phone) window.location.replace(phone);
else {
  document.querySelector("link[data-app-preload]")?.setAttribute("rel", "modulepreload");
  const root = document.getElementById("root") as HTMLElement;
  void import("../../../../packages/shell/src/web/window-session").then(m => m.startWindow(__DANIL_WEB_API__, root)).catch(unavailable(root));
}
