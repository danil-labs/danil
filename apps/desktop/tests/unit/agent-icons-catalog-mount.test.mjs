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

  // La página de cada agente (la de la captura): la misma cara que su fila y su nombre visible.
  const LABELS = { direccion: "Operaciones", diseno: "Marketing", finanzas: "Finanzas", rh: "RRHH", ventas: "Ventas" };
  for (const [name, icon] of Object.entries(ICONS)) {
    doc.querySelector(`[data-dock-agent="${name}"]`).click();
    const header = () => doc.querySelector("[data-agent-page] header");
    assert.ok(await until(() => header()?.textContent.includes(LABELS[name]) && painted(header())?.face === icon), `${name} (${LABELS[name]}): ${icon} on its page`);
  }

  // Configuración › Agentes y skills: las filas de la cuenta, con el mismo componente.
  doc.querySelector('button[aria-label="Configuración"]').click();
  assert.ok(await until(() => doc.getElementById("cfg-tab-agents-skills")), "settings dialog opens");
  doc.getElementById("cfg-tab-agents-skills").click();
  for (const [name, icon] of Object.entries(ICONS)) assert.ok(await until(() => painted(doc.querySelector(`[aria-labelledby="agents-own"] [data-account-agent="${name}"]`))?.face === icon), `${name}: ${icon} in Settings`);
  assert.deepEqual(failures(app), []);
});

