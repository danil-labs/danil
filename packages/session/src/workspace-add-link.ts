export type WorkspaceAddLink = { accountId: string; organization: string; workspace?: string; person?: string };

export function parseWorkspaceAddLink(search: URLSearchParams): WorkspaceAddLink | null {
  const accountId = search.get("add_workspace");
  const organization = search.get("org");
  const workspace = search.get("workspace") ?? undefined;
  const person = search.get("account") ?? undefined;
  const opaque = /^[A-Za-z0-9_-]{1,128}$/;
  if (!accountId || !/^[1-9]\d{0,18}$/.test(accountId) || !organization || !opaque.test(organization)) return null;
  if ((workspace && !opaque.test(workspace)) || (person && !opaque.test(person))) return null;
  return { accountId, organization, workspace, person };
}

const KEY = "danil.web.add-link";
const PARAMS = ["add_workspace", "org", "workspace", "account"] as const;

type Page = {
  location: { href: string };
  history: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
  readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

/**
 * Al ir al inicio de sesión: identity solo vuelve a direcciones exactas, sin query (`WEB_RETURN_URLS`), así que el
 * enlace espera en la pestaña.
 */
export function keepWorkspaceAddLink(link: WorkspaceAddLink | null, page: Page = window): void {
  if (!link) return;
  const search = new URLSearchParams({ add_workspace: link.accountId, org: link.organization });
  if (link.workspace) search.set("workspace", link.workspace);
  if (link.person) search.set("account", link.person);
  try { page.sessionStorage.setItem(KEY, search.toString()); } catch { /* sin almacenamiento se entra igual, sin el enlace */ }
}

/** Al abrir la página: el enlace de la dirección o, al volver de iniciar sesión, el que esperaba; vuelve a la dirección una sola vez. */
export function openWorkspaceAddLink(page: Page = window): WorkspaceAddLink | null {
  const url = new URL(page.location.href);
  let kept: string | null = null;
  try {
    kept = page.sessionStorage.getItem(KEY);
    page.sessionStorage.removeItem(KEY);
  } catch { /* sin almacenamiento solo vale la dirección */ }
  const opened = parseWorkspaceAddLink(url.searchParams);
  if (opened || !kept) return opened;
  const search = new URLSearchParams(kept);
  const link = parseWorkspaceAddLink(search);
  if (!link) return null;
  for (const name of PARAMS) {
    const value = search.get(name);
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  page.history.replaceState(page.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return link;
}
