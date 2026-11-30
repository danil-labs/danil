/**
 * El perfil de un agente se lee y se escribe en su máquina por el router de la flota de Desk, no por el
 * `invoke` crudo de Tauri: con sesión, esta computadora se llama por su id (`cmp_home`) y el proxy de Rust
 * rechaza cualquier cabecera que no sea `local`.
 * - Una tarea de esta computadora no lleva máquina: su fila no la trae y `taskMachine` solo desenvuelve el
 *   prefijo de otra. Su perfil va a la máquina de la ventana, sin cabecera.
 * - El borrador (la página de un agente abierta desde el dock) lleva la máquina del borrador, que con sesión
 *   es esta computadora por su id (`cmp_home`). El router la reconoce y la manda sin cabecera.
 * - Una tarea de la VM lee y escribe en la VM el perfil de su agente, su definición y su fondo.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { open, openTask, remote, row, until } from "../helpers/desktop-account.mjs";

const definition = (where, folder) => ({ name: "asesor", description: `Asesor de ${where}`, instructions: `Instrucciones de ${where}`, tools: [], model: null, origin: ".agents/agents/asesor/agent.md", folder, providers: ["codex"], own: true, own_scope: { kind: "workspace" }, level: "workspace" });
/** El mismo agente en las dos máquinas, con definiciones distintas: la vista tiene que enseñar y conservar la de su máquina. */
const HERE = definition("esta computadora", "/lab/.agents/agents/asesor");
const THERE = definition("la VM", "/vm/.agents/agents/asesor");
const VM_BACKGROUND = "/vm/agents/asesor/background.png";
const profile = (icon, background = null) => ({ display_name: null, background, veil: 0.82, provider: null, model: null, effort: null, hidden: false, icon });
const withAgent = (task) => ({ ...task, agent: "asesor" });
const PROFILE_COMMANDS = ["list_agent_profiles", "list_agents", "preview_file", "set_agent_icon", "save_agent_profile", "save_agent_declaration", "set_agent_background", "delete_agent", "set_agent_model", "set_agent_hidden"];

function boot(name) {
  return open(name, {
    relays: {
      cmp_vm: {
        state: "online",
        table: remote("Panel", "Tarea de la VM", {
          list_live_sessions: ({ project: p }) => (p === "p1" || p === "" ? [withAgent(row("t1", "Tarea de la VM"))] : []),
          list_agents: { agents: [THERE], rechazados: [] },
          list_agent_profiles: { asesor: profile("heart", VM_BACKGROUND) },
          list_agent_status: [],
          preview_file: ({ path }) => ({ data_url: path === VM_BACKGROUND ? "data:image/png;base64,dm0=" : null }),
          save_agent_profile: () => profile("heart", VM_BACKGROUND),
          save_agent_declaration: (args) => ({ ...THERE, ...args }),
          set_agent_background: () => profile("heart"),
          delete_agent: null,
        }),
      },
    },
    extra: {
      machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["agent_icon_v1"] }],
      set_agent_icon: (args) => ({ ...HERE, icon: args.icon }),
      save_agent_profile: () => profile("comet"),
      save_agent_declaration: (args) => ({ ...HERE, ...args }),
      set_agent_background: () => profile("comet"),
      delete_agent: null,
      // Esta computadora no tiene esa ruta: si la VM la pidiera aquí, no habría fondo que quitar.
      preview_file: () => ({ data_url: null }),
      list_live_sessions: ({ project: p }) => (p === "p1" || p === "" ? [withAgent(row("t1", "Tarea local"))] : []),
      list_agents: { agents: [HERE], rechazados: [] },
      list_agent_profiles: { asesor: profile("comet") },
    },
  });
}

/** Lo que llegó al IPC de Tauri, con su cabecera: es lo que vería el proxy de Rust. Solo `local` o ninguna. */
function assertRustProxyOnlySeesThisComputer(native) {
  const seen = PROFILE_COMMANDS.flatMap((command) => native(command)).map((call) => call.options?.headers?.["x-terminus-machine"] ?? null);
  assert.deepEqual(seen.filter((machine) => machine !== null && machine !== "local"), [], "the Rust proxy only ever sees `local` or no machine");
}

