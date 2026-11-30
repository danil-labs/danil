/**
 * Sin máquina, el ícono de un agente sale de su `agent.json` en el repo `.agents/` del workspace
 * (Artifacts): `extensions.danil.icon`. La barra lateral, la página del agente y Configuración pintan la
 * misma cara con el mismo `AgentAvatar`. Web, sin máquinas, el paquete Business instalado.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../helpers/desktop-account.mjs";
import { boot } from "../helpers/jsdom-app.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
/** Lo que declara hoy el paquete Business (`danil-agents` `main`), más uno sin `agent.json` y uno con un id que la librería no tiene. */
const ICONS = { direccion: "cloud", diseno: "blossom", finanzas: "block", rh: "heart", ventas: "bubble" };
const AGENTS = [...Object.keys(ICONS), "propio", "raro"];
const CONFIG = { ...ICONS, raro: "no-existe" };
const SEEDED = [
  ".agents/paquetes.json",
  ...AGENTS.map((a) => `.agents/agents/${a}/agent.md`),
  ...Object.keys(CONFIG).map((a) => `.agents/agents/${a}/agent.json`),
];
const MANIFEST = JSON.stringify({ paquetes: { business: { version: "0.3.0", commit: "abc", agentes: Object.keys(ICONS) } } });
const failures = (app) => app.failures.filter((msg) => !msg.includes("Not implemented: HTMLCanvasElement"));

const painted = (root) => {
  const face = root?.querySelector(".astro-face");
  if (!face) return null;
  const svg = face.querySelector("svg");
  return { icon: face.dataset.agentIcon, face: svg?.dataset.agentFace ?? null, astro: svg?.getAttribute("viewBox") === "0 0 64 64" };
};

test("without a machine, every agent paints the icon its agent.json declares: the same face in the rail, the agent page and Settings", async (t) => {
  const configReads = [];
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: [] });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role: "owner" }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [], next_cursor: null });
    if (url.pathname === "/v1/workspaces/11/agents/files") return Response.json({ commit: "c1", files: SEEDED.map((path) => ({ path, oid: path, mode: "100644" })) });
    if (url.pathname === "/v1/workspaces/11/agents/file") {
      const path = url.searchParams.get("path");
      const agent = /^\.agents\/agents\/([^/]+)\/agent\.json$/.exec(path)?.[1];
      if (agent) configReads.push(agent);
      const content = path === ".agents/paquetes.json"
        ? MANIFEST
        : agent ? JSON.stringify({ name: agent, extensions: { danil: { version: 1, icon: CONFIG[agent] } } })
        : `---\nname: x\ndescription: Descripción de ${path}\n---\n`;
      return Response.json({ path, ref: "main", oid: "o", encoding: "base64", content: b64(content), mode: "100644" });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", "agent-icons-catalog", {}, undefined, {}, { web: true });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;

  // Barra lateral: «Tus agentes», plegada o desplegada.
  const entry = (name) => doc.querySelector(`[data-dock-agent="${name}"]`) ?? doc.querySelector(`[data-dock-agent-pill="${name}"]`);
  assert.ok(await until(() => entry("direccion")), "the rail lists the account's agents");
  doc.querySelector('[data-rail-section-toggle="agents"][aria-expanded="false"]')?.click();
  for (const [name, icon] of Object.entries(ICONS)) assert.ok(await until(() => painted(doc.querySelector(`[data-dock-agent="${name}"]`))?.face === icon), `${name}: ${icon} in the rail`);
  const own = painted(doc.querySelector('[data-dock-agent="propio"]'));
  assert.ok(own?.astro && !own.face, "an agent without agent.json keeps the fallback");
  const unknown = painted(doc.querySelector('[data-dock-agent="raro"]'));
  assert.ok(unknown?.astro && !unknown.face && unknown.icon !== "no-existe", "an id the library does not have gets the fallback");
  assert.deepEqual([...new Set(configReads)].sort(), Object.keys(CONFIG).sort(), "each agent.json is read once per load, only where it exists");

  // La página de cada agente (la de la captura): la misma cara que su fila.
  for (const [name, icon] of Object.entries(ICONS)) {
    doc.querySelector(`[data-dock-agent="${name}"]`).click();
    const header = () => doc.querySelector("[data-agent-page] header");
    assert.ok(await until(() => header()?.textContent.includes(name) && painted(header())?.face === icon), `${name}: ${icon} on its page`);
  }

  // Configuración › Agentes y skills: las filas de la cuenta, con el mismo componente.
  doc.querySelector('button[aria-label="Configuración"]').click();
  assert.ok(await until(() => doc.getElementById("cfg-tab-agents-skills")), "settings dialog opens");
  doc.getElementById("cfg-tab-agents-skills").click();
  for (const [name, icon] of Object.entries(ICONS)) assert.ok(await until(() => painted(doc.querySelector(`[aria-labelledby="agents-own"] [data-account-agent="${name}"]`))?.face === icon), `${name}: ${icon} in Settings`);
  assert.deepEqual(failures(app), []);
});
