import assert from "node:assert/strict";
import test from "node:test";
import { launchCardRows, launchKindOfRow, subtaskRowsOf } from "../../../../packages/features/projects/src/model/delegatedRail.ts";
import { openTaskLink, resolveTaskLinkTarget } from "../../../../packages/shell/src/app/task-link.ts";
import { internalTaskLink } from "../../../../packages/ui/src/lib/chat/links.ts";
import { LEGACY_TASK_LINK_SCHEME, TASK_LINK_SCHEME } from "../../../../packages/ui/src/lib/legacyCompat.ts";
import type { SessionRow } from "../../../../packages/ui/src/lib/session-row.ts";
import { isSubtask, taskParent } from "../../../../packages/ui/src/lib/tasks/index.ts";

const webPanelId = (machine: string, task: string) => `${machine}~${task}`;
const deskPanelId = (local: string) => (machine: string, task: string) =>
  machine === local ? task : `${machine}~${task}`;

const makeRow = (id: string, extra: Partial<SessionRow> = {}): SessionRow => ({
  id,
  title: id,
  provider: "claude",
  model: null,
  refs: [],
  created_at: 1,
  updated_at: 1,
  turns: 1,
  parent: null,
  subagent: null,
  esperando: false,
  stage: null,
  agent: null,
  parent_agent: null,
  chat_de_agente: false,
  ...extra,
});

test("enlace a tarea en Danil Web resuelve el prefijo de máquina y navega a la tarea correcta", async () => {
  for (const scheme of [LEGACY_TASK_LINK_SCHEME, TASK_LINK_SCHEME]) {
    const parsed = internalTaskLink(`${scheme}://task?workspace=ws1&folder=f1&task=peer42`);
    assert.ok(parsed, `debe parsear ${scheme}://task`);

    const reads: Array<{ folder: string; id: string }> = [];
    const opened: Array<{ folder: string; id: string }> = [];
    let otherWorkspaceCalls = 0;
    let errors = 0;

    const ok = await openTaskLink(
      { ...parsed, machine: "vm_cloud" },
      {
        activeWorkspace: () => "ws1",
        resolveTarget: (detail) =>
          resolveTaskLinkTarget(detail, {
            sessionsByFolder: {
              f1: [
                { id: "vm_cloud~coord1", machine: "vm_cloud" },
                { id: "vm_cloud~peer42", machine: "vm_cloud" },
              ],
            },
            panelIdFor: webPanelId,
            windowMachineId: "vm_cloud",
          }),
        readTask: async (folder, id) => {
          reads.push({ folder, id });
          return { id };
        },
        openSession: async (folder, id) => {
          opened.push({ folder, id });
        },
        onOtherWorkspace: () => { otherWorkspaceCalls += 1; },
        onError: () => { errors += 1; },
      },
    );

    assert.equal(ok, true);
    assert.deepEqual(reads, [{ folder: "f1", id: "vm_cloud~peer42" }]);
    assert.deepEqual(opened, [{ folder: "f1", id: "vm_cloud~peer42" }]);
    assert.equal(otherWorkspaceCalls, 0);
    assert.equal(errors, 0);
  }
});

test("enlace a tarea desde panel dividido o recién creada conserva el prefijo aunque aún no esté en el riel", async () => {
  const parsed = internalTaskLink(`${LEGACY_TASK_LINK_SCHEME}://task?workspace=ws1&folder=f1&task=sub99`);
  assert.ok(parsed);

  const opened: Array<{ folder: string; id: string }> = [];
  const ok = await openTaskLink(
    { ...parsed, machine: "vm_cloud" },
    {
      activeWorkspace: () => "ws1",
      resolveTarget: (detail) =>
        resolveTaskLinkTarget(detail, {
          sessionsByFolder: { f1: [{ id: "vm_cloud~coord1", machine: "vm_cloud" }] },
          panelIdFor: webPanelId,
          windowMachineId: "vm_cloud",
        }),
      readTask: async (_folder, id) => ({ id }),
      openSession: async (folder, id) => { opened.push({ folder, id }); },
      onOtherWorkspace: () => assert.fail("no es otro workspace"),
      onError: (err) => assert.fail(`error inesperado: ${String(err)}`),
    },
  );

  assert.equal(ok, true);
  assert.deepEqual(opened, [{ folder: "f1", id: "vm_cloud~sub99" }]);
});

test("enlace a tarea sin máquina en el detalle usa la fila del riel o el id devuelto por readTask", async () => {
  const parsed = internalTaskLink(`${LEGACY_TASK_LINK_SCHEME}://task?workspace=ws1&folder=f1&task=t7`);
  assert.ok(parsed);

  // Caso A: existe en otra carpeta porque la tarea se movió.
  const targetMoved = resolveTaskLinkTarget(parsed, {
    sessionsByFolder: {
      f1: [],
      f2: [{ id: "vm_cloud~t7", machine: "vm_cloud" }],
    },
    panelIdFor: webPanelId,
    windowMachineId: "vm_cloud",
  });
  assert.deepEqual(targetMoved, { folder: "f2", id: "vm_cloud~t7" });

  // Caso B: el motor devuelve el id prefijado en `load_session` como red de seguridad.
  const opened: Array<{ folder: string; id: string }> = [];
  await openTaskLink(parsed, {
    activeWorkspace: () => "ws1",
    resolveTarget: (detail) =>
      resolveTaskLinkTarget(detail, {
        sessionsByFolder: {},
        panelIdFor: deskPanelId("local"),
        windowMachineId: null,
      }),
    readTask: async () => ({ id: "vm_cloud~t7" }),
    openSession: async (folder, id) => { opened.push({ folder, id }); },
    onOtherWorkspace: () => assert.fail("no es otro workspace"),
    onError: (err) => assert.fail(`error inesperado: ${String(err)}`),
  });
  assert.deepEqual(opened, [{ folder: "f1", id: "vm_cloud~t7" }]);
});

