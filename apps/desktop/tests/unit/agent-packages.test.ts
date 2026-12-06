import assert from "node:assert/strict";
import test from "node:test";
import { acquireAgentPackages, agentPackagesController, SEED_ATTEMPTS } from "../../../../packages/features/settings/src/agent-packages.ts";
import { LOAD_ATTEMPTS } from "../../../../packages/features/settings/src/queries/agent-packages-controller.ts";
import {
  agentDescription,
  agentEntryKey,
  agentLabelKey,
  packageAgentLabelKey,
  agentOrigin,
  agentProject,
  agentsOf,
  BUSINESS_AGENT_PACKAGE,
  describeAlsoIn,
  detectPackage,
  installedSkills,
  installGate,
  readPackagesManifest,
  repoAgents,
  resolveAgentsInContext,
  sharedSkills,
  versionOf,
  winnersIn,
} from "../../../../packages/features/settings/src/model/agent-packages.ts";
import { installAgentPackage, loadAgentCatalog, loadAgentPackages, type CatalogSnapshot, type PackagesScope } from "../../../../packages/features/settings/src/queries/agent-packages.ts";
import { parseSnapshot, storageCatalogCache, type CatalogCache } from "../../../../packages/features/settings/src/queries/agent-packages-cache.ts";
import {
  readWorkspaceAgentsFile,
  seedWorkspaceAgents,
  type WorkspaceAgentsSend,
  workspaceAgentsFiles,
} from "../../../../packages/platform-client/src/workspace-agents.ts";