function profileView(app) {
  const doc = app.w.document;
  const view = () => doc.querySelector('button[aria-label="Volver a la conversación"]')?.parentElement.parentElement;
  const openFor = async (id) => {
    await openTask(app, id);
    doc.querySelector("header.bg-transparent button").click();
    assert.ok(await until(() => view()?.querySelector("[data-icon-picker]")), `${id}: the agent's profile opens`);
  };
  const close = () => view().querySelector('button[aria-label="Volver a la conversación"]').click();
  const type = (field, text) => {
    field.value = text;
    field.dispatchEvent(new app.w.Event("input", { bubbles: true }));
    field.dispatchEvent(new app.w.Event("change", { bubbles: true }));
  };
  const nameField = () => view().querySelector('input[placeholder="asesor"]');
  const descriptionField = () => [...view().querySelectorAll("input")].find((input) => input.value.startsWith("Asesor de") || input.value === "Asesor renovado");
  const instructionsField = () => view().querySelector("textarea");
  const folderButton = () => [...view().querySelectorAll("button")].find((b) => b.textContent.trim() === "Abrir su carpeta");
  return { doc, view, openFor, close, type, nameField, descriptionField, instructionsField, folderButton };
}

test("Desk signed in: profile reads and writes go through the fleet router, to the agent's machine, and the Rust proxy never sees a machine it rejects", async (t) => {
  const { app, relayCalls, native } = await boot("agent-profiles-router");
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  await openTask(app, "t1");
  assert.ok(await until(() => native("list_agent_profiles").length > 0), "the local task's agent profile is read on this computer");
  await openTask(app, "cmp_vm~t1");
  assert.ok(await until(() => relayCalls("cmp_vm", "list_agent_profiles").length > 0), "the VM task's agent profile is read on the VM");
  const { view, openFor, close, type, nameField } = profileView(app);

  // La tarea de esta computadora: su fila no trae máquina, así que va a la de la ventana, sin cabecera.
  await openFor("t1");
  view().querySelector('[data-icon-option="blossom"]').click();
  assert.ok(await until(() => native("set_agent_icon").length === 1), "the icon is written on this computer");
  type(nameField(), "Asesor local");
  assert.ok(await until(() => native("save_agent_profile").length === 1), "so is the display name");
  assert.equal(relayCalls("cmp_vm", "set_agent_icon").length + relayCalls("cmp_vm", "save_agent_profile").length, 0, "nothing of this computer's agent goes to the VM");
  close();

  // La tarea de la VM: su perfil se escribe en la VM.
  await openFor("cmp_vm~t1");
  type(nameField(), "Asesor de la VM");
  assert.ok(await until(() => relayCalls("cmp_vm", "save_agent_profile").length === 1), "the VM agent's display name is written on the VM");
  assert.equal(native("save_agent_profile").length, 1, "and never on this computer");
  assertRustProxyOnlySeesThisComputer(native);
  assert.deepEqual(app.failures, []);
});

test("Desk signed in: the profile shows and keeps the definition of the agent's machine; editing the description keeps the VM's instructions, and deleting confirms over the VM's definition", async (t) => {
  const { app, relayCalls, native } = await boot("agent-profiles-router-definition");
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const { doc, view, openFor, close, type, descriptionField, instructionsField, folderButton } = profileView(app);

  // Las instrucciones son distintas en cada máquina: cada tarea enseña las de la suya.
  await openFor("t1");
  assert.equal(instructionsField()?.value, HERE.instructions, "the local task's agent shows this computer's instructions");
  assert.ok(folderButton(), "this computer's agent folder can be opened here");
  close();
  await openFor("cmp_vm~t1");
  assert.ok(await until(() => instructionsField()?.value === THERE.instructions), "the VM task's agent shows the VM's instructions");
  assert.equal(descriptionField()?.value, THERE.description, "and the VM's description");
  assert.equal(folderButton(), undefined, "the VM agent's folder is a path on the VM: no button to open it here");
  assert.ok(relayCalls("cmp_vm", "list_agents").some((call) => call.args?.project === "p1"), "the definition is read on the VM");

  // Cambiar solo la descripción: la declaración que llega a la VM conserva sus instrucciones.
  type(descriptionField(), "Asesor renovado");
  assert.ok(await until(() => relayCalls("cmp_vm", "save_agent_declaration").length === 1), "the declaration is written on the VM");
  assert.deepEqual(relayCalls("cmp_vm", "save_agent_declaration")[0].args, { project: "p1", name: "asesor", description: "Asesor renovado", instructions: THERE.instructions }, "only the description changes; the VM's instructions stay");
  assert.equal(native("save_agent_declaration").length, 0, "nothing is declared on this computer");

  // Borrar: la confirmación se abre sobre la definición de la VM y el borrado va a la VM.
  [...view().querySelectorAll("button")].find((b) => b.textContent.trim() === "Eliminar agente").click();
  const dialog = () => doc.querySelector('[role="dialog"]');
  assert.ok(await until(() => dialog()?.textContent.includes("¿Eliminar a")), "the delete confirmation opens");
  assert.equal(instructionsField()?.value, THERE.instructions, "behind it, the VM's definition");
  [...dialog().querySelectorAll("button")].find((b) => b.textContent.trim() === "Eliminar").click();
  assert.ok(await until(() => relayCalls("cmp_vm", "delete_agent").length === 1), "the agent is deleted on the VM");
  assert.equal(native("delete_agent").length, 0, "and not on this computer");
  assertRustProxyOnlySeesThisComputer(native);
  assert.deepEqual(app.failures, []);
});