test("enlace a tarea en Desk respeta tareas locales sin prefijo y tareas remotas con prefijo", () => {
  const parsed = internalTaskLink(`${TASK_LINK_SCHEME}://task?workspace=ws1&folder=f1&task=abc1`);
  assert.ok(parsed);

  assert.deepEqual(
    resolveTaskLinkTarget(
      { ...parsed, machine: "local" },
      {
        sessionsByFolder: { f1: [{ id: "abc1" }] },
        panelIdFor: deskPanelId("local"),
        windowMachineId: null,
      },
    ),
    { folder: "f1", id: "abc1" },
  );

  assert.deepEqual(
    resolveTaskLinkTarget(
      { ...parsed, machine: "vm_remote" },
      {
        sessionsByFolder: { f1: [{ id: "vm_remote~abc1", machine: "vm_remote" }] },
        panelIdFor: deskPanelId("local"),
        windowMachineId: null,
      },
    ),
    { folder: "f1", id: "vm_remote~abc1" },
  );
});

test("enlace a tarea de otro workspace o inexistente avisa sin abrir nada", async () => {
  const parsed = internalTaskLink(`${LEGACY_TASK_LINK_SCHEME}://task?workspace=ws2&folder=f1&task=t1`);
  assert.ok(parsed);

  let other = 0;
  let opened = 0;
  const wrongWs = await openTaskLink(parsed, {
    activeWorkspace: () => "ws1",
    resolveTarget: () => ({ folder: "f1", id: "t1" }),
    readTask: async () => assert.fail("no debe leer otro workspace"),
    openSession: async () => { opened += 1; },
    onOtherWorkspace: () => { other += 1; },
    onError: () => assert.fail("no es error de lectura"),
  });
  assert.equal(wrongWs, false);
  assert.equal(other, 1);
  assert.equal(opened, 0);

  let caught: unknown = null;
  const failed = await openTaskLink(
    { ...parsed, workspace: "ws1" },
    {
      activeWorkspace: () => "ws1",
      resolveTarget: () => ({ folder: "f1", id: "vm~missing" }),
      readTask: async () => { throw new Error("not_found"); },
      openSession: async () => { opened += 1; },
      onOtherWorkspace: () => assert.fail("mismo workspace"),
      onError: (err) => { caught = err; },
    },
  );
  assert.equal(failed, false);
  assert.ok(caught instanceof Error);
  assert.equal(opened, 0);
});

test("sesiones par raíz vs subtareas: ícono, riel y tarjeta de lanzamiento son coherentes", () => {
  const peer = makeRow("vm~peer", { launched_by: "vm~coord", root_peer: true });
  const peerWorker = makeRow("vm~peer-worker", { launched_by: "vm~peer" });
  const peerGrandchild = makeRow("vm~peer-grandchild", { launched_by: "vm~peer-worker" });
  const worker = makeRow("vm~worker", { launched_by: "vm~coord" });
  const workerSubagent = makeRow("vm~worker-sub", { parent: "vm~worker", subagent: "Explore" });
  const nativeSub = makeRow("vm~native", { parent: "vm~coord", subagent: "Agent" });
  const all = [peer, peerWorker, peerGrandchild, worker, workerSubagent, nativeSub];

  // Riel: el par es sesión raíz; workers y subagentes nativos son subtareas.
  assert.equal(isSubtask(peer), false);
  assert.equal(taskParent(peer), null);
  assert.equal(isSubtask(worker), true);
  assert.equal(taskParent(worker), "vm~coord");
  assert.equal(isSubtask(nativeSub), true);
  assert.equal(taskParent(nativeSub), "vm~coord");

  // Tipo de lanzamiento en el chat del creador.
  assert.equal(launchKindOfRow(peer), "session");
  assert.equal(launchKindOfRow(worker), "subtask");
  assert.equal(launchKindOfRow(nativeSub), "subtask");

  // Ícono de subtareas del creador: solo workers y subagentes propios, nunca el par ni sus hijos.
  assert.deepEqual(
    subtaskRowsOf(all).map((row) => row.id),
    ["vm~worker", "vm~worker-sub", "vm~native"],
  );

  // Tarjeta en el chat del creador: el par NO anida sus propias subtareas; un worker sí conserva su árbol.
  assert.deepEqual(
    launchCardRows(all, peer).map((row) => row.id),
    ["vm~peer"],
  );
  assert.deepEqual(
    launchCardRows(all, worker).map((row) => row.id),
    ["vm~worker", "vm~worker-sub"],
  );
});
