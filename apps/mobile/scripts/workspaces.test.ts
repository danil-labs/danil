/**
 * La lista de workspaces del teléfono (`src/lib/engine.ts`): un workspace es de
 * la cuenta, no de una máquina. Con la VM dormida (sin copia en el relay) y la
 * única máquina encendida sin workspaces, la lista trae los de la cuenta y sus
 * carpetas, en la VM; sin registro, lo de antes.
 *
 *   node --test apps/mobile/scripts/workspaces.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountWorkspace } from "../../../packages/platform-client/src/api.ts";
import { delegatedOf } from "@danil/tasks";
import {
  type Folder,
  foldersForNewTask,
  mergeSnapshots,
  tasksOf,
  wakeableStoppedHosts,
  withAccountFolders,
  workspaceEntries,
  workspaceProjects,
} from "../src/lib/engine.ts";

const REGISTRY: AccountWorkspace[] = [
  {
    id: "w1",
    name: "Producto",
    projects: [
      { id: "p1", name: "Aplicación", remote_url: "https://github.com/ana/app", home_computer_id: "cmp_vm" },
      { id: "p2", name: "Notas", remote_url: null, home_computer_id: "cmp_otra" },
    ],
    computers: ["cmp_vm"],
  },
];
const HOSTS = [{ id: "cmp_vm" }, { id: "cmp_mac" }];

test("las carpetas del registro se ven en la máquina donde nacieron, o en la primera del workspace", () => {
  const empty = { folders: [] as Folder[], tasks: [] };
  const filled = withAccountFolders(empty, REGISTRY, "w1", ["cmp_vm"]);
  assert.deepEqual(filled.folders.map((f) => [f.key, f.name]), [["cmp_vm/p1", "Aplicación"], ["cmp_vm/p2", "Notas"]]);
  const live = { ...empty, folders: [{ id: "p1", name: "Aplicación", key: "cmp_mac/p1", host: "cmp_mac" }] };
  assert.deepEqual(withAccountFolders(live, REGISTRY, "w1", ["cmp_vm", "cmp_mac"]).folders.map((f) => f.key), ["cmp_mac/p1", "cmp_vm/p2"], "lo que una máquina lista manda");
  assert.equal(withAccountFolders(empty, REGISTRY, "w1", []), empty, "sin máquinas del workspace, nada");
  assert.equal(withAccountFolders(empty, null, "w1", ["cmp_vm"]), empty, "sin registro, nada");
});

test("la lista del teléfono esconde las delegadas bajo su lanzador, como el escritorio, y las guarda para su chat", () => {
  const row = (id: string, created_at: number, extra: object = {}) => ({ id, title: id, provider: "codex", model: null, created_at, updated_at: 0, esperando: false, agent: null, ...extra });
  const { tasks, delegated } = tasksOf({
    p1: [row("lanzador", 3), row("delegada", 2, { launched_by: "lanzador", launcher_available: true }), row("huerfana", 1, { launched_by: "borrado", launcher_available: false })],
    "": [row("vieja", 0, { launched_by: "lanzador", archived: true })],
  }, "cmp_mac", "w1");
  assert.deepEqual(tasks.map((t) => t.id), ["lanzador"], "la de un lanzador que ya no existe tampoco sale suelta");
  assert.deepEqual(delegated.map((t) => [t.id, t.folderKey]), [["delegada", "cmp_mac/p1"], ["huerfana", "cmp_mac/p1"]], "la archivada no");
  const merged = mergeSnapshots([{ host: "cmp_mac", folders: [], tasks, delegated, agents: [], live: [], providers: [], cachedAt: null }], () => ({ machine: "Mac", on: false }));
  assert.deepEqual(merged.delegated.map((t) => [t.id, t.machine, t.machine_on]), [["delegada", "Mac", false], ["huerfana", "Mac", false]], "con la máquina apagada siguen en el chat de su lanzador");
  assert.deepEqual(delegatedOf(merged.delegated, "lanzador").map((t) => t.id), ["delegada"]);
});

test("una hija remota cuelga de su coordinador en otra máquina, sepa o no el teléfono qué anuncia", () => {
  const row = (id: string, created_at: number, extra: object = {}) => ({ id, title: id, provider: "codex", model: null, created_at, updated_at: 0, esperando: false, agent: null, ...extra });
  const mac = tasksOf({ p1: [row("coord", 3)] }, "cmp_mac", "w1");
  const vm = tasksOf({ p1: [row("hija", 2, { remote_parent: { machine: "cmp_mac", workspace: "w1", task: "coord", request_id: "r" } }), row("huerfana", 1, { remote_parent: { machine: "cmp_gone", workspace: "w1", task: "x", request_id: "r2" } })] }, "cmp_vm", "w1");
  const part = (host: string, p: typeof mac, features?: string[]) => ({ host, folders: [], ...p, agents: [], live: [], providers: [], cachedAt: null, ...(features ? { features } : {}) });
  const view = (features?: string[]) => {
    const merged = mergeSnapshots([part("cmp_mac", mac, features), part("cmp_vm", vm, features)], () => null);
    return { tasks: merged.tasks.map((t) => [t.id, t.remote_orphan === true]), delegated: merged.delegated.map((t) => [t.id, t.remote_launcher]) };
  };
  const full = view(["remote_child_v1"]);
  assert.deepEqual(full.tasks, [["coord", false], ["huerfana", true]], "la huérfana sale suelta y marcada");
  assert.deepEqual(full.delegated, [["hija", "cmp_mac/coord"]]);
  assert.deepEqual(view([]), full, "con la lista vacía, igual");
  assert.deepEqual(view(undefined), full, "sin lista, igual");
});

test("foldersForNewTask prioriza las carpetas de la máquina activa e incluye git remotas sin duplicados", () => {
  const all: Folder[] = [
    { id: "f1", name: "Notas", kind: "folder", key: "vm1/f1", host: "vm1" },
    { id: "f2", name: "Repo", kind: "git", key: "vm1/f2", host: "vm1" },
    { id: "f3", name: "RemotaGit", kind: "git", key: "mac1/f3", host: "mac1" },
    { id: "f4", name: "RemotaLocal", kind: "folder", key: "mac1/f4", host: "mac1" },
    { id: "f2", name: "RepoDup", kind: "git", key: "mac1/f2", host: "mac1" },
  ];
  assert.deepEqual(
    foldersForNewTask(all, "vm1").map((f) => f.key),
    ["vm1/f1", "vm1/f2", "mac1/f3"],
    "sin duplicar f2 ni incluir folder no-git remoto",
  );
});

test("foldersForNewTask oculta carpetas faltantes en disco (git y sin git) pero mantiene existentes y clonables", () => {
  const all: Folder[] = [
    { id: "clients", name: "Clients", kind: "folder", key: "vm1/clients", host: "vm1", path_exists: true },
    { id: "finance", name: "Finance", kind: "folder", key: "vm1/finance", host: "vm1" },
    { id: "gone-git", name: "Repo borrado", kind: "git", key: "vm1/gone-git", host: "vm1", path_exists: false },
    { id: "gone-dir", name: "Carpeta borrada", kind: "folder", key: "vm1/gone-dir", host: "vm1", path_exists: false },
    { id: "cloneable", name: "Clonable", kind: "git", key: "vm1/cloneable", host: "vm1", materialized: false, path_exists: false, remote_url: "https://example.com/repo.git" },
  ];
  assert.deepEqual(
    foldersForNewTask(all, "vm1").map((f) => f.id),
    ["clients", "finance", "cloneable"],
  );
});

test("wakeableStoppedHosts elige solo VMs administradas apagadas o arrancando que aún no se intentaron encender", () => {
  const mk = (id: string, managed: boolean, power: "on" | "off" | "starting" | "outdated", canAct: "now" | "wakes" | "asleep" | "outdated") => ({
    id,
    managed,
    power: () => power,
    canAct: () => canAct,
  });
  const hosts = [
    mk("mch_nube", true, "off", "wakes"),
    mk("mch_starting", true, "starting", "wakes"),
    mk("mch_online", true, "on", "now"),
    mk("mch_laptop", false, "off", "asleep"),
    mk("mch_outdated", true, "outdated", "outdated"),
  ];
  assert.deepEqual(wakeableStoppedHosts(hosts).map((h) => h.id), ["mch_nube", "mch_starting"]);
  assert.deepEqual(wakeableStoppedHosts(hosts, new Set(["mch_nube", "mch_starting"])).map((h) => h.id), []);
});

test("workspaceProjects conserva todas las carpetas únicas del workspace priorizando la máquina activa", () => {
  const all: Folder[] = [
    { id: "f1", name: "Notas", kind: "folder", key: "vm1/f1", host: "vm1" },
    { id: "f2", name: "Repo", kind: "git", key: "vm1/f2", host: "vm1" },
    { id: "f3", name: "RemotaGit", kind: "git", key: "mac1/f3", host: "mac1" },
    { id: "f4", name: "RemotaLocal", kind: "folder", key: "mac1/f4", host: "mac1" },
    { id: "f2", name: "RepoDup", kind: "git", key: "mac1/f2", host: "mac1" },
  ];
  assert.deepEqual(
    workspaceProjects(all, "vm1").map((f) => f.key),
    ["vm1/f1", "vm1/f2", "mac1/f3", "mac1/f4"],
    "prioriza la máquina activa y deduplica por id",
  );
  assert.deepEqual(
    workspaceProjects(all, undefined).map((f) => f.key),
    ["vm1/f1", "vm1/f2", "mac1/f3", "mac1/f4"],
    "sin máquina elegida (drawer) conserva todas las carpetas únicas",
  );
  const mixed: Folder[] = [
    { id: "shared", name: "Repo", kind: "git", key: "vm1/shared", host: "vm1", path_exists: false },
    { id: "shared", name: "Repo", kind: "git", key: "mac1/shared", host: "mac1", path_exists: true },
  ];
  assert.deepEqual(
    workspaceProjects(mixed, "vm1").map((f) => [f.key, f.path_exists]),
    [["mac1/shared", true]],
    "prioriza la copia existente sobre una copia faltante en disco",
  );
});

test("mergeSnapshots conserva metadatos de agentes al combinar máquinas", () => {
  const merged = mergeSnapshots(
    [
      {
        host: "vm1",
        folders: [],
        tasks: [],
        delegated: [],
        agents: [
          {
            name: "architect",
            description: null,
            icon: null,
            displayName: null,
            workspace: false,
            status: "asleep",
            liveTasks: 0,
            minutesSinceLastTurn: null,
            places: [{ host: "vm1", folder: "repo-a", icon: null }],
          },
        ],
        live: new Set(),
        providers: [],
        cachedAt: null,
      },
      {
        host: "mac1",
        folders: [],
        tasks: [],
        delegated: [],
        agents: [
          {
            name: "architect",
            description: "Fronteras del sistema",
            icon: "comet",
            displayName: "Arquitecto",
            workspace: true,
            status: "working",
            liveTasks: 2,
            minutesSinceLastTurn: 0,
            places: [{ host: "mac1", folder: "", icon: "comet" }],
          },
        ],
        live: new Set(),
        providers: [],
        cachedAt: null,
      },
    ],
    () => null,
  );
  assert.equal(merged.agents.length, 1);
  assert.equal(merged.agents[0].displayName, "Arquitecto");
  assert.equal(merged.agents[0].description, "Fronteras del sistema");
  assert.equal(merged.agents[0].workspace, true);
  assert.equal(merged.agents[0].status, "working");
  assert.equal(merged.agents[0].liveTasks, 2);
});
