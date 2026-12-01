import assert from "node:assert/strict";
import test from "node:test";
import { until } from "../helpers/desktop-account.mjs";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { boot as bootDesk, RESPONSES } from "../helpers/mount-guard.mjs";
import { installSessionsEdge } from "../helpers/web-sessions-edge.mjs";

installSessionsEdge();

const AGENTS = ["ventas", "direccion", "diseno", "finanzas", "rh"];
const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const SEEDED = [
  ".agents/paquetes.json",
  ".agents/skills/contexto-negocio/SKILL.md",
  ...AGENTS.map((a) => `.agents/agents/${a}/agent.md`),
  ".agents/agents/ventas/skills/atencion/SKILL.md",
];
const MANIFEST = JSON.stringify({ paquetes: { business: { version: "0.3.0", commit: "abc", agentes: AGENTS } } });

/** La web sin máquinas, con el repo `.agents/` del workspace 11 detrás del borde. */
async function openAgents(name, { role, seeded, seedStatus = "seeded", filesStatus = 200 }) {
  const state = { seeded, seedCalls: 0, agentReads: 0, seedKeys: [] };
  const fetcher = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? "GET").toUpperCase();
    if (url.origin === "http://localhost" && url.pathname.includes("/assets/")) return new Response("");
    if (url.pathname === "/v1/capabilities") return Response.json({ contract: "mvp-v1", items: [] });
    if (url.pathname === "/v1/identity/me") return Response.json({ id: "user_A", name: "Operator", workspace: "11", organizations: [] });
    if (url.pathname === "/v1/workspaces") return Response.json({ items: [{ id: "11", org: "org_A", name: "W", role }], next_cursor: null });
    if (url.pathname === "/v1/identity/csrf") return Response.json({ csrf_token: "bound" });
    if (url.pathname === "/v1/machines") return Response.json({ items: [], next_cursor: null });
    if (url.pathname === "/v1/workspaces/11/agents/files") {
      if (filesStatus !== 200) return Response.json({ code: "workspace_forbidden" }, { status: filesStatus });
      return Response.json({ commit: state.seeded ? "c1" : null, files: state.seeded ? SEEDED.map((path) => ({ path, oid: path, mode: "100644" })) : [] });
    }
    if (url.pathname === "/v1/workspaces/11/agents/file") {
      const path = url.searchParams.get("path");
      if (path?.endsWith("/agent.md")) state.agentReads++;
      if (!state.seeded) return Response.json({ code: "not_found" }, { status: 404 });
      const content = path === ".agents/paquetes.json" ? MANIFEST : `---\nname: x\ndescription: Descripción de ${path}\n---\n`;
      return Response.json({ path, ref: "main", oid: "o", encoding: "base64", content: b64(content), mode: "100644" });
    }
    if (url.pathname === "/v1/workspaces/11/agents/seed" && method === "POST") {
      state.seedCalls++;
      state.seedKeys.push(new Headers(init.headers).get("Idempotency-Key"));
      if (seedStatus === "lost") {
        // La primera siembra entra pero su respuesta se pierde; la segunda ve el repo ya sembrado.
        const first = !state.seeded;
        state.seeded = true;
        if (first) return Response.json({ code: "unavailable" }, { status: 503 });
        return Response.json({ status: "already_populated", commit: "c1", files_seeded: 0, template_repo: "template-business" });
      }
      if (seedStatus === "seeded") state.seeded = true;
      return Response.json({ status: seedStatus, commit: state.seeded ? "c1" : null, files_seeded: state.seeded ? SEEDED.length : 0, template_repo: "template-business" });
    }
    return new Response(null, { status: 404 });
  };
  fetcher.__jsdomApp = true;
  globalThis.fetch = fetcher;
  const app = await boot("listo", name, {}, undefined, {}, { web: true });
  const doc = app.w.document;
  assert.ok(await until(() => doc.querySelector('button[aria-label="Configuración"]')), "settings trigger");
  doc.querySelector('button[aria-label="Configuración"]').click();
  assert.ok(await until(() => doc.getElementById("cfg-tab-agents-skills")), "settings dialog opens");
  doc.getElementById("cfg-tab-agents-skills").click();
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"]')), "package section renders");
  return { app, doc, state };
}

