/** The browser build with one machine and its task `t1` open, over `fake-relay.mjs`. */
import { boot, sleep } from "./jsdom-app.mjs";
import { fleet, row } from "./fake-relay.mjs";
import { waitFor } from "./wait-for.mjs";
import { oneWorkspaceEdge } from "./web-app-edge.mjs";

/** `features`: what the engine announces when it connects; `null`, nothing yet (`announce` says it later). `tasks`: the ones in the rail. */
export async function openWebTask(t, name, engine, { features = null, tasks = ["t1"], table = {} } = {}) {
  const listed = { workspaces: [{ id: "11", name: "Alpha", context_root: null }], active: "11" };
  const { Socket, relays: { m1: relay } } = fleet({ m1: { state: "online", ...(features ? { serviceFeatures: features } : {}), table: { ...engine.table, list_live_sessions: ({ project }) => (project === "" || project === "p1" ? tasks.map(row) : []), list_workspaces: listed, workspaces_startup: listed, ...table } } });
  let cursor = 1;
  const events = (list) => relay.push({ type: "events", cursor: cursor++, gap: false, replay: false, runtime: "rt", events: list });
  engine.connect((event) => events([event]));
  const before = { fetch: globalThis.fetch, socket: globalThis.WebSocket };
  globalThis.fetch = oneWorkspaceEdge((url) => {
    if (url.pathname === "/v1/machines") return Response.json({ items: [{ machine_id: "m1", name: "Nube", state: "running", connection: "connected" }], next_cursor: null });
    if (/^\/v1\/machines\/[^/]+\/tickets$/.test(url.pathname)) return Response.json({ ticket: "one-use", url: "wss://connect.danil.ai/v1/machines/m1/session", expires_at: "2099-01-01T00:00:00Z" });
    return null;
  });
  const app = await boot("listo", name, {}, undefined, {}, { web: true, beforeImport(w) {
    w.WebSocket = globalThis.WebSocket = class { constructor(url, protocols) { return new Socket(url.replace("/v1/machines/", "/v1/computers/"), protocols); } };
  } });
  const doc = app.w.document;
  t.after(() => { app.w.dispatchEvent(new app.w.Event("pagehide")); Object.assign(globalThis, { fetch: before.fetch, WebSocket: before.socket }); });
  (await waitFor(() => doc.querySelector('[data-sesion$="t1"]'), "the task is not in the rail", 10_000)).click();
  await waitFor(() => doc.querySelector("[data-chat-thread]")?.textContent.includes("primer encargo"), "the task did not open", 10_000);
  await waitFor(() => relay.subscriptions.length > 0, "no event subscription");
  events([]);
  const field = () => doc.querySelector("textarea");
  const press = () => field().dispatchEvent(new app.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  return {
    app, doc, relay, press,
    /** Opens another task of the rail, without waiting for it. */
    look: (id) => doc.querySelector(`[data-sesion$="${id}"]`).click(),
    announce: (list) => relay.push({ type: "engine", contract: null, host_version: null, service_features: list }),
    async write(text) {
      const input = await waitFor(() => { const el = field(); return el && !el.disabled ? el : null; }, "no composer");
      input.value = text;
      input.dispatchEvent(new app.w.Event("input", { bubbles: true }));
      await sleep(40);
      press();
    },
    button: (label) => [...doc.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim() === label || el.title === label) ?? null,
  };
}
