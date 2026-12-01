/** Regla 10: si el trozo de la página no carga (y no se recargó solo), se dice y se ofrece reintentar. Sin otro trozo. */
export function pageUnavailable(root: HTMLElement) {
  const es = (navigator.language || "es").toLowerCase().startsWith("es");
  const alert = document.createElement("div");
  alert.setAttribute("role", "alert");
  alert.className = "grid h-full place-content-center gap-3 p-6 text-center";
  const message = document.createElement("p");
  message.textContent = es ? "No pudimos cargar la página." : "We couldn't load this page.";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "rounded-md border px-3 py-1.5";
  retry.textContent = es ? "Reintentar" : "Retry";
  retry.addEventListener("click", () => window.location.reload());
  alert.append(message, retry);
  root.replaceChildren(alert);
}