const agentPaths = (names: readonly string[]) => names.map((n) => `.agents/agents/${n}/agent.md`);
const ALL = [...BUSINESS_AGENT_PACKAGE.agents];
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
  const calls: { method: string; path: string; body?: unknown; key?: string }[] = [];
  const send: WorkspaceAgentsSend = async (_context, method, path, body, key) => {
    calls.push({ method, path, body, key });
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
  assert.deepEqual(await seedWorkspaceAgents(send, "ctx", "ws_1"), { kind: "ok", value: { status: "seeded", commit: "c2", files_seeded: 40, template_repo: "template-business" } });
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

test("workspace-agents client: 401 is the session (error), never «your role» (forbidden)", async () => {
  const { send } = fakeSend({ "GET /v1/workspaces/ws_1/agents/files": { status: 401, body: { code: "session_expired" } } });
  assert.deepEqual(await workspaceAgentsFiles(send, "ctx", "ws_1"), { kind: "error", code: "session_expired" });
});

test("installGate: a role still being read waits without a reason", () => {
  assert.deepEqual(installGate(undefined), { allowed: false, reason: "role_pending" });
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

const FILES = "GET /v1/workspaces/ws_1/agents/files";
const MANIFEST_FILE = "GET /v1/workspaces/ws_1/agents/file?path=.agents%2Fpaquetes.json";
const SEED = "POST /v1/workspaces/ws_1/agents/seed";
const tree = (paths: readonly string[]) => ({ status: 200, body: { commit: paths.length ? "c1" : null, files: paths.map((path) => ({ path, oid: path })) } });
const scopeOf = (send: WorkspaceAgentsSend, role: string | null = "owner"): PackagesScope => ({ context: "ctx", workspace: "ws_1", send, role });

test("model helpers: agents, version, shared skills and label keys come from one place", () => {
  const installed = { pkg: BUSINESS_AGENT_PACKAGE, state: { kind: "installed" as const, version: "0.3.0", agents: ["ventas"] }, paths: [".agents/skills/x/SKILL.md"] };
  const fresh = { pkg: BUSINESS_AGENT_PACKAGE, state: { kind: "not_installed" as const }, paths: [] };
  assert.deepEqual(agentsOf(installed), ["ventas"]);
  assert.deepEqual(agentsOf(fresh), ALL);
  assert.equal(versionOf(installed), "0.3.0");
  assert.equal(versionOf(fresh), null);
  assert.deepEqual(sharedSkills(installed), ["x"]);
  assert.deepEqual(sharedSkills(fresh), [...BUSINESS_AGENT_PACKAGE.skills]);
  assert.equal(agentLabelKey(BUSINESS_AGENT_PACKAGE, "rh"), "agent_packages.catalog.business.agents.rh");
  assert.equal(agentLabelKey(BUSINESS_AGENT_PACKAGE, "mi-agente"), null);
  assert.equal(packageAgentLabelKey("business", "rh"), "agent_packages.catalog.business.agents.rh");
  assert.equal(packageAgentLabelKey(null, "rh"), null);
});

test("loadAgentPackages: a listed manifest that cannot be read is not_yet, never «no manifest»", async () => {
  const { send } = fakeSend({ [FILES]: tree([".agents/paquetes.json", ".agents/agents/ventas/agent.md"]), [MANIFEST_FILE]: { status: 503 } });
  assert.deepEqual(await loadAgentPackages(scopeOf(send)), { kind: "not_yet" });
});

test("loadAgentPackages: forbidden keeps the edge code and does not read agent.md files", async () => {
  const denied = fakeSend({ [FILES]: { status: 403, body: { code: "workspace_forbidden" } } });
  assert.deepEqual(await loadAgentPackages(scopeOf(denied.send)), { kind: "forbidden", code: "workspace_forbidden" });
  const ok = fakeSend({ [FILES]: tree([".agents/paquetes.json", ...agentPaths(ALL)]), [MANIFEST_FILE]: { status: 200, body: { content: b64(MANIFEST) } } });
  const view = await loadAgentPackages(scopeOf(ok.send));
  assert.equal(view.kind, "ready");
  assert.deepEqual(ok.calls.map((c) => c.path), ["/v1/workspaces/ws_1/agents/files", "/v1/workspaces/ws_1/agents/file?path=.agents%2Fpaquetes.json"]);
});

test("loadAgentCatalog: the manifest and each agent.json are read together; a passing failure is retried without holding the list, a missing file is not", async () => {
  const config = (agent: string) => `GET /v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(`.agents/agents/${agent}/agent.json`)}`;
  const json = (icon: string) => ({ status: 200, body: { content: b64(JSON.stringify({ extensions: { danil: { version: 1, icon } } })) } });
  const { send: base, calls } = fakeSend({
    [FILES]: tree([...agentPaths(["ventas", "rh", "diseno", "mio"]), ".agents/agents/ventas/agent.json", ".agents/agents/rh/agent.json", ".agents/agents/diseno/agent.json"]),
    [config("rh")]: json("heart"),
    [config("diseno")]: { status: 404, body: { code: "not_found" } },
  });
  // `ventas`: el borde falla una vez (503) y luego contesta.
  let ventasReads = 0;
  const send: WorkspaceAgentsSend = async (context, method, path, body, key) => {
    if (`${method} ${path}` === config("ventas")) {
      calls.push({ method, path });
      return ++ventasReads === 1 ? { status: 503 } : json("bubble");
    }
    return base(context, method, path, body, key);
  };
  const early: (string | null)[][] = [];
  const read = await loadAgentCatalog(scopeOf(send), null, (view) => early.push(view.agents.map((a) => a.icon ?? null)));
  assert.equal(read.view.kind, "ready");
  if (read.view.kind !== "ready") return;
  const icons = Object.fromEntries(read.view.agents.map((a) => [a.name, a.icon]));
  assert.deepEqual(icons, { ventas: "bubble", rh: "heart", diseno: null, mio: null });
  assert.equal(early.length, 1, "the list is published once before the retried agent.json answers");
  assert.equal(ventasReads, 2, "a passing failure is retried");
  assert.equal(calls.filter((c) => c.path.includes("diseno")).length, 1, "a missing agent.json is read once");
  assert.equal(calls.filter((c) => c.path.includes("mio")).length, 0, "an agent without agent.json is not read");
  assert.deepEqual(Object.keys(read.snapshot?.icons ?? {}).sort(), ["diseno", "rh", "ventas"], "the snapshot keeps every agent.json that answered");
});

test("loadAgentCatalog: with the last good read, the same commit asks nothing else and a new one only the files whose oid changed", async () => {
  const files = [".agents/paquetes.json", ...agentPaths(["ventas", "rh"]), ".agents/agents/ventas/agent.json", ".agents/agents/rh/agent.json"];
  const known: CatalogSnapshot = {
    commit: "c1",
    files: files.map((path) => ({ path, oid: path })),
    manifest: { oid: ".agents/paquetes.json", text: MANIFEST },
    icons: { ventas: { oid: ".agents/agents/ventas/agent.json", icon: "bubble" }, rh: { oid: ".agents/agents/rh/agent.json", icon: "heart" } },
  };
  const same = fakeSend({ [FILES]: tree(files) });
  const unchanged = await loadAgentCatalog(scopeOf(same.send), known);
  assert.equal(unchanged.unchanged, true);
  assert.deepEqual(same.calls.map((c) => c.path), ["/v1/workspaces/ws_1/agents/files"], "one request");
  assert.deepEqual(unchanged.view.kind === "ready" && unchanged.view.agents.map((a) => [a.name, a.icon]), [["ventas", "bubble"], ["rh", "heart"]]);
  const changed = fakeSend({
    [FILES]: { status: 200, body: { commit: "c2", files: files.map((path) => ({ path, oid: path.endsWith("rh/agent.json") ? "new" : path })) } },
    [`GET /v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(".agents/agents/rh/agent.json")}`]: { status: 200, body: { content: b64(JSON.stringify({ extensions: { danil: { icon: "cloud" } } })) } },
  });
  const next = await loadAgentCatalog(scopeOf(changed.send), known);
  assert.deepEqual(changed.calls.map((c) => c.path), ["/v1/workspaces/ws_1/agents/files", `/v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(".agents/agents/rh/agent.json")}`], "only the agent.json whose oid changed");
  assert.equal(next.view.kind === "ready" && next.view.agents.find((a) => a.name === "rh")?.icon, "cloud");
  assert.equal(next.snapshot?.commit, "c2");
});

/** Un almacenamiento en memoria con la forma de `localStorage`. */
function memoryCache(): CatalogCache & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  const inner = storageCatalogCache({ getItem: (k) => raw.get(k) ?? null, setItem: (k, v) => void raw.set(k, v) });
  return { ...inner, raw };
}

test("controller: the last good read paints at once and the refresh waits for idle, one request when the commit did not change", async () => {
  const files = [".agents/paquetes.json", ...agentPaths(["ventas"]), ".agents/agents/ventas/agent.json"];
  const routes = {
    [FILES]: tree(files),
    [MANIFEST_FILE]: { status: 200, body: { content: b64(MANIFEST) } },
    [`GET /v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(".agents/agents/ventas/agent.json")}`]: { status: 200, body: { content: b64(JSON.stringify({ extensions: { danil: { icon: "bubble" } } })) } },
  };
  const cache = memoryCache();
  const first = fakeSend(routes);
  const cold = agentPackagesController({ schedule: manualClock().schedule, cache });
  cold.setScope(scopeOf(first.send));
  await settle();
  assert.equal(first.calls.length, 3, "a first visit reads the tree, the manifest and the agent.json");
  cold.dispose();
  assert.equal(cache.raw.size, 1, "the good read is kept");
  assert.ok(parseSnapshot([...cache.raw.values()][0]), "in a shape that reads back");

  const again = fakeSend(routes);
  const idle = manualClock();
  const warm = agentPackagesController({ schedule: manualClock().schedule, cache, idle: (run) => idle.schedule(run, 0) });
  warm.setScope(scopeOf(again.send));
  const view = warm.get().view;
  assert.equal(view?.kind, "ready", "painted from the last good read, before any request");
  assert.equal(view?.kind === "ready" && view.agents[0]?.icon, "bubble", "with its declared face");
  assert.equal(again.calls.length, 0, "nothing is asked before idle");
  await idle.tick();
  assert.deepEqual(again.calls.map((c) => c.path), ["/v1/workspaces/ws_1/agents/files"], "the refresh is one request");
  assert.equal(warm.get().view, view, "the same commit does not republish the view");
  warm.dispose();
});

test("installAgentPackage: sends the attempt key; already_populated re-reads the tree before saying manifest_broken", async () => {
  // Nuestra propia siembra cuya respuesta se perdió: el árbol ya trae el paquete.
  const lost = fakeSend({ [SEED]: { status: 200, body: { status: "already_populated", commit: "c1" } }, [FILES]: tree(agentPaths(ALL)) });
  assert.deepEqual(await installAgentPackage(scopeOf(lost.send), "key-1"), { kind: "installed" });
  assert.equal(lost.calls[0]?.key, "key-1");
  // El manifiesto dice que está, pero sus archivos no (o el manifiesto está dañado): hace falta soporte.
  const own = fakeSend({ [SEED]: { status: 200, body: { status: "already_populated", commit: "c1" } }, [FILES]: tree(agentPaths(["mi-agente"])) });
  assert.deepEqual(await installAgentPackage(scopeOf(own.send), "key-2"), { kind: "manifest_broken" });
  const offline = fakeSend({ [SEED]: { status: 200, body: { status: "already_populated", commit: "c1" } }, [FILES]: { status: 503 } });
  assert.deepEqual(await installAgentPackage(scopeOf(offline.send), "key-3"), { kind: "not_yet" });
});

function manualClock() {
  const queue: { run: () => void; ms: number; live: boolean }[] = [];
  return {
    schedule: (run: () => void, ms: number) => {
      const item = { run, ms, live: true };
      queue.push(item);
      return { cancel: () => { item.live = false; } };
    },
    pending: () => queue.filter((q) => q.live).length,
    async tick() {
      const item = queue.find((q) => q.live);
      if (!item) return false;
      item.live = false;
      item.run();
      await settle();
      return true;
    },
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test("controller: one Idempotency-Key per install attempt, a capped number of automatic retries, then a manual retry", async () => {
  const { send, calls } = fakeSend({ [FILES]: tree([]), [SEED]: { status: 503 } });
  const clock = manualClock();
  let keys = 0;
  const controller = agentPackagesController({ schedule: clock.schedule, newKey: () => `k${++keys}` });
  controller.setScope(scopeOf(send));
  await settle();
  assert.equal(controller.get().view?.kind, "ready");
  controller.install();
  await settle();
  while (await clock.tick());
  const seeds = calls.filter((c) => c.method === "POST");
  assert.equal(seeds.length, SEED_ATTEMPTS);
  assert.deepEqual([...new Set(seeds.map((c) => c.key))], ["k1"], "every retry of the attempt repeats its key");
  assert.equal(controller.get().installing, false);
  assert.equal(controller.get().notice, "retry_exhausted");
  controller.install();
  await settle();
  assert.equal(calls.filter((c) => c.method === "POST").at(-1)?.key, "k2", "a manual retry is a new attempt");
  controller.dispose();
});

test("controller: changing workspace during an install drops it (no stuck «Installing…»)", async () => {
  const { send } = fakeSend({ [FILES]: tree([]), [SEED]: { status: 503 } });
  const clock = manualClock();
  const controller = agentPackagesController({ schedule: clock.schedule });
  controller.setScope(scopeOf(send));
  await settle();
  controller.install();
  await settle();
  assert.equal(controller.get().installing, true);
  controller.setScope({ ...scopeOf(send), workspace: "ws_2" });
  assert.equal(controller.get().installing, false);
  assert.equal(controller.get().notice, null);
  controller.dispose();
});

test("controller: agent.md descriptions are read only on describe (opening the detail)", async () => {
  const { send, calls } = fakeSend({
    [FILES]: tree(agentPaths(ALL)),
    ...Object.fromEntries(ALL.map((a) => [`GET /v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(`.agents/agents/${a}/agent.md`)}`, { status: 200, body: { content: b64(`---\ndescription: Soy ${a}\n---\n`) } }])),
  });
  const controller = agentPackagesController({ schedule: manualClock().schedule });
  controller.setScope(scopeOf(send, "member"));
  await settle();
  assert.equal(calls.filter((c) => c.path.includes("agent.md")).length, 0);
  await controller.describe();
  assert.equal(calls.filter((c) => c.path.includes("agent.md")).length, ALL.length);
  assert.equal(controller.get().descriptions.ventas, "Soy ventas");
  assert.equal(controller.get().role, "member");
  controller.dispose();
});

test("controller: waits for declared agent.json icons before publishing ready view (no planet flash)", async () => {
  const configPath = `GET /v1/workspaces/ws_1/agents/file?path=${encodeURIComponent(".agents/agents/direccion/agent.json")}`;
  let releaseIcon!: () => void;
  const iconGate = new Promise<void>((resolve) => { releaseIcon = resolve; });
  const { send: base } = fakeSend({
    [FILES]: tree([".agents/paquetes.json", ".agents/agents/direccion/agent.md", ".agents/agents/direccion/agent.json"]),
    [MANIFEST_FILE]: { status: 200, body: { content: b64(MANIFEST) } },
  });
  const send: WorkspaceAgentsSend = async (context, method, path, body, key) => {
    if (`${method} ${path}` === configPath) {
      await iconGate;
      return { status: 200, body: { content: b64(JSON.stringify({ extensions: { danil: { version: 1, icon: "cloud" } } })) } };
    }
    return base(context, method, path, body, key);
  };
  const seenViews: (string | null)[] = [];
  const controller = agentPackagesController({ schedule: manualClock().schedule });
  controller.subscribe(() => {
    const view = controller.get().view;
    if (view?.kind === "ready") seenViews.push(view.agents.find((a) => a.name === "direccion")?.icon ?? null);
  });
  controller.setScope(scopeOf(send));
  await settle();
  assert.equal(controller.get().view, null, "view stays pending while agent.json icons are still loading");
  assert.deepEqual(seenViews, [], "never publishes a ready view with icon: null");
  releaseIcon();
  await settle();
  assert.equal(controller.get().view?.kind, "ready");
  assert.deepEqual(seenViews, ["cloud"], "first ready view already carries the declared icon");
  controller.dispose();
});

test("repoAgents: every agent.md of the repo is a workspace agent, marked with the package that brought it", () => {
  const paths = [".agents/paquetes.json", ...agentPaths([...ALL, "mio"]), ".agents/agents/ventas/skills/x/SKILL.md"];
  const manifest = readPackagesManifest(MANIFEST);
  const rows = [{ pkg: BUSINESS_AGENT_PACKAGE, state: detectPackage(BUSINESS_AGENT_PACKAGE, paths, manifest), paths }];
  const agents = repoAgents(paths, rows, manifest);
  assert.deepEqual(agents.find((a) => a.name === "mio"), { name: "mio", package: null });
  assert.equal(agents.filter((a) => a.package === "business").length, ALL.length);
});

test("agentOrigin: the engine level wins; without it, own_scope; an unknown scope is null (no badge, never wins)", () => {
  assert.equal(agentOrigin({ level: "project", own_scope: { kind: "workspace" } }), "project");
  assert.equal(agentOrigin({ own_scope: { kind: "workspace" } }), "workspace");
  assert.equal(agentOrigin({ own_scope: { kind: "project" } }), "project");
  assert.equal(agentOrigin({ own_scope: null }), "repo", "only an explicit null scope is repo");
  assert.equal(agentOrigin({}), null);
  assert.equal(agentOrigin({ own_scope: { kind: "folder" } }), null);
});

type Level = "repo" | "project" | "workspace";
/** Una entrada de la máquina: `project` es la carpeta que la declara (no cuenta en el workspace). */
const entry = (name: string, origin: Level | null, project: string | null = null, { shadowedBy = null, pkg = null }: { shadowedBy?: Level | null; pkg?: string | null } = {}) =>
  ({ name, origin, shadowedBy, package: pkg, project: origin === "workspace" ? null : project, item: `${origin ?? "?"}:${project ?? ""}:${name}` });
const BUSINESS_ACCOUNT = [{ name: "ventas", package: "business" }, { name: "rh", package: "business" }];
const shownOf = (merged: { name: string; origin: Level | null; package: string | null; item: unknown }[]) => merged.map((m) => [m.name, m.origin, m.package, m.item]);
const WORDS = {
  origin: (o: string) => ({ repo: "Repo", project: "Proyecto", workspace: "Workspace" })[o]!,
  mark: (p: string | null) => (p === "business" ? "Danil Business" : null),
  line: (levels: string, winner: string) => `También definido en ${levels}, tapado por ${winner}`,
};

test("resolveAgentsInContext: without a project only workspace agents are visible (no global agents)", () => {
  const listed = [entry("ventas", "repo", "A"), entry("plan", "project", "A"), entry("rh", "workspace", null, { pkg: "business" }), entry("mio", "workspace")];
  const merged = resolveAgentsInContext(listed, BUSINESS_ACCOUNT, {});
  assert.deepEqual(shownOf(merged), [
    ["rh", "workspace", "business", "workspace::rh"],
    ["mio", "workspace", null, "workspace::mio"],
    ["ventas", "workspace", "business", null],
  ], "the repo and project agents of folder A are not in the workspace context; the account's ventas is pending sync");
  assert.equal(merged.find((m) => m.name === "ventas")?.pendingSync, true);
  assert.deepEqual(resolveAgentsInContext(listed, [], { project: null }).map((m) => m.name), ["rh", "mio"], "null and missing project are the same context");
});

test("resolveAgentsInContext: in project A a repo «ventas» shadows the workspace one; project B still sees the workspace one", () => {
  const listed = [entry("ventas", "workspace", null, { pkg: "business" }), entry("ventas", "repo", "A"), entry("plan", "project", "A"), entry("plan", "workspace")];
  const a = resolveAgentsInContext(listed, BUSINESS_ACCOUNT, { project: "A" });
  assert.deepEqual(shownOf(a), [
    ["ventas", "repo", null, "repo:A:ventas"],
    ["plan", "project", null, "project:A:plan"],
    ["rh", "workspace", "business", null],
  ]);
  const ventas = a.find((m) => m.name === "ventas")!;
  assert.equal(ventas.project, "A");
  assert.deepEqual(ventas.alsoIn, [{ origin: "workspace", package: "business" }]);
  assert.equal(describeAlsoIn(ventas, WORDS), "También definido en Workspace (Danil Business), tapado por Repo");
  const b = resolveAgentsInContext(listed, BUSINESS_ACCOUNT, { project: "B" });
  assert.deepEqual(shownOf(b), [
    ["ventas", "workspace", "business", "workspace::ventas"],
    ["plan", "workspace", null, "workspace::plan"],
    ["rh", "workspace", "business", null],
  ], "folder A's repo agent never shadows or affects folder B");
  assert.deepEqual(b.find((m) => m.name === "ventas")?.alsoIn, []);
  assert.equal(describeAlsoIn(b[0], WORDS), null);
});

test("resolveAgentsInContext: the engine's shadowed_by only counts when the shadowing level is in the same context", () => {
  // `list_agents {project: A}` marca el `ventas` del workspace como tapado por el repo de A; en B no hay repo que lo tape.
  const listed = [entry("ventas", "workspace", null, { shadowedBy: "repo" }), entry("ventas", "repo", "A")];
  assert.deepEqual(resolveAgentsInContext(listed, [], { project: "A" }).map((m) => m.item), ["repo:A:ventas"]);
  assert.deepEqual(resolveAgentsInContext(listed, [], { project: "B" }).map((m) => m.item), ["workspace::ventas"]);
  assert.deepEqual(resolveAgentsInContext(listed, [], {}).map((m) => m.item), ["workspace::ventas"]);
  // Dentro del contexto, lo que marca el motor manda (aunque contradiga el respaldo), y nunca hay dos ganadores.
  assert.deepEqual(resolveAgentsInContext([entry("x", "repo", "A", { shadowedBy: "project" }), entry("x", "project", "A")], [], { project: "A" }).map((m) => m.item), ["project:A:x"]);
  assert.deepEqual(resolveAgentsInContext([entry("y", "workspace"), entry("y", "project", "A"), entry("y", "repo", "A", { shadowedBy: "project" })], [], { project: "A" }).map((m) => m.item), ["project:A:y"]);
  // Un nivel desconocido nunca gana a uno conocido.
  assert.deepEqual(resolveAgentsInContext([entry("z", null), entry("z", "workspace")], [], {}).map((m) => m.item), ["workspace::z"]);
});

test("resolveAgentsInContext: Business is never a project level — a package only marks workspace entries", () => {
  // Una copia del paquete en el repo o la instalación de una carpeta es de esa carpeta, sin la marca del paquete.
  const listed = [entry("ventas", "repo", "A", { pkg: "business" }), entry("rh", "project", "A", { pkg: "business" })];
  const a = resolveAgentsInContext(listed, BUSINESS_ACCOUNT, { project: "A" });
  assert.deepEqual(a.map((m) => [m.name, m.origin, m.package]), [["ventas", "repo", null], ["rh", "project", null]]);
  assert.deepEqual(a.map((m) => m.alsoIn), [[{ origin: "workspace", package: "business" }], [{ origin: "workspace", package: "business" }]], "the Business ones stay at workspace level");
  for (const context of [{}, { project: "A" }, { project: "B" }]) {
    const merged = resolveAgentsInContext(listed, BUSINESS_ACCOUNT, context);
    assert.ok(merged.filter((m) => m.package === "business").every((m) => m.origin === "workspace" && m.project === null), JSON.stringify(context));
  }
  assert.deepEqual(resolveAgentsInContext(listed, BUSINESS_ACCOUNT, { project: "B" }).map((m) => [m.name, m.origin, m.package]), [["ventas", "workspace", "business"], ["rh", "workspace", "business"]]);
});

test("resolveAgentsInContext: machine + account repo, package completed, no duplicate for a listed workspace agent", () => {
  const repo = [{ name: "ventas", package: "business" }, { name: "rh", package: "business" }, { name: "direccion", package: "business" }];
  const merged = resolveAgentsInContext([entry("ventas", "repo", "A"), entry("rh", "workspace"), entry("mio", "workspace")], repo, { project: "A" });
  assert.deepEqual(merged.map((m) => [m.name, m.origin, m.package, m.item, m.pendingSync]), [
    ["ventas", "repo", null, "repo:A:ventas", false],
    ["rh", "workspace", "business", "workspace::rh", false],
    ["mio", "workspace", null, "workspace::mio", false],
    ["direccion", "workspace", "business", null, true],
  ], "the package is completed from the repo; the account-only one is pending sync; no duplicate for rh");
  assert.deepEqual(merged[0].alsoIn, [{ origin: "workspace", package: "business" }]);
});

test("acquireAgentPackages: the rail and Settings share one state per (context, workspace): one read, disposed with the last", async () => {
  const { send, calls } = fakeSend({ [FILES]: tree(agentPaths(ALL)) });
  const rail = acquireAgentPackages(scopeOf(send, null));
  const settings = acquireAgentPackages(scopeOf(send, "owner"));
  assert.equal(rail.controller, settings.controller);
  await settle();
  assert.equal(calls.filter((c) => c.path.endsWith("/agents/files")).length, 1, "one read of files for both");
  rail.release();
  const again = acquireAgentPackages(scopeOf(send));
  assert.equal(again.controller, settings.controller, "still alive while Settings holds it");
  again.release();
  settings.release();
  const fresh = acquireAgentPackages(scopeOf(send));
  assert.notEqual(fresh.controller, settings.controller, "the last release disposed it");
  fresh.release();
});

test("agent levels with the engine's real HandlerDefinition shape (list_agents / snapshotOf)", () => {
  // `own_scope` se serializa `null` para los del repositorio (`danil-engine` `workspace/handlers.rs`, `Option<Alcance>` sin skip).
  const repoAgent = { name: "ventas", origin: ".agents/agents/ventas/agent.md", own: false, own_scope: null };
  const workspaceAgent = { name: "ventas", origin: "/ws/.agents/agents/ventas/agent.md", own: true, own_scope: { kind: "workspace" }, package: "business" };
  assert.equal(agentOrigin(repoAgent), "repo");
  assert.equal(agentOrigin(workspaceAgent), "workspace");
  assert.equal(agentOrigin({ name: "x", own: false }), "repo", "if own_scope were omitted, own: false still means the repository");
  const listed = [repoAgent, workspaceAgent].map((a) => ({ name: a.name, origin: agentOrigin(a), shadowedBy: null, package: ("package" in a ? a.package : null) ?? null, project: "A", item: a }));
  const inA = resolveAgentsInContext(listed, [{ name: "ventas", package: "business" }], { project: "A" });
  assert.equal(inA.length, 1);
  assert.equal(inA[0].origin, "repo", "repo wins over the workspace copy in its own folder");
  const inWorkspace = resolveAgentsInContext(listed, [{ name: "ventas", package: "business" }], {});
  assert.deepEqual(inWorkspace.map((m) => [m.origin, m.package]), [["workspace", "business"]]);
});

test("resolveAgentsInContext: a machine agent with an unknown level is not replaced by its account copy", () => {
  const merged = resolveAgentsInContext([{ name: "rh", origin: null, shadowedBy: null, package: null, project: null, item: "machine:rh" }], [{ name: "rh", package: "business" }], {});
  assert.deepEqual(merged.map((m) => [m.item, m.pendingSync]), [["machine:rh", false]]);
});

test("agentProject: one rule for the folder of an entry — none for workspace, own_scope.id for project, else where it was listed", () => {
  assert.equal(agentProject({ own_scope: { kind: "workspace" } }, "A"), null);
  assert.equal(agentProject({ own_scope: { kind: "project", id: "P" } }, "A"), "P");
  assert.equal(agentProject({ own_scope: { kind: "project" } }, "A"), "A", "without an id, the folder that lists it");
  assert.equal(agentProject({ own_scope: null }, "A"), "A");
  assert.equal(agentProject({ own_scope: null }, ""), null);
  assert.equal(agentProject({ level: "workspace", own_scope: null }, "A"), null, "the engine level wins");
});

test("winnersIn: a folder's status and launch belong to the entry that wins there", () => {
  const inA = [entry("ventas", "repo", "A"), entry("ventas", "workspace"), entry("mio", "workspace")];
  assert.deepEqual([...winnersIn(inA, "A")].sort(), [agentEntryKey("repo", "ventas", "A"), agentEntryKey("workspace", "mio", null)].sort());
  assert.deepEqual([...winnersIn([entry("ventas", "workspace")], "B")], [agentEntryKey("workspace", "ventas", null)]);
  assert.equal(agentEntryKey("workspace", "x", "A"), agentEntryKey("workspace", "x", null), "a workspace entry is the same in every folder");
  assert.notEqual(agentEntryKey("repo", "x", "A"), agentEntryKey("repo", "x", "B"), "repo entries of two folders never merge");
});

test("controller: not_yet reads are not scheduled while the tab is hidden and resume once visible", async () => {
  const { send, calls } = fakeSend({ [FILES]: { status: 503 } });
  const clock = manualClock();
  let hidden = true;
  const controller = agentPackagesController({ schedule: clock.schedule, hidden: () => hidden });
  controller.setScope(scopeOf(send));
  await settle();
  const first = calls.length;
  assert.ok(first > 0);
  assert.equal(clock.pending(), 0, "hidden: no retry is scheduled");
  hidden = false;
  controller.reload();
  await settle();
  assert.ok(clock.pending() > 0, "visible: retries are scheduled again");
  controller.dispose();
});

test("controller: a retry that comes due while hidden is parked, and background polling is capped", async () => {
  const { send, calls } = fakeSend({ [FILES]: { status: 503 } });
  const clock = manualClock();
  let hidden = false;
  const controller = agentPackagesController({ schedule: clock.schedule, hidden: () => hidden });
  controller.setScope(scopeOf(send));
  await settle();
  hidden = true;
  const before = calls.length;
  await clock.tick();
  assert.equal(calls.length, before, "due while hidden: nothing is read");
  hidden = false;
  controller.reload();
  await settle();
  let reads = 0;
  while (await clock.tick()) reads++;
  assert.equal(reads, LOAD_ATTEMPTS - 1, "polling stops after LOAD_ATTEMPTS reads in a row (the first is the reload itself)");
  controller.dispose();
});

test("controller: dispose removes the visibilitychange listener", async () => {
  const added: Array<() => void> = [];
  const removed: Array<() => void> = [];
  const doc = { addEventListener: (_: string, f: () => void) => added.push(f), removeEventListener: (_: string, f: () => void) => removed.push(f) };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true });
  try {
    const controller = agentPackagesController({ schedule: manualClock().schedule, hidden: () => false });
    assert.equal(added.length, 1);
    controller.dispose();
    assert.deepEqual(removed, added, "the same listener is removed");
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous); else delete (globalThis as { document?: unknown }).document;
  }
});