const failures = (app) => app.failures.filter((msg) => !msg.includes("Not implemented: HTMLCanvasElement"));

test("an installed Business package shows Installed and its agents are workspace agents in Settings and «Tus agentes» (web, 0 machines)", async (t) => {
  const { app, doc, state } = await openAgents("agent-packages-installed", { role: "member", seeded: true });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"][data-installed="true"]')), "detected as installed");
  const row = doc.querySelector('[data-agent-package="business"]');
  assert.ok(row.textContent.includes("Instalado"));
  assert.ok(row.textContent.includes("v0.3.0"));
  assert.equal(doc.querySelector('[data-testid="agent-package-install"]'), null, "no install button once installed");
  assert.ok(row.textContent.includes("@ventas"), "the card lists its agents");
  await sleep(100);
  // Agentes del workspace como cualquier otro (Alejandro, 2026-11-30): sin máquina, salen del repo de la cuenta, con su marca y sin pastilla de nivel.
  assert.ok(await until(() => doc.querySelectorAll('[aria-labelledby="agents-own"] [data-account-agent]').length === AGENTS.length), "package agents are listed in «Agentes del workspace»");
  assert.equal(doc.querySelectorAll('[aria-labelledby="agents-own"] [data-agent-package-mark="business"]').length, AGENTS.length, "each one carries its package mark");
  assert.equal(doc.querySelectorAll('[aria-labelledby="agents-own"] [data-agent-origin-badge]').length, 0, "no visible origin badge in Settings");
  assert.equal(doc.querySelectorAll('[aria-labelledby="agents-own"] [data-agent-origin="workspace"]').length, AGENTS.length, "origin stays tracked as data attribute");
  assert.equal(doc.body.textContent.includes("Todavía no tienes agentes propios"), false, "no empty state with package agents");
  const agentsToggle = doc.querySelector('[data-rail-section-toggle="agents"][aria-expanded="false"]');
  if (agentsToggle) agentsToggle.click();
  assert.ok(await until(() => doc.querySelectorAll('[data-dock-agent][data-dock-package="business"]').length === AGENTS.length), "«Tus agentes» lists them from the account with their mark");
  assert.equal(doc.querySelectorAll('[data-dock-agent][data-dock-origin="workspace"]').length, AGENTS.length, "origin stays tracked on the card");
  assert.equal(doc.querySelectorAll('[data-dock-agent] [data-dock-origin]').length, 0, "no visible Workspace badge in the rail");
  const dockTexts = [...doc.querySelectorAll('[data-dock-agent]')].map((el) => el.getAttribute("aria-label") ?? el.textContent);
  for (const label of ["Ventas", "Operaciones", "Marketing", "Finanzas", "RRHH"]) {
    assert.ok(dockTexts.some((txt) => txt.includes(label)), `«Tus agentes» shows display name ${label}`);
  }
  assert.ok(dockTexts.every((txt) => !txt.includes("Workspace")), "no card renders the Workspace badge text");
  assert.equal(state.agentReads, 0, "agent.md files are not read until the detail opens");
  const detail = [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === "Ver detalle");
  detail.click();
  assert.ok(await until(() => [...doc.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Descripción de .agents/agents/ventas/agent.md"))), "detail shows real agent descriptions");
  assert.equal([...doc.querySelectorAll('[role="dialog"] [data-package-agent]')].length, AGENTS.length, "the package agents live in its detail");
  assert.equal(state.agentReads, AGENTS.length);
  assert.deepEqual(failures(app), []);
});

test("a member sees Install disabled with the reason; nothing is sent", async (t) => {
  const { app, doc, state } = await openAgents("agent-packages-member", { role: "member", seeded: false });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const button = await until(() => doc.querySelector('[data-testid="agent-package-install"]'));
  assert.ok(button, "install button");
  const install = doc.querySelector('[data-testid="agent-package-install"]');
  assert.equal(install.disabled, true);
  assert.ok(doc.querySelector('[data-testid="agent-package-install-reason"]')?.textContent.includes("owner o un admin"));
  install.click();
  await sleep(100);
  assert.equal(state.seedCalls, 0);
  assert.deepEqual(failures(app), []);
});

test("an owner installs in one click: POST seed, then the card turns Installed", async (t) => {
  const { app, doc, state } = await openAgents("agent-packages-owner", { role: "owner", seeded: false });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => doc.querySelector('[data-testid="agent-package-install"]:not([disabled])')), "enabled for owner");
  doc.querySelector('[data-testid="agent-package-install"]').click();
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"][data-installed="true"]')), "installed after seeding");
  assert.equal(state.seedCalls, 1);
  assert.deepEqual(failures(app), []);
});

test("template_empty keeps it not installed and says the package is not published yet", async (t) => {
  const { app, doc } = await openAgents("agent-packages-template-empty", { role: "admin", seeded: false, seedStatus: "template_empty" });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => doc.querySelector('[data-testid="agent-package-install"]:not([disabled])')));
  doc.querySelector('[data-testid="agent-package-install"]').click();
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"] [role="status"]')?.textContent.includes("todavía no está publicado")));
  assert.deepEqual(failures(app), []);
});

