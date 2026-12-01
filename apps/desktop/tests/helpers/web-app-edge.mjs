import { withSessions } from "./web-sessions-edge.mjs";

/**
 * The edge a web window needs to mount the app (not only its session gate): one organization,
 * one workspace and 0 machines, with `/v1/identity/sessions` derived from `me` (`withSessions`).
 * `extra` answers first (a deployed `index.html`, for example); assets on localhost answer empty.
 */
export function oneWorkspaceEdge(extra = () => null) {
  const edge = async (input) => {
    const url = new URL(String(input?.url ?? input), "http://localhost/");
    const own = await extra(url);
    if (own) return own;
    switch (url.pathname) {
      case "/v1/capabilities":
        return Response.json({ contract: "mvp-v1", items: ["machines", "machines.start", "machines.session", "workspaces"].map((name) => ({ name, version: 1, status: "available" })) });
      case "/v1/identity/me":
        return Response.json({ id: "user_A", name: "Ana", workspace: "11", organizations: [] });
      case "/v1/identity/csrf":
        return Response.json({ csrf_token: "bound" });
      case "/v1/workspaces":
        return Response.json({ items: [{ id: "11", org: "org_A", name: "Alpha", role: "owner" }], next_cursor: null });
      case "/v1/machines":
        return Response.json({ items: [], next_cursor: null });
    }
    if (url.origin === "http://localhost") return new Response("");
    return new Response(null, { status: 404 });
  };
  const sessions = withSessions(edge);
  // The page also asks for relative URLs (`UpdateNotice` reads `<base>`); `withSessions` needs absolute ones.
  const fetcher = (input, init) => sessions(typeof input === "string" && input.startsWith("/") ? new URL(input, "http://localhost/").href : input, init);
  fetcher.__jsdomApp = true;
  return fetcher;
}

/** The app is on screen: with 0 machines the composer says so. */
export const appMounted = (w) => w.document.querySelector("[data-composer-no-machines]");
