/**
 * `?approval=<id>` (el `approve_url` del servidor) o `?approval` a secas: todas las pendientes. Vale para la web y
 * el teléfono. Identity solo vuelve a direcciones exactas, sin query (`WEB_RETURN_URLS`): lo que pedía el enlace
 * espera en la pestaña mientras la persona inicia sesión.
 */
const APPROVAL_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = "danil.web.approval";

type Page = {
  location: { href: string };
  history: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
  readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

/** El id del enlace, `""` si pide la lista (o trae algo que no es un id) y `undefined` si no pide nada. */
export function approvalLink(search: URLSearchParams): string | undefined {
  const wanted = search.get("approval");
  return wanted === null ? undefined : APPROVAL_ID_RE.test(wanted) ? wanted.toLowerCase() : "";
}

/** Al abrir la página: lo quita de la dirección (recargar no lo reabre) y lo deja en la pestaña. */
export function keepApprovalLink(page: Page = window): void {
  const url = new URL(page.location.href);
  const target = approvalLink(url.searchParams);
  if (target === undefined) return;
  try {
    page.sessionStorage.setItem(KEY, target);
  } catch {
    return; // Sin almacenamiento sigue en la dirección: vale si ya hay sesión.
  }
  url.searchParams.delete("approval");
  page.history.replaceState(page.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Con sesión: lo que pedía el enlace, una sola vez. */
export function takeApprovalLink(page: Page = window): string | undefined {
  const linked = approvalLink(new URL(page.location.href).searchParams);
  if (linked !== undefined) return linked;
  try {
    const kept = page.sessionStorage.getItem(KEY);
    page.sessionStorage.removeItem(KEY);
    return kept === null ? undefined : approvalLink(new URLSearchParams({ approval: kept }));
  } catch {
    return undefined;
  }
}