test("a lost seed reply is retried with the same key and already_populated ends Installed, not manifest_broken", async (t) => {
  const { app, doc, state } = await openAgents("agent-packages-lost-reply", { role: "owner", seeded: false, seedStatus: "lost" });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => doc.querySelector('[data-testid="agent-package-install"]:not([disabled])')));
  doc.querySelector('[data-testid="agent-package-install"]').click();
  assert.ok(await until(() => doc.querySelector('[data-agent-package="business"][data-installed="true"]'), 15_000), "installed after re-reading the tree");
  assert.equal(state.seedCalls, 2);
  assert.ok(state.seedKeys.every(Boolean), "every seed carries an Idempotency-Key");
  assert.equal(new Set(state.seedKeys).size, 1, "both seeds carry the same Idempotency-Key");
  assert.equal(doc.body.textContent.includes("faltan sus archivos"), false, "a re-read that detects the package is Installed, not manifest_broken");
  assert.deepEqual(failures(app), []);
});

test("a forbidden read explains the role instead of a generic error", async (t) => {
  const { app, doc } = await openAgents("agent-packages-forbidden", { role: "member", seeded: false, filesStatus: 403 });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  assert.ok(await until(() => doc.querySelector('[data-testid="agent-packages-forbidden"]')?.textContent.includes("Tu rol en este workspace")));
  assert.equal(doc.body.textContent.includes("No se pudieron leer los paquetes"), false);
  assert.deepEqual(failures(app), []);
});

/**
 * Desk con máquina: la máquina lista `ventas` (del paquete Business) y un agente propio. Esté como
 * esté el repo de la cuenta, `ventas` es un agente del workspace con su marca y la tarjeta del
 * paquete lo muestra con «Abrir perfil».
 */
