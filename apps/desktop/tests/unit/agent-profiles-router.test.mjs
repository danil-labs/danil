/**
 * El perfil de un agente se lee en su máquina por el router de la flota de Desk, no por el `invoke` crudo
 * de Tauri: con sesión, esta computadora se llama por su id (`cmp_home`) y el proxy de Rust rechaza
 * cualquier cabecera que no sea `local`. Una tarea de la VM lee el perfil de su agente en la VM.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { open, openTask, remote, row, until } from "../helpers/desktop-account.mjs";

const asesor = { name: "asesor", description: "Asesor", instructions: "", tools: [], model: null, origin: ".agents/agents/asesor/agent.md", folder: null, providers: ["codex"], own: true, own_scope: { kind: "workspace" }, level: "workspace" };
const profile = (icon) => ({ display_name: null, background: null, veil: 0.82, provider: null, model: null, effort: null, hidden: false, icon });
const withAgent = (task) => ({ ...task, agent: "asesor" });

test("Desk signed in: profile reads go through the fleet router, to the agent's machine, and the Rust proxy never sees a machine it rejects", async (t) => {
  const { app, relayCalls, native } = await open("agent-profiles-router", {
    relays: {
      cmp_vm: {
        state: "online",
        table: remote("Panel", "Tarea de la VM", {
          list_live_sessions: ({ project: p }) => (p === "p1" || p === "" ? [withAgent(row("t1", "Tarea de la VM"))] : []),
          list_agents: { agents: [asesor], rechazados: [] },
          list_agent_profiles: { asesor: profile("heart") },
          list_agent_status: [],
        }),
      },
    },
    extra: {
      list_live_sessions: ({ project: p }) => (p === "p1" || p === "" ? [withAgent(row("t1", "Tarea local"))] : []),
      list_agents: { agents: [asesor], rechazados: [] },
      list_agent_profiles: { asesor: profile("comet") },
    },
  });
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await openTask(app, "t1");
  assert.ok(await until(() => native("list_agent_profiles").length > 0), "the local task's agent profile is read on this computer");
  await openTask(app, "cmp_vm~t1");
  assert.ok(await until(() => relayCalls("cmp_vm", "list_agent_profiles").length > 0), "the VM task's agent profile is read on the VM");
  // Lo que llegó al IPC de Tauri, con su cabecera: es lo que vería el proxy de Rust.
  const seen = [...native("list_agent_profiles"), ...native("set_agent_icon")].map((call) => call.options?.headers?.["x-terminus-machine"] ?? null);
  assert.deepEqual(seen.filter((machine) => machine !== null && machine !== "local"), [], "the Rust proxy only ever sees `local` or no machine");
  assert.deepEqual(app.failures, []);
});
