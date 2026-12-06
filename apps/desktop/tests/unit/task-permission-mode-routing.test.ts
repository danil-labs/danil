import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { callEngine, setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { saveTaskMode, type TaskModeState } from "../../../../packages/features/chat/src/queries/task-mode.ts";
import { createInlineComposer } from "../../../../packages/shell/src/app/inline-composer.ts";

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

test("inline subtask composer preserves subtask mode unless explicitly overridden", async () => {
  const sentPayloads: Array<Record<string, unknown>> = [];
  await new Promise<void>((resolve, reject) => {
    createRoot((dispose) => {
      void (async () => {
        try {
          const drafts = {
            draftFor: () => ({ input: "hola", archivos: [], task_mentions: [], recipients: [] }),
            changeTextAt: () => {},
            takeFiles: () => {},
            restoreFailed: () => {},
            replaceFilesAt: () => {},
            addFilesAt: async () => {},
            historyAt: () => false,
            recipientAt: () => {},
            referenceAt: () => {},
          };
          const composer = createInlineComposer(
            {
              agent: () => "claude",
              configDeLaSesion: () => ({ provider: "claude", model: null, effort: null, permissionMode: "auto" }),
              conversationScope: (id, projectId) => ({ project: projectId ?? "p1", session: id }),
              drafts: drafts as never,
              effort: () => "",
              enviar: (async (payload: Record<string, unknown>) => {
                sentPayloads.push(payload);
                return true;
              }) as never,
              filaDe: () => undefined,
              handoff: { view: () => ({ stopping: false, pending: false }), requestStop: async () => {} } as never,
              hilos: () => ({ sub1: [] }) as never,
              loadThread: async () => {},
              marcarQuieta: () => {},
              model: () => "",
              reponerGates: async () => {},
              vivas: () => [],
              workspaceContext: { generation: () => 1 },
            },
            { session: () => "sub1", project: () => "p1", msgs: () => [] },
          );
          assert.equal(composer.modo(), "auto", "inline chip reflects subtask's own effective mode, not main pane's");
          await composer.mandar([]);
          await composer.mandarTexto("quick reply");
          assert.equal(sentPayloads[0]?.permission_mode, null, "mandar sends null without explicit override");
          assert.equal(sentPayloads[1]?.permission_mode, null, "mandarTexto sends null without explicit override");

          composer.onModo("ediciones");
          assert.equal(composer.modo(), "ediciones", "inline chip updates to explicit override");
          await composer.mandarTexto("with override");
          assert.equal(sentPayloads[2]?.permission_mode, "ediciones", "explicit inline override is forwarded");
          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      })();
    });
  });
});
