/**
 * «Tus agentes» sigue el contexto de la tarea (Alejandro, 2026-11-30): sin proyecto, solo los del
 * workspace; con la carpeta A abierta, su repo trae un `ventas` que tapa al de Danil Business y un
 * `qa`; en la carpeta B no hay nada de A. Monta `dist/` con el IPC simulado.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { sleep } from "../helpers/jsdom-app.mjs";
import { boot, RESPONSES } from "../helpers/mount-guard.mjs";

const declaration = (name, extra) => ({ name, description: `${name} (${extra.own_scope?.kind ?? "repo"})`, instructions: "", tools: [], model: null, origin: `.agents/agents/${name}/agent.md`, folder: null, providers: ["codex"], own: false, own_scope: null, ...extra });
const WORKSPACE = [
  declaration("ventas", { own: true, own_scope: { kind: "workspace" }, package: "business" }),
  declaration("mio", { own: true, own_scope: { kind: "workspace" } }),
];
const REPO_A = [declaration("ventas", {}), declaration("qa", {})];
const task = (id) => ({ id, title: `Tarea ${id}`, last_message: "", provider: "codex", model: "gpt-5.6", refs: [], updated_at: 0, turns: 1, parent: null, esperando: false });

const responses = {
  ...RESPONSES,
  list_projects: [
    { id: "A", name: "Carpeta A", node: null, kind: "folder", working_directory: "/lab/a", sources: [] },
    { id: "B", name: "Carpeta B", node: null, kind: "folder", working_directory: "/lab/b", sources: [] },
  ],
  list_live_sessions: ({ project }) => (project === "A" ? [task("ta")] : project === "B" ? [task("tb")] : []),
  // Como el motor: los del workspace en todas las carpetas; los del repo de A solo en A.
  list_agents: ({ project }) => ({ agents: project === "A" ? [...REPO_A, ...WORKSPACE] : WORKSPACE, rechazados: [] }),
  // En A trabaja el `ventas` de su repo (el que gana ahí); el del workspace está quieto.
  list_agent_status: ({ project }) => (project === "A" ? [{ name: "ventas", status: "working", minutes_since_last_turn: 0, live_tasks: 2 }] : []),
  list_agent_profiles: {},
};

async function until(check, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (check()) return true;
  return check();
}

test("«Tus agentes»: workspace only without a project; folder A's repo «ventas» shadows Business only in A; B is untouched", async (t) => {
  const app = await boot("listo", "sidebar-agent-context", responses);
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;
  const faces = () => [...doc.querySelectorAll("[data-dock-agent]")];
  const shown = () => faces().map((f) => `${f.dataset.dockAgent}:${f.querySelector("[data-dock-origin]")?.dataset.dockOrigin ?? "?"}`).sort();
  const working = (name) => /Trabajando/.test(faces().find((f) => f.dataset.dockAgent === name)?.getAttribute("aria-label") ?? "");
  const open = async (folder) => {
    assert.ok(await until(() => doc.querySelector(`[data-folder-group="${folder}"] [data-folder-open]`)), `folder ${folder} has its header`);
    doc.querySelector(`[data-folder-group="${folder}"] [data-folder-open]`).click();
  };

  // La sección «Agentes» del riel puede arrancar plegada: se despliega para leer el nivel de cada tarjeta.
  assert.ok(await until(() => faces().length || doc.querySelector("[data-dock-agent-pill]")), "the agents section renders");
  if (!faces().length) {
    const toggle = doc.querySelector("[data-dock-agent-pill]")?.closest("[data-rail-section]")?.querySelector("[data-rail-section-toggle]");
    assert.ok(toggle, "the agents section has its toggle");
    toggle.click();
  }
  assert.ok(await until(() => shown().includes("mio:workspace")), `the dock loads: ${shown()}`);
  assert.deepEqual(shown(), ["mio:workspace", "ventas:workspace"], "without a project only workspace agents (no repo agent of any folder)");
  assert.equal(working("ventas"), false, "what A says about «ventas» is its repo agent, not the workspace one");

  await open("A");
  assert.ok(await until(() => shown().includes("qa:repo")), `A's repo agents show up: ${shown()}`);
  assert.deepEqual(shown(), ["mio:workspace", "qa:repo", "ventas:repo"], "in A its repo «ventas» shadows the workspace one (one card)");
  assert.ok(await until(() => working("ventas")), "and it is the one working in A");

  await open("B");
  assert.ok(await until(() => !shown().includes("qa:repo")), `A's agents leave in B: ${shown()}`);
  assert.deepEqual(shown(), ["mio:workspace", "ventas:workspace"], "A's repo agent never affects B");
  assert.equal(working("ventas"), false, "nor its status");
});
