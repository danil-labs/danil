import "../../../../packages/ui/src/styles/global.css";
import "../lib/sharedClock";
import { chunkBootSucceeded, chunkReloadPending } from "../../../../packages/shell/src/web/chunk-reload";
import { pageUnavailable } from "../../../../packages/shell/src/web/page-unavailable";
import { billingEntry } from "./billing-route";
import { isOAuthReturnPath } from "./oauth-return";
import { phoneRoute } from "./phone";
import { previewAuthEntry } from "./preview-auth";

declare const __DANIL_WEB_API__: import("../../../../packages/session/src/session-config").WebSessionDeployment;
declare const __DANIL_WEB_PHONE__: boolean;

const unavailable = (root: HTMLElement) => () => { if (!chunkReloadPending()) pageUnavailable(root); };
const phone = __DANIL_WEB_PHONE__ ? phoneRoute(window.location, import.meta.env.BASE_URL, window) : null;
const billing = billingEntry(window.location, sessionStorage);
const preview = previewAuthEntry(window.location, sessionStorage);
const root = document.getElementById("root") as HTMLElement;
if (billing && billing.href !== window.location.href) window.location.replace(billing.href);
else if (billing) {
  void import("./BillingPage").then(m => { m.startBilling(__DANIL_WEB_API__, root); chunkBootSucceeded(); }).catch(unavailable(root));
} else if (preview && preview.href !== window.location.href) window.location.replace(preview.href);
else if (preview) {
  void import("./PreviewAuthPage").then(m => { m.startPreviewAuth(__DANIL_WEB_API__, root); chunkBootSucceeded(); }).catch(unavailable(root));
} else if (isOAuthReturnPath(window.location.pathname)) {
  void import("./OAuthReturnPage").then(m => { m.startOAuthReturn(__DANIL_WEB_API__, root); chunkBootSucceeded(); }).catch(unavailable(root));
} else if (phone) window.location.replace(phone);
else {
  for (const link of document.querySelectorAll("link[data-app-preload]")) link.setAttribute("rel", "modulepreload");
  void import("../../../../packages/shell/src/web/window-session").then(m => m.startWindow(__DANIL_WEB_API__, root)).catch(unavailable(root));
}
