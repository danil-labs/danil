import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../helpers/desktop-account.mjs";
import { boot as bootDesk, RESPONSES } from "../helpers/mount-guard.mjs";

const AGENTS = ["ventas", "direccion", "diseno", "finanzas", "rh"];
const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const failures = (app) => app.failures.filter((msg) => !msg.includes("Not implemented: HTMLCanvasElement"));

/**
 * Desk con máquina: la máquina lista `ventas` (del paquete Business, sin cuerpo en
 * su perfil), un agente propio y el repo del workspace con el paquete instalado.
 */
async function openDeskAgents(name) {
  const workspaces = { workspaces: [{ id: "w1", name: "Acme", context_root: null, sessions: 0, account: { org: "org-w1", account_id: "ctx-w1" } }], active: "w1" };
  const seeded = [".agents/paquetes.json", ...AGENTS.map((a) => `.agents/agents/${a}/agent.md`)];
  const manifest = JSON.stringify({ paquetes: { business: { version: "0.3.0", commit: "abc", agentes: AGENTS } } });
  const app = await bootDesk("listo", name, {
    ...RESPONSES,
    machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true }],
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
      if (args.path === "/v1/workspaces/w1/agents/files") return { status: 200, body: { commit: "c1", files: seeded.map((path) => ({ path, oid: path, mode: "100644" })) } };
      if (args.path?.startsWith("/v1/workspaces/w1/agents/file")) {
        const path = new URL(`http://x${args.path}`).searchParams.get("path");
        const content = path === ".agents/paquetes.json" ? manifest : `---\nname: x\ndescription: Descripción de ${path}\n---\n`;
        return { status: 200, body: { path, ref: "main", oid: "o", encoding: "base64", content: b64(content), mode: "100644" } };
      }
      return { status: 404, body: {} };
    },
    list_machine_agents: () => ({
      own: [
        { agent: { name: "ventas", description: "Ventas", own: true, own_scope: { kind: "workspace" }, package: "business" }, profile: { display_name: null, body: null, avatar: null }, folders: ["/repo"] },
        { agent: { name: "mio", description: "Agente propio", own: true, own_scope: { kind: "workspace" } }, profile: { display_name: null, body: null, avatar: null }, folders: ["/repo"] },
      ],
      repository: [],
    }),
  });
  const doc = app.w.document;
  doc.querySelector('button[aria-label="Configuración"]')?.click();
  assert.ok(await until(() => doc.getElementById("cfg-tab-agents-skills")), "settings dialog opens");
  doc.getElementById("cfg-tab-agents-skills").click();
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"]')), "package section renders");
  assert.ok(await until(() => doc.querySelector('[aria-labelledby="agents-own"]')?.textContent.includes("Agente propio")), "own agents load from the machine");
  return { app, doc };
}

test("Business agents paint their face as an inline shape from packages/ui; an own agent keeps its planet", async (t) => {
  const { app, doc } = await openDeskAgents("agent-faces-desk");
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const card = doc.querySelector('[data-agent-package="business"]');
  const detail = [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "Ver detalle");
  detail.click();
  assert.ok(await until(() => doc.querySelectorAll('[role="dialog"] [data-package-agent] svg[data-agent-face]').length === AGENTS.length), "every package agent paints its face");
  for (const id of AGENTS) {
    const face = doc.querySelector(`[role="dialog"] [data-package-agent="${id}"] svg[data-agent-face="${id}"]`);
    assert.ok(face, `${id} paints its own face`);
    assert.equal(face.getAttribute("viewBox"), "0 0 512 512");
    assert.equal(face.dataset.astroStatus, "awake");
    assert.ok(face.querySelector(".astro-ojos") && face.querySelector(".astro-ojos-cerrados"), `${id}: open and closed eyes`);
    assert.equal(face.querySelector("use")?.getAttribute("href"), `#agente-${id}-mosaico`, `${id}: shares its gradient`);
    const clip = face.querySelector("clipPath")?.id;
    assert.ok(clip && face.querySelector(`[clip-path="url(#${clip})"]`), `${id}: the gradient is clipped by its own silhouette`);
    assert.equal(doc.getElementById(`agente-${id}-mosaico`)?.querySelectorAll("rect").length, 1296, `${id}: the gradient is painted once`);
  }
  assert.equal(doc.querySelectorAll("#agente-mosaicos").length, 1, "one hidden sprite for every face");
  assert.equal(doc.querySelectorAll('img[src*="business-"], img[src*="character-"], img[src*="agent-icons"]').length, 0, "no face is an <img>");
  const ids = [...doc.querySelectorAll("svg[data-agent-face] clipPath")].map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "each face has its own clip id");

  // La fila de `mio` (un agente propio) conserva su planeta, liste o no la sección a los agentes de paquete.
  const own = doc.querySelector('[aria-labelledby="agents-own"]');
  const mio = [...own.querySelectorAll(".astro-face")].map((face) => {
    let row = face.parentElement;
    while (row && row !== own && !row.textContent.includes("Agente propio")) row = row.parentElement;
    return row && row !== own && !row.textContent.includes("Ventas") ? face : null;
  }).find(Boolean);
  assert.ok(mio, "the own agent has an avatar in its row");
  assert.ok(mio.querySelector('svg[viewBox="0 0 64 64"]'), "the own agent keeps its planet");
  assert.equal(mio.querySelector("svg[data-agent-face]"), null);
  assert.deepEqual(failures(app), []);
});
