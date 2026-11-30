import assert from "node:assert/strict";
import test from "node:test";

type Call = { cmd: string; args: Record<string, unknown>; machine: string | undefined };
const calls: Call[] = [];
const target = new EventTarget();
// Lo mínimo de la ventana: el IPC de Tauri (`invokeNative`) y los eventos `harness:*`.
Object.assign(globalThis, {
  window: Object.assign(target, {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: Record<string, unknown>, options?: { headers?: Record<string, string> }) => {
        const machine = options?.headers?.["x-terminus-machine"];
        calls.push({ cmd, args, machine });
        return { ventas: { display_name: null, background: null, veil: 0.82, provider: null, model: null, effort: null, hidden: false, icon: machine === "m2" ? "comet" : "bubble" } };
      },
    },
  }),
  CustomEvent: class extends Event { constructor(type: string) { super(type); } },
});

const { createRoot } = await import("solid-js");
const { watchProfiles, notifyProfiles } = await import("../../../../packages/features/projects/src/queries/profiles.ts");
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test("an agent's profiles are read on its machine, one read per project and machine", async () => {
  await createRoot(async (dispose) => {
    const here = watchProfiles("p");
    const there = watchProfiles("p", "m2");
    const again = watchProfiles("p", "m2");
    await settle();
    const reads = calls.filter((c) => c.cmd === "list_agent_profiles");
    const where = (c: Call) => `${c.cmd} ${c.args.project}@${c.machine ?? "window"}`;
    assert.deepEqual(reads.map(where).sort(), ["list_agent_profiles p@m2", "list_agent_profiles p@window"], "one read each, the other machine's with its header");
    assert.equal(here().ventas.icon, "bubble");
    assert.equal(there().ventas.icon, "comet", "the same folder on another machine is another agent");
    assert.equal(again, there, "views of the same project and machine share the read");

    // Guardar un ícono avisa a todas las vistas: cada una relee en su máquina.
    calls.length = 0;
    notifyProfiles();
    await settle();
    assert.deepEqual(calls.map(where).sort(), ["list_agent_profiles p@m2", "list_agent_profiles p@window"]);
    dispose();
  });
});
