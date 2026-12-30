// Sin la hoja de la app: el marco de `web.html` trae su estilo en línea y la hoja llega con `web/main` sin bloquearlo.
import { watchChunkErrors } from "../../../../packages/shell/src/web/chunk-reload";
import { reportBootstrapFailure } from "../../../../packages/shell/src/web/page-unavailable";

// Before the first chunk: one the edge does not serve yet reloads the page once. This module's URL names the deploy.
watchChunkErrors(window, import.meta.url);
if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) || matchMedia?.("(pointer: coarse)").matches)
  void import("../../../../packages/shell/src/web/viewport").then(m => m.pinWebViewport()).catch(() => {});
void import("./main").catch(reportBootstrapFailure);
