import assert from "node:assert/strict";
import test from "node:test";
import { callEngine, setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { saveTaskMode, type TaskModeState } from "../../../../packages/features/chat/src/queries/task-mode.ts";

type Call = { command: string; args: Record<string, unknown> | undefined; machine: string | undefined };

// Elegir el modo de una tarea lo guarda en su motor, en la máquina que la corre,
// y relee de ahí el modo que aplica: nunca el motor local por omisión. Pasa por el
// `callEngine` real hasta el ruteo multi-máquina (`setMachineRoute`).
function routeRecorder(answer: TaskModeState) {
  const calls: Call[] = [];
  setMachineRoute(async (command, args, routed) => {
    const headers = (routed as { headers?: Record<string, string> } | undefined)?.headers;
    calls.push({ command, args: args as Record<string, unknown> | undefined, machine: headers?.["x-terminus-machine"] });
    return command === "load_session" ? answer : null;
  });
  return calls;
}

test("a remote task's mode change is saved on its machine and re-read from there", async () => {
  const calls = routeRecorder({ permission_mode: "auto", effective_permission_mode: "manual", permission_mode_limit: { source: "launcher", mode: "manual" } });
  const applied: TaskModeState[] = [];
  let saved = 0;
  await saveTaskMode({
    call: callEngine,
    project: "p1",
    session: "t1",
    mode: "auto",
    destino: { headers: { "x-terminus-machine": "m2" } },
    saved: () => { saved++; },
    applied: (state) => applied.push(state),
  });
  const set = calls.find((c) => c.command === "set_permission_mode");
  assert.ok(set, "the change reaches the engine even with no turn running");
  assert.equal(set.machine, "m2", "routed to the machine that runs the task");
  assert.deepEqual(set.args, { project: "p1", session: "t1", mode: "auto" });
  assert.equal(saved, 1);
  const read = calls.find((c) => c.command === "load_session");
  assert.equal(read?.machine, "m2", "the applied mode is read from the same machine");
  assert.deepEqual(applied, [{ permission_mode: "auto", effective_permission_mode: "manual", permission_mode_limit: { source: "launcher", mode: "manual" } }]);
  setMachineRoute(null);
});

test("a failed save is reported and the applied mode is still re-read", async () => {
  const calls: Call[] = [];
  setMachineRoute(async (command, args, routed) => {
    calls.push({ command, args: args as Record<string, unknown> | undefined, machine: (routed as { headers?: Record<string, string> } | undefined)?.headers?.["x-terminus-machine"] });
    if (command === "set_permission_mode") throw { what: "no", detail: "handler_policy_requires_restart" };
    return { permission_mode: "manual" };
  });
  const failures: unknown[] = [];
  const applied: TaskModeState[] = [];
  await saveTaskMode({
    call: callEngine, project: "p1", session: "t1", mode: "auto",
    destino: { headers: { "x-terminus-machine": "m2" } },
    failed: (e) => failures.push(e),
    applied: (state) => applied.push(state),
  });
  assert.equal(failures.length, 1);
  assert.deepEqual(applied, [{ permission_mode: "manual" }], "the selector goes back to what the engine has");
  assert.ok(calls.every((c) => c.machine === "m2"));
  setMachineRoute(null);
});