test("Desk with an engine that sends no icon: a task's card, its tab and the folder's agents take the account's agent.json; a repo agent with the same name does not, on any surface", async (t) => {
  const { boot: bootDesk, WITH_TASK } = await import("../helpers/mount-guard.mjs");
  const declaration = (name, extra) => ({ name, description: `Agente ${name}`, instructions: "", tools: [], model: null, origin: `.agents/agents/${name}/agent.md`, folder: null, providers: ["codex"], own: true, own_scope: { kind: "workspace" }, level: "workspace", ...extra });
  const workspaces = { workspaces: [{ id: "w1", name: "Acme", context_root: null, sessions: 0, account: { org: "org-w1", account_id: "ctx-w1" } }], active: "w1" };
  const repoTask = { id: "s-ven", title: "Cotización del repo", last_message: "Listo.", provider: "codex", model: "gpt-5.6", refs: [], created_at: 0, updated_at: 0, turns: 1, parent: null, subagent: null, esperando: false, stage: null, agent: "ventas", parent_agent: null };
  const task = { id: "s-dir", title: "Plan del trimestre", last_message: "Listo.", provider: "codex", model: "gpt-5.6", refs: [], created_at: 0, updated_at: 0, turns: 1, parent: null, subagent: null, esperando: false, stage: null, agent: "direccion", parent_agent: null };
  const files = [".agents/paquetes.json", ...Object.keys(ICONS).map((a) => `.agents/agents/${a}/agent.md`), ...Object.keys(ICONS).map((a) => `.agents/agents/${a}/agent.json`)];
  const app = await bootDesk("listo", "agent-icons-catalog-desk", {
    ...WITH_TASK,
    list_workspaces: () => workspaces,
    workspaces_startup: () => workspaces,
    danil_session_status: () => ({
      state: "connected",
      default_context: "ctx-w1",
      sessions: [{ family: "fam-1", email: "user@example.com", contexts: [{ context_id: "ctx-w1", org: "org-w1", org_name: "Acme", plan: "pro", workspaces: "all", role: "owner" }] }],
    }),
    danil_edge_fetch: (args) => {
      if (args.path === "/v1/identity/me") return { status: 200, body: { id: "person" } };
      if (args.path === "/v1/workspaces") return { status: 200, body: { items: [{ id: "acc-w1", org: "org-w1", name: "Acme", engine_workspace_id: "w1", role: "owner" }] } };
      if (args.path === "/v1/workspaces/w1/agents/files") return { status: 200, body: { commit: "c1", files: files.map((path) => ({ path, oid: path, mode: "100644" })) } };
      if (args.path?.startsWith("/v1/workspaces/w1/agents/file")) {
        const path = new URL(`http://x${args.path}`).searchParams.get("path");
        const agent = /^\.agents\/agents\/([^/]+)\/agent\.json$/.exec(path)?.[1];
        const content = path === ".agents/paquetes.json" ? MANIFEST : agent ? JSON.stringify({ extensions: { danil: { version: 1, icon: ICONS[agent] } } }) : "---\nname: x\n---\n";
        return { status: 200, body: { path, ref: "main", oid: "o", encoding: "base64", content: b64(content), mode: "100644" } };
      }
      return { status: 404, body: {} };
    },
    list_projects: [{ id: "p", name: "Proyecto", node: null, sources: [] }],
    list_live_sessions: ({ project }) => (project === "p" ? [task, repoTask] : []),
    load_session: ({ id }) => ({ ...WITH_TASK.load_session, id }),
    // El motor lista a `direccion` y `ventas` del workspace y, en la carpeta, un `ventas` de su repo que tapa al
    // del workspace; sus perfiles no traen `icon`.
    list_agents: ({ project }) => ({ agents: [declaration("direccion", { package: "business" }), declaration("ventas", { package: "business" }), ...(project === "p" ? [declaration("ventas", { own: false, own_scope: null, level: "repo" })] : [])], rechazados: [] }),
    list_agent_profiles: () => ({ direccion: { display_name: null, background: null, veil: 0.82, provider: null, model: null, effort: null, hidden: false }, ventas: { display_name: null, background: null, veil: 0.82, provider: null, model: null, effort: null, hidden: false } }),
    list_agent_status: [],
    keep_awake_status: { mode: "agent", active: false, supported: true },
    telegram_status: { token_saved: false, bot_username: null, enabled: false, paired_chats: 0, pairing: null, topics_enabled: false, topics: 0 },
    handler_action: () => ({ handlers: [] }),
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  const card = () => doc.querySelector('[data-sesion="s-dir"] [data-session-agent]');
  assert.ok(await until(() => painted(card())?.face === "cloud"), `the task card paints direccion's face from its agent.json (${JSON.stringify(painted(card()))})`);
  doc.querySelector('[data-sesion="s-dir"]').click();
  const tab = () => [...doc.querySelectorAll(':is([role="tab"], [data-preview-header] [role="button"])')].find((el) => el.textContent.includes("Plan del trimestre"));
  assert.ok(await until(() => painted(tab())?.face === "cloud"), "so does its tab");
  // La tarea del `ventas` de repo: en su carpeta gana el del repo, que no declara ícono.
  const repoCard = () => doc.querySelector('[data-sesion="s-ven"] [data-session-agent]');
  assert.ok(await until(() => painted(repoCard())?.astro), "the repo «ventas» task card keeps the fallback");
  assert.equal(painted(repoCard()).face, null, "not the workspace «ventas»'s face");
  doc.querySelector('[data-sesion="s-ven"]').click();
  const repoTab = () => [...doc.querySelectorAll(':is([role="tab"], [data-preview-header] [role="button"])')].find((el) => el.textContent.includes("Cotización del repo"));
  assert.ok(await until(() => painted(repoTab())?.astro), "and so does its tab");
  assert.equal(painted(repoTab()).face, null);
  // La vista de la carpeta: el `ventas` de su repo no toma la cara del `ventas` del workspace.
  for (let i = 0; i < 80 && !doc.querySelector('[data-folder-group="p"] [data-folder-open]'); i++) await new Promise((r) => setTimeout(r, 25));
  doc.querySelector('[data-folder-group="p"] [data-folder-open]').click();
  await new Promise((r) => setTimeout(r, 120));
  const agentsTab = [...doc.querySelectorAll('[role="tab"]')].find((el) => el.textContent.trim() === "Agentes");
  agentsTab.dispatchEvent(new app.w.MouseEvent("mousedown", { bubbles: true, button: 0 }));
  agentsTab.click();
  const inFolder = (name) => [...doc.querySelectorAll("li > button")].find((b) => b.querySelector(".astro-face") && b.textContent.trim().startsWith(name));
  assert.ok(await until(() => painted(inFolder("direccion"))?.face === "cloud"), "the folder's agents: direccion's face");
  // La carpeta lista las dos declaraciones de `ventas`, cada una con la suya: la del workspace, su cara;
  // la de su repo, el respaldo (no toma la del workspace por llamarse igual).
  const ventas = () => [...doc.querySelectorAll("li > button")].filter((b) => b.querySelector(".astro-face") && b.textContent.trim().startsWith("ventas")).map(painted);
  assert.ok(await until(() => ventas().length === 2), "both «ventas» declarations are listed");
  assert.deepEqual(ventas().map((v) => (v.face ?? (v.astro ? "astro" : null))).sort(), ["astro", "bubble"], "the workspace one has its face, the repo one keeps the fallback");
  assert.deepEqual(failures(app), []);
});
