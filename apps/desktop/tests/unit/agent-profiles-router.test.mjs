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
          save_agent_profile: () => profile("heart"),
        }),
      },
    },
    extra: {
      machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["agent_icon_v1"] }],
      set_agent_icon: (args) => ({ ...asesor, icon: args.icon }),
      save_agent_profile: () => profile("comet"),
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
  const doc = app.w.document;
  const view = () => doc.querySelector('button[aria-label="Volver a la conversación"]')?.parentElement.parentElement;
  const openProfile = async (id) => {
    await openTask(app, id);
    doc.querySelector("header.bg-transparent button").click();
    assert.ok(await until(() => view()?.querySelector("[data-icon-picker]")), `${id}: the agent's profile opens`);
  };
  const rename = async (text) => {
    const input = view().querySelector('input[placeholder="asesor"]');
    input.value = text;
    input.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    input.dispatchEvent(new app.w.Event("change", { bubbles: true }));
  };

  // La tarea de esta computadora: con sesión, su máquina es `cmp_home`, no `local`.
  await openProfile("t1");
  view().querySelector('[data-icon-option="blossom"]').click();
  assert.ok(await until(() => native("set_agent_icon").length === 1), "the icon is written on this computer");
  await rename("Asesor local");
  assert.ok(await until(() => native("save_agent_profile").length === 1), "so is the display name");
  assert.equal(relayCalls("cmp_vm", "set_agent_icon").length + relayCalls("cmp_vm", "save_agent_profile").length, 0, "nothing of this computer's agent goes to the VM");
  view().querySelector('button[aria-label="Volver a la conversación"]').click();

  // La tarea de la VM: su perfil se escribe en la VM.
  await openProfile("cmp_vm~t1");
  await rename("Asesor de la VM");
  assert.ok(await until(() => relayCalls("cmp_vm", "save_agent_profile").length === 1), "the VM agent's display name is written on the VM");
  assert.equal(native("save_agent_profile").length, 1, "and never on this computer");
  // Lo que llegó al IPC de Tauri, con su cabecera: es lo que vería el proxy de Rust.
  const seen = ["list_agent_profiles", "set_agent_icon", "save_agent_profile", "set_agent_model", "set_agent_hidden"].flatMap((command) => native(command)).map((call) => call.options?.headers?.["x-terminus-machine"] ?? null);
  assert.deepEqual(seen.filter((machine) => machine !== null && machine !== "local"), [], "the Rust proxy only ever sees `local` or no machine");
  assert.deepEqual(app.failures, []);
});
