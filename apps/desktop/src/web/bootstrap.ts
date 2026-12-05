// Sin la hoja de la app: el marco de `web.html` trae su estilo en línea y la hoja llega con `web/main` sin bloquearlo.
import { isChunkLoadError, watchChunkErrors } from "../../../../packages/shell/src/web/chunk-reload";
import { pageUnavailable } from "../../../../packages/shell/src/web/page-unavailable";

// Before the first chunk: one the edge does not serve yet reloads the page once. This module's URL names the deploy.
watchChunkErrors(window, import.meta.url);
void import("./main").catch(async error => {
  console.error(error);
  const root = document.getElementById("root");
  if (!root) return;
  // The prose of any other failure lives in another chunk, which would not arrive either.
  if (isChunkLoadError(error)) return pageUnavailable(root);
  root.setAttribute("role", "alert");
  const { prosaDe } = await import("../../../../packages/ui/src/Failure");
  root.textContent = prosaDe(error);
});
