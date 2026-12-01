/**
 * El modal «Filtrar y agrupar» del riel izquierdo ofrece únicamente Agrupar
 * (sin agrupar, por carpeta, por estado del código, por Danil Bot, por proveedor IA
 * y, con varias máquinas, por máquina) y Ordenar — sin sección «Carpetas» ni «Agente».
 * Monta `dist/` con el IPC simulado.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { sleep } from "../helpers/jsdom-app.mjs";
import { boot, RESPONSES } from "../helpers/mount-guard.mjs";

const declaration = (name) => ({
  name,
  description: `Agente ${name}`,
  instructions: "",
  tools: [],
  model: null,
  origin: `.agents/agents/${name}/agent.md`,
  folder: null,
  providers: ["codex"],
  own: true,
  own_scope: { kind: "workspace" },
});

const task = (id, agent = null, provider = "codex") => ({
  id,
  title: `Tarea ${id}`,
  last_message: "",
  provider,
  model: provider === "claude" ? "claude-opus-4-6" : "gpt-5.6",
  refs: [],
  updated_at: 0,
  turns: 1,
  parent: null,
  esperando: false,
  agent,
});

const responses = {
  ...RESPONSES,
  list_projects: [
    { id: "A", name: "Carpeta A", node: null, kind: "folder", working_directory: "/lab/a", sources: [] },
    { id: "B", name: "Carpeta B", node: null, kind: "folder", working_directory: "/lab/b", sources: [] },
  ],
  list_live_sessions: ({ project }) =>
    project === "A"
      ? [task("ta", "architect", "claude"), task("tc", null, "")]
      : project === "B"
        ? [task("tb", "tech-lead", "codex")]
        : [],
  list_agents: () => ({ agents: [declaration("architect"), declaration("tech-lead")], rechazados: [] }),
  list_agent_status: () => [],
  list_agent_profiles: {
    architect: { display_name: "Architect Bot", icon: null, hidden: false },
  },
};

async function until(check, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) if (check()) return true;
  return check();
}

test("«Filtrar y agrupar» muestra solo Agrupar y Ordenar, ofrece Por Danil Bot y Por proveedor IA, y agrupa/pliega correctamente", async (t) => {
  const app = await boot("listo", "sidebar-filter-grouping-ordering-only", responses);
  t.after(() => app.w.dispatchEvent(new app.w.Event("pagehide")));
  const doc = app.w.document;

  assert.ok(await until(() => doc.querySelector("[data-sidebar-filter]")), "el botón Filtrar y agrupar aparece");
  const trigger = doc.querySelector("[data-sidebar-filter]");
  trigger.click();

  assert.ok(await until(() => doc.querySelector('[role="menu"][aria-label="Filtrar y agrupar"]')), "el menú Filtrar y agrupar abre");
  const menu = doc.querySelector('[role="menu"][aria-label="Filtrar y agrupar"]');
  const groups = [...menu.querySelectorAll('[role="group"]')].map((el) => el.getAttribute("aria-label"));
  assert.deepEqual(groups, ["Agrupar", "Ordenar"]);

  const groupSection = menu.querySelector('[role="group"][aria-label="Agrupar"]');
  const groupRadios = [...groupSection.querySelectorAll('[role="menuitemradio"]')];
  const groupItems = groupRadios.map((el) => el.textContent?.trim() ?? "");
  assert.ok(groupItems.some((label) => /Sin agrupar/.test(label)), "conserva Sin agrupar");
  assert.ok(groupItems.some((label) => /Por carpeta/.test(label)), "conserva Por carpeta");
  assert.ok(groupItems.some((label) => /Por estado del código/.test(label)), "conserva Por estado del código");
  assert.ok(groupItems.some((label) => /Por Danil Bot/.test(label)), "incluye Por Danil Bot");
  assert.ok(groupItems.some((label) => /Por proveedor IA/.test(label)), "incluye Por proveedor IA");

  const sortSection = menu.querySelector('[role="group"][aria-label="Ordenar"]');
  const sortItems = [...sortSection.querySelectorAll('[role="menuitemradio"]')].map((el) => el.textContent?.trim() ?? "");
  assert.ok(sortItems.some((label) => /Por fecha de creación/.test(label)), "conserva Por fecha de creación");
  assert.ok(sortItems.some((label) => /Por actividad reciente/.test(label)), "conserva Por actividad reciente");
  assert.ok(sortItems.some((label) => /Por estado/.test(label)), "conserva Por estado");

  assert.equal(menu.querySelector('[role="group"][aria-label="Carpetas"]'), null, "no debe existir grupo Carpetas");
  assert.equal(menu.querySelector('[role="group"][aria-label="Agente"]'), null, "no debe existir grupo Agente");
  assert.equal(/Carpeta A|Carpeta B/.test(menu.textContent ?? ""), false, "no deben listarse carpetas en el modal");
  assert.equal(/architect|tech-lead/.test(menu.textContent ?? ""), false, "no deben listarse nombres de agentes en el modal");

  // Seleccionar «Por Danil Bot» agrupa por bot (con display_name y Sin Danil Bot) y permite plegar/desplegar.
  const byBotBtn = groupRadios.find((el) => /Por Danil Bot/.test(el.textContent ?? ""));
  assert.ok(byBotBtn);
  byBotBtn.click();
  assert.ok(await until(() => doc.querySelector('[data-sidebar-group-kind="agent"]')), "se pintan grupos por Danil Bot");
  const botSections = [...doc.querySelectorAll('[data-sidebar-group-kind="agent"]')];
  assert.deepEqual(
    botSections.map((el) => el.getAttribute("aria-label")),
    ["Architect Bot", "tech-lead", "Sin Danil Bot"],
  );
  const botToggle = botSections[0].querySelector("button[aria-expanded]");
  assert.ok(botToggle, "la cabecera de Danil Bot tiene botón de plegado");
  assert.equal(botToggle.getAttribute("aria-expanded"), "true");
  botToggle.click();
  await sleep(40);
  assert.equal(botSections[0].querySelector("[data-sesion]"), null, "plegar oculta las tareas del grupo");
  botToggle.click();
  await sleep(40);
  assert.ok(botSections[0].querySelector('[data-sesion="ta"]'), "desplegar vuelve a mostrar las tareas");

  // Seleccionar «Por proveedor IA» formatea nombres de proveedores y deja Sin proveedor IA al final.
  const byProviderBtn = groupRadios.find((el) => /Por proveedor IA/.test(el.textContent ?? ""));
  assert.ok(byProviderBtn);
  byProviderBtn.click();
  assert.ok(await until(() => doc.querySelector('[data-sidebar-group-kind="provider"]')), "se pintan grupos por proveedor IA");
  const providerSections = [...doc.querySelectorAll('[data-sidebar-group-kind="provider"]')];
  assert.deepEqual(
    providerSections.map((el) => el.getAttribute("aria-label")),
    ["Claude Code", "Codex", "Sin proveedor IA"],
  );
  const providerToggle = providerSections[0].querySelector("button[aria-expanded]");
  assert.ok(providerToggle, "la cabecera de proveedor IA tiene botón de plegado");
  providerToggle.click();
  await sleep(40);
  assert.equal(providerSections[0].querySelector("[data-sesion]"), null, "plegar oculta las tareas del proveedor");
  providerToggle.click();
  await sleep(40);
  assert.ok(providerSections[0].querySelector('[data-sesion="ta"]'), "desplegar vuelve a mostrar las tareas del proveedor");
});