test("Desk signed in: a VM agent's background can't be chosen here (with the reason) and is removed on the VM; a local one can be chosen", async (t) => {
  const { app, relayCalls, native } = await boot("agent-profiles-router-background");
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const { view, openFor, close } = profileView(app);
  const pick = () => view().querySelector("[data-background-pick]");
  const clear = () => view().querySelector("[data-background-clear]");
  const reason = () => view().querySelector("[data-background-locked-reason]");

  await openFor("t1");
  assert.equal(pick().disabled, false, "a local agent's background can be chosen");
  assert.equal(reason(), null, "with no notice");
  close();

  await openFor("cmp_vm~t1");
  assert.ok(await until(() => relayCalls("cmp_vm", "preview_file").some((call) => call.args?.path === VM_BACKGROUND)), "the VM agent's background is previewed on the VM");
  assert.equal(native("preview_file").filter((call) => call.args?.path === VM_BACKGROUND).length, 0, "not on this computer, which doesn't have it");
  assert.equal(pick().disabled, true, "a VM agent's background can't be chosen from this computer");
  assert.equal(reason()?.textContent, "No disponible en esta máquina: el agente corre en otra.", "and the view says why");
  assert.equal(pick().title, reason().textContent);
  assert.ok(await until(() => clear()), "the VM agent's background can be removed");
  clear().click();
  assert.ok(await until(() => relayCalls("cmp_vm", "set_agent_background").length === 1), "it is removed on the VM");
  assert.deepEqual(relayCalls("cmp_vm", "set_agent_background")[0].args, { project: "p1", name: "asesor", source: null });
  assert.equal(native("set_agent_background").length, 0, "and this computer's agent keeps its background");
  assertRustProxyOnlySeesThisComputer(native);
  assert.deepEqual(app.failures, []);
});

test("Desk signed in: the draft carries this computer's id (`cmp_home`) and the router sends the agent's profile here without a header", async (t) => {
  const { app, relayCalls, native } = await boot("agent-profiles-router-draft");
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const { doc, view, type, nameField, instructionsField } = profileView(app);
  // La página del agente desde el dock es el borrador: su máquina es la del borrador, no la de una tarea.
  doc.querySelector('[data-rail-section="agents"][data-collapsed="true"] [data-rail-section-toggle="agents"]')?.click();
  const entry = () => doc.querySelector('[data-rail-section="agents"] [data-dock-agent="asesor"]');
  assert.ok(await until(() => entry()), "the dock lists the agent");
  entry().click();
  const header = () => doc.querySelector("[data-agent-page] header");
  assert.ok(await until(() => header()?.textContent.includes("asesor")), "the agent's page opens in the draft");
  header().querySelector('button[aria-label="Configuración del agente"]').click();
  assert.ok(await until(() => view()?.querySelector("[data-icon-picker]")), "the agent's profile opens");
  assert.equal(instructionsField()?.value, HERE.instructions, "it shows this computer's definition");
  type(nameField(), "Asesor del borrador");
  assert.ok(await until(() => native("save_agent_profile").length === 1), "the display name is written on this computer");
  assert.equal(relayCalls("cmp_vm", "save_agent_profile").length, 0, "not on the VM");
  assertRustProxyOnlySeesThisComputer(native);
  assert.deepEqual(app.failures, []);
});
