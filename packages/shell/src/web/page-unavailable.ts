import { isChunkLoadError } from "./chunk-reload";

/** Regla 10: si el trozo de la página no carga (y no se recargó solo), se dice y se ofrece reintentar. Sin otro trozo. */
export function pageUnavailable(root: HTMLElement) {
  const es = (navigator.language || "es").toLowerCase().startsWith("es");
  const alert = document.createElement("div");
  alert.setAttribute("role", "alert");
  alert.className = "grid h-full place-content-center gap-3 p-6 text-center";
  // La hoja de la app viaja con el trozo que no llegó (`bootstrap` no la carga): lo mínimo va en línea.
  alert.style.cssText = "display:grid;height:100%;place-content:center;gap:0.75rem;padding:1.5rem;text-align:center;font-family:ui-sans-serif,system-ui,sans-serif";
  const message = document.createElement("p");
  message.textContent = es ? "No pudimos cargar la página." : "We couldn't load this page.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "rounded-md border px-3 py-1.5";
  retry.style.cssText = "justify-self:center;padding:0.375rem 0.75rem;border:1px solid currentColor;border-radius:0.375rem;background:transparent;color:inherit;font:inherit";
  retry.textContent = es ? "Reintentar" : "Retry";
  retry.addEventListener("click", () => window.location.reload());
  alert.append(message, retry);
  root.replaceChildren(alert);
}

/** Maneja el fallo al cargar `web/main`: trozo faltante sin otra descarga, o prosa del error. */
export async function reportBootstrapFailure(error: unknown) {
  console.error(error);
  const root = document.getElementById("root");
  if (!root) return;
  if (isChunkLoadError(error)) return pageUnavailable(root);
  root.setAttribute("role", "alert");
  const { prosaDe } = await import("../../../ui/src/Failure");
  root.textContent = prosaDe(error);
}
