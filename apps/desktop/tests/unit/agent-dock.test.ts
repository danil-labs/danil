import assert from "node:assert/strict";
import { test } from "node:test";
import { agentFolder, type DockAgent, dockCapacity, dockSources, orderDockAgents, planDock } from "../../../../packages/ui/src/lib/tasks/index.ts";
import { dockColumns, pageDock } from "../../../../packages/shell/src/shell/dockPagination.ts";
import { agentsWithDifferentReaders } from "../../../../packages/features/projects/src/model/agentReaders.ts";
import { delegatedRailRows } from "../../../../packages/features/projects/src/model/delegatedRail.ts";
import type { SessionRow } from "../../../../packages/features/projects/src/screens/Sessions.tsx";
import { matchesTaskQuery } from "../../../../packages/features/projects/src/model/taskSearch.ts";
import { pooled } from "../../src/lib/pool.ts";

{
{
const agente = (name: string, status?: DockAgent["status"]): DockAgent => ({ name, status, liveTasks: 0 });
const nombres = (lista: { name: string }[]) => lista.map((a) => a.name);

test("un sidebar más ancho mete más agentes en la fila y el hueco entre ellos no cambia", () => {
  assert.equal(dockColumns(0), 5);
  assert.equal(dockColumns(40), 1);
  assert.equal(dockColumns(84), 2);
  assert.equal(dockColumns(236), 5);
  assert.equal(dockColumns(396), 9);
  const roster = Array.from({ length: 14 }, (_, index) => agente(`agente-${index}`));
  assert.equal(pageDock(roster, 0, dockColumns(396)).shown.length, 9);
  assert.deepEqual(nombres(pageDock(roster, 1, 9).shown), nombres(roster.slice(9)));
  assert.equal(pageDock(roster, 0).shown.length, 5);
});

test("el dock pone primero a quien trabaja, luego despiertos y dormidos, por nombre visible", () => {
  const lista = [
    agente("zeta", "asleep"),
    agente("beta", "awake"),
    agente("sin-estado"),
    agente("omega", "working"),
    agente("alfa", "working"),
    agente("Ana", "awake"),
  ];
  assert.deepEqual(nombres(orderDockAgents(lista)), ["alfa", "omega", "Ana", "beta", "sin-estado", "zeta"]);
  const visibles: Record<string, string> = { omega: "Abeja" };
  assert.deepEqual(
    nombres(orderDockAgents(lista, (a) => visibles[a.name] ?? a.name)).slice(0, 2),
    ["omega", "alfa"],
  );
});

test("la capacidad cuenta huecos de 26 px con 6 de separación", () => {
  assert.equal(dockCapacity(26), 1);
  assert.equal(dockCapacity(57), 1);
  assert.equal(dockCapacity(58), 2);
  assert.equal(dockCapacity(224), 7);
  assert.equal(dockCapacity(0), 7);
});

test("si no caben todos, el último hueco libre es «+k» y el «+» de nuevo agente ocupa uno", () => {
  const lista = ["a", "b", "c", "d", "e"].map((n) => agente(n));
  assert.deepEqual(planDock(lista, 6, { hasNew: true }), { shown: lista, overflow: 0 });
  const justo = planDock(lista, 5, { hasNew: true });
  assert.deepEqual(nombres(justo.shown), ["a", "b", "c"]);
  assert.equal(justo.overflow, 2);
  const sinNuevo = planDock(lista, 4);
  assert.deepEqual(nombres(sinNuevo.shown), ["a", "b", "c"]);
  assert.equal(sinNuevo.overflow, 2);
  assert.deepEqual(planDock(lista, 1, { hasNew: true }), { shown: [], overflow: 5 });
});

test("el chat con un agente se abre en la carpeta de lo abierto, en la única que lo tiene, o se pregunta", () => {
  assert.equal(agentFolder(["web", "terminus"], "terminus"), "terminus");
  assert.equal(agentFolder(["web"], "terminus"), "web");
  assert.equal(agentFolder(["web"], null), "web");
  assert.equal(agentFolder(["web", "terminus"], "otra"), null);
  assert.equal(agentFolder(["web", "terminus"], null), null);
  assert.equal(agentFolder([], "web"), null);
});

test("los agentes se piden a cada máquina donde la carpeta tiene tareas, una vez por par", () => {
  const fuentes = dockSources([
    { project: "app", row: { machine: "vm-1" } },
    { project: "app", row: { machine: "vm-1" } },
    { project: "app", row: {} },
    { project: "web", row: { machine: null } },
    { project: "", row: { machine: "vm-1" } },
  ]);
  assert.deepEqual(fuentes, [
    { project: "app", machine: "" },
    { project: "app", machine: "vm-1" },
    { project: "web", machine: "" },
  ]);
});
}

// Merged from agent-readers.test.ts
{
const agent = (name: string, ...providers: string[]) => ({ name, providers });

test("only the agents outside the most common combination differ", () => {
  const agents = [agent("a", "claude"), agent("b", "claude"), agent("c", "codex")];
  assert.deepEqual([...agentsWithDifferentReaders(agents)], ["c"]);
});

}
}

// Merged from delegated-rail.test.ts
{
const fila = (id: string, extra: Partial<SessionRow> = {}) =>
  ({ id, parent: "raiz", esperando: false, stage: null, archived: false, ...extra }) as SessionRow;

test("una subtarea terminada sale del riel aunque el motor la siga devolviendo", () => {
  const rows = [fila("terminada", { archived: true, sin_ver: true }), fila("viva"), fila("quieta")];
  assert.deepEqual(delegatedRailRows(rows, true, ["viva"], []).map(row => row.id), ["viva", "quieta"]);
  assert.deepEqual(delegatedRailRows(rows, false, ["viva"], []).map(row => row.id), ["viva"]);
});
}

// Merged from task-search.test.ts
{
const _fields = ["Revisar la sesión de QA", "feat/excalidraw", null, "tech-lead"];

test("an empty query matches everything and a missing field matches nothing", () => {
  assert.equal(matchesTaskQuery([], "   "), true);
  assert.equal(matchesTaskQuery([null, undefined], "algo"), false);
});
}

// Merged from pool.test.ts
{
const _tick = () => new Promise((done) => setTimeout(done, 1));

test("a failure settles its own slot and the rest go on", async () => {
  const results = await pooled([1, 2, 3], 2, async (n) => {
    if (n === 2) throw new Error("two");
    return n;
  });
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled"]);
});

}
