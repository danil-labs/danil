import assert from "node:assert/strict";
import test from "node:test";
import {
  agentDescription,
  BUSINESS_AGENT_PACKAGE,
  detectPackage,
  installedSkills,
  installGate,
  readPackagesManifest,
} from "../../../../packages/features/settings/src/model/agent-packages.ts";
import {
  readWorkspaceAgentsFile,
  seedWorkspaceAgents,
  type WorkspaceAgentsSend,
  workspaceAgentsFiles,
} from "../../../../packages/platform-client/src/workspace-agents.ts";

const agentPaths = (names: readonly string[]) => names.map((n) => `.agents/agents/${n}/agent.md`);
const ALL = BUSINESS_AGENT_PACKAGE.agents.map((a) => a.name);
const MANIFEST = JSON.stringify({ paquetes: { business: { version: "0.3.0", commit: "abc", agentes: ALL } } });
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

test("detectPackage: an empty repo (migrated workspace never seeded) is not installed", () => {
  assert.deepEqual(detectPackage(BUSINESS_AGENT_PACKAGE, [], {}), { kind: "not_installed" });
});

test("detectPackage: the manifest marks it installed, with version and only the agents present", () => {
  const paths = [".agents/paquetes.json", ...agentPaths(["ventas", "direccion", "finanzas", "diseno"])];
  assert.deepEqual(detectPackage(BUSINESS_AGENT_PACKAGE, paths, readPackagesManifest(MANIFEST)), {
    kind: "installed",
    version: "0.3.0",
    agents: ["ventas", "direccion", "diseno", "finanzas"],
  });
});

test("detectPackage: without manifest, all five agent.md files mean installed (no version)", () => {
  assert.deepEqual(detectPackage(BUSINESS_AGENT_PACKAGE, agentPaths(ALL), {}), { kind: "installed", version: null, agents: ALL });
});

test("detectPackage: own agents with some business names but no manifest are not the package", () => {
  assert.deepEqual(detectPackage(BUSINESS_AGENT_PACKAGE, agentPaths(["ventas", "mi-agente"]), {}), { kind: "not_installed" });
});

test("readPackagesManifest tolerates garbage and unknown fields", () => {
  assert.deepEqual(readPackagesManifest("{not json"), {});
  assert.deepEqual(readPackagesManifest(JSON.stringify({ paquetes: [] })), {});
  assert.deepEqual(readPackagesManifest(JSON.stringify({ paquetes: { business: { agentes: ["ventas", 3], extra: true } } })), {
    business: { version: null, agents: ["ventas"] },
  });
});

test("installedSkills reads shared and per-agent skills from the tree", () => {
  const paths = [
    ".agents/skills/documentos-pdf/SKILL.md",
    ".agents/skills/documentos-pdf/scripts/pdf.py",
    ".agents/skills/contexto-negocio/SKILL.md",
    ".agents/agents/ventas/skills/atencion/SKILL.md",
    ".agents/agents/ventas/skills/ventas/SKILL.md",
  ];
  assert.deepEqual(installedSkills(paths), ["contexto-negocio", "documentos-pdf"]);
  assert.deepEqual(installedSkills(paths, "ventas"), ["atencion", "ventas"]);
  assert.deepEqual(installedSkills(paths, "rh"), []);
});

test("agentDescription reads the YAML front matter", () => {
  assert.equal(agentDescription("---\nname: ventas\ndescription: Ventas y atención.\n---\n\nCuerpo"), "Ventas y atención.");
  assert.equal(agentDescription('---\ndescription: "Con comillas"\n---\n'), "Con comillas");
  assert.equal(agentDescription("# sin encabezado"), null);
});

test("installGate: only owner and admin may install; the rest get a reason", () => {
  assert.deepEqual(installGate("owner"), { allowed: true });
  assert.deepEqual(installGate(" Admin "), { allowed: true });
  assert.deepEqual(installGate("member"), { allowed: false, reason: "admin_required" });
  assert.deepEqual(installGate(null), { allowed: false, reason: "role_unknown" });
});

function fakeSend(routes: Record<string, { status: number; body?: unknown } | Error>) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const send: WorkspaceAgentsSend = async (_context, method, path, body) => {
    calls.push({ method, path, body });
    const reply = routes[`${method} ${path}`];
    if (reply instanceof Error) throw { detail: "unavailable" };
    return reply ?? { status: 404, body: { code: "route_not_found" } };
  };
  return { send, calls };
}

test("workspace-agents client: files, file (base64 UTF-8) and seed over the edge", async () => {
  const { send, calls } = fakeSend({
    "GET /v1/workspaces/ws_1/agents/files": { status: 200, body: { commit: "c1", files: [{ path: ".agents/paquetes.json", oid: "o1", mode: "100644" }, { bad: true }] } },
    "GET /v1/workspaces/ws_1/agents/file?path=.agents%2Fpaquetes.json": { status: 200, body: { encoding: "base64", content: b64("{\"á\":1}"), oid: "o1" } },
    "POST /v1/workspaces/ws_1/agents/seed": { status: 200, body: { status: "seeded", commit: "c2", files_seeded: 40, template_repo: "template-business" } },
  });
  assert.deepEqual(await workspaceAgentsFiles(send, "ctx", "ws_1"), {
    kind: "ok",
    value: { commit: "c1", files: [{ path: ".agents/paquetes.json", oid: "o1", mode: "100644" }] },
  });
  assert.deepEqual(await readWorkspaceAgentsFile(send, "ctx", "ws_1", ".agents/paquetes.json"), { kind: "ok", value: "{\"á\":1}" });
  assert.deepEqual(await seedWorkspaceAgents(send, "ctx", "ws_1"), { kind: "ok", value: { status: "seeded", commit: "c2", files_seeded: 40 } });
  assert.deepEqual(calls.at(-1)?.body, { template: "business" });
});

test("workspace-agents client: a route the edge does not serve yet is not_yet (retry), a missing file is missing", async () => {
  const { send } = fakeSend({
    "GET /v1/workspaces/ws_1/agents/files": { status: 501, body: { code: "not_implemented" } },
    "GET /v1/workspaces/ws_1/agents/file?path=x": { status: 404, body: { code: "not_found" } },
    "POST /v1/workspaces/ws_2/agents/seed": new Error("offline"),
  });
  assert.deepEqual(await workspaceAgentsFiles(send, "ctx", "ws_1"), { kind: "not_yet" });
  assert.deepEqual(await seedWorkspaceAgents(send, "ctx", "ws_1"), { kind: "not_yet" }); // 404 route_not_found
  assert.deepEqual(await seedWorkspaceAgents(send, "ctx", "ws_2"), { kind: "not_yet" });
  assert.deepEqual(await readWorkspaceAgentsFile(send, "ctx", "ws_1", "x"), { kind: "missing" });
});

test("workspace-agents client: 403 admin_required is forbidden and bad scope never calls the edge", async () => {
  const { send, calls } = fakeSend({
    "POST /v1/workspaces/ws_1/agents/seed": { status: 403, body: { code: "admin_required" } },
  });
  assert.deepEqual(await seedWorkspaceAgents(send, "ctx", "ws_1"), { kind: "forbidden", code: "admin_required" });
  const before = calls.length;
  assert.equal((await workspaceAgentsFiles(send, "ctx", "../x")).kind, "error");
  assert.equal(calls.length, before);
});