async function openDeskAgents(name, files, { repository = [] } = {}) {
  const workspaces = { workspaces: [{ id: "w1", name: "Acme", context_root: null, sessions: 0, account: { org: "org-w1", account_id: "ctx-w1" } }], active: "w1" };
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
      if (args.path === "/v1/workspaces/w1/agents/files") return files;
      if (args.path.startsWith("/v1/workspaces/w1/agents/file?path=")) {
        const path = decodeURIComponent(args.path.slice("/v1/workspaces/w1/agents/file?path=".length));
        const content = path === ".agents/paquetes.json" ? MANIFEST : `---\nname: x\ndescription: Descripción de ${path}\n---\n`;
        return { status: 200, body: { path, ref: "main", oid: "o", encoding: "base64", content: b64(content), mode: "100644" } };
      }
      return { status: 404, body: {} };
    },
    list_machine_agents: () => ({
      own: [
        { agent: { name: "ventas", description: "Ventas", own: true, own_scope: { kind: "workspace" }, package: "business" }, profile: { display_name: null }, folders: ["/repo"] },
        { agent: { name: "mio", description: "Agente propio", own: true, own_scope: { kind: "workspace" } }, profile: { display_name: null }, folders: ["/repo"] },
      ],
      repository,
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

for (const [label, files] of [
  ["503", { status: 503, body: { code: "unavailable" } }],
  ["403", { status: 403, body: { code: "workspace_forbidden" } }],
  ["an empty repo", { status: 200, body: { commit: null, files: [] } }],
]) {
  test(`Desk with a machine: a package agent the machine lists is in the workspace list and keeps «Abrir perfil» when files answers ${label}`, async (t) => {
    const { app, doc } = await openDeskAgents(`agent-packages-desk-${label.replace(/\W+/g, "-")}`, files);
    t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
    const own = doc.querySelector('[aria-labelledby="agents-own"]');
    assert.ok(own.querySelector('[data-agent-entry="ventas"]')?.textContent.includes("Ventas"), "the package agent renders with its localized display name");
    assert.ok(own.querySelector('[data-agent-package-mark="business"]'), "with its package mark");
    assert.equal(own.querySelectorAll("[data-account-agent]").length, 0, "the machine lists it: no duplicate from the account");
    const card = doc.querySelector('[data-agent-package="business"]');
    assert.ok(card.querySelector('[data-testid="agent-package-agents"]')?.textContent.includes("@ventas"));
    const detail = [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "Ver detalle");
    assert.ok(detail, "the card always has «Ver detalle»");
    detail.click();
    assert.ok(await until(() => doc.querySelector('[role="dialog"] [data-package-agent="ventas"]')), "ventas is in the package detail");
    const ventas = doc.querySelector('[role="dialog"] [data-package-agent="ventas"]');
    assert.ok([...ventas.querySelectorAll("button")].some((b) => b.textContent.trim() === "Abrir perfil"), "«Abrir perfil» depends only on the machine");
    assert.deepEqual(failures(app), []);
  });
}

test("Desk: «Agentes del workspace» is the workspace context — a folder's repo «ventas» is not listed and does not shadow Business", async (t) => {
  const seeded = { status: 200, body: { commit: "c1", files: [".agents/paquetes.json", ...AGENTS.map((a) => `.agents/agents/${a}/agent.md`)].map((path) => ({ path, oid: path })) } };
  const repository = [
    { agent: { name: "ventas", description: "Ventas del repo", own: false, own_scope: null }, profile: { display_name: null }, folders: ["A"] },
    { agent: { name: "qa", description: "QA del repo", own: false, own_scope: null }, profile: { display_name: null }, folders: ["A"] },
  ];
  const { app, doc } = await openDeskAgents("agent-packages-desk-precedence", seeded, { repository });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const own = doc.querySelector('[aria-labelledby="agents-own"]');
  assert.ok(await until(() => own.querySelectorAll('[data-agent-entry="finanzas"]').length === 1), "account agents arrive");
  const ventas = own.querySelectorAll('[data-agent-entry="ventas"]');
  assert.equal(ventas.length, 1, "no duplicate across levels");
  assert.equal(ventas[0].getAttribute("data-agent-origin"), "workspace", "the workspace one (Danil Business), not folder A's repo copy");
  assert.ok(ventas[0].querySelector('[data-agent-package-mark="business"]'));
  assert.equal(ventas[0].querySelector("[data-agent-also-defined]"), null, "nothing shadows it in the workspace context");
  assert.equal(own.querySelector('[data-agent-entry="qa"]'), null, "repo agents are seen in their project, not here");
  assert.equal(own.querySelector('[data-agent-origin="repo"]'), null);
  assert.deepEqual(failures(app), []);
});
