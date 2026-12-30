import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SIDEBAR_VIEW, GROUPINGS, agentOptions, applySidebarView, groupKey, groupLabel, groupingLabel, providerDisplayLabel, sanitizeSidebarView, scopeLabel } from "../../src/lib/tasks/index.ts";
import { DANIL_CREDITS_MODEL, creditsBalanceState, danilCreditsTierLabel, danilServiceOf, formatCreditsCount, formatCreditsFromMicro, formatCreditsInteger, isDanilCreditsModel, isDanilFreeRouterModel, normalizeDanilCreditsCatalogId, normalizeDanilCreditsModelId, parseAffordableDanilCreditsModel } from "../../src/lib/tasks/index.ts";
import { delegatedAttention, delegatedFamilies, delegatedOf, flattenTasks, launcherOf, withFamilyActivity } from "../../src/lib/tasks/index.ts";
import { modelPresentation, routerAvailable, routerOfferState } from "../../src/lib/tasks/model-presentation.ts";
import { modelName } from "../../src/lib/tasks/preview.ts";
import { modelName as m4_modelName, previewLabel, taskPreview, taskTitle } from "../../src/lib/tasks/index.ts";
import { chipModel, defaultSurfaceModel, menuSurfaces, type Surface, surfaceHas, surfaceOf } from "../../src/lib/tasks/index.ts";
import { WORK_STATUS_LABELS } from "../../src/index.ts";
import { canFinishTask, resolveTaskGit, UNKNOWN_TASK_GIT, WORK_STATES, workStateOf, type TaskGit, type WorkState } from "../../src/lib/tasks/index.ts";
import { cardPull } from "../../src/lib/tasks/index.ts";
import { buildTaskTree, remoteLauncherOf, taskDescendants, withRemoteLaunchers, type RemoteScope } from "../../src/lib/tasks/index.ts";
import { taskCard } from "../../src/lib/tasks/index.ts";
import { readTaskGit, retainGitObservation, type TaskGitStatus } from "../../src/lib/tasks/index.ts";

{
{
const task = (id: string, agent: string | null, extra: object = {}) => ({ id, agent, esperando: false, ...extra });
const ctx = { live: [], approving: [] };

test("el filtro no ofrece un agente desinstalado sin tareas y avisa del que aún tiene", () => {
  const options = agentOptions(["the-bride"], [task("t1", "the-bride"), task("t2", "bill"), task("t3", "cm", { archived: true })]);
  assert.deepEqual(options, [
    { name: "the-bride", installed: true },
    { name: "bill", installed: false },
  ]);
});

test("agrupar por proveedor IA normaliza ids, pone Sin proveedor IA al final y formatea nombres conocidos", () => {
  assert.equal(sanitizeSidebarView({ group: "provider" }).group, "provider");
  const tasks = [
    task("t1", null, { provider: "Claude" }),
    task("t2", null, { provider: "" }),
    task("t3", null, { provider: "codex" }),
    task("t4", null, { provider: "claude" }),
    task("t5", null, { provider: "free-router-opencode" }),
    task("t6", null, { provider: "antigravity" }),
    task("t7", null, { provider: "grok" }),
    task("t8", null, { provider: "opencode" }),
    task("t9", null, { provider: "custom-llm" }),
    task("t10", null),
  ];
  const grouped = applySidebarView(tasks, { ...DEFAULT_SIDEBAR_VIEW, group: "provider" }, ctx);
  assert.deepEqual(
    grouped.map((g) => [g.kind, g.key, g.tasks.map((t) => t.id)]),
    [
      ["provider", "claude", ["t1", "t4"]],
      ["provider", "codex", ["t3"]],
      ["provider", "free-router-opencode", ["t5"]],
      ["provider", "antigravity", ["t6"]],
      ["provider", "grok", ["t7"]],
      ["provider", "opencode", ["t8"]],
      ["provider", "custom-llm", ["t9"]],
      ["provider", "", ["t2", "t10"]],
    ],
  );
  assert.equal(groupingLabel("es", "provider"), "Por proveedor IA");
  assert.equal(groupingLabel("en", "provider"), "By AI provider");
  assert.equal(scopeLabel("es", { ...DEFAULT_SIDEBAR_VIEW, group: "provider" }, (id) => id), "Todas las carpetas · por proveedor IA");
  assert.equal(scopeLabel("en", { ...DEFAULT_SIDEBAR_VIEW, group: "provider" }, (id) => id), "All folders · by AI provider");
  assert.deepEqual(
    grouped.map((g) => groupLabel("es", g, (id) => id)),
    ["Claude Code", "ChatGPT/Codex", "Free Router · OpenCode", "Antigravity", "Grok", "OpenCode", "custom-llm", "Sin proveedor IA"],
  );
  assert.equal(groupLabel("en", grouped[grouped.length - 1], (id) => id), "No AI provider");
  assert.equal(providerDisplayLabel("claude"), "Claude Code");
  assert.equal(providerDisplayLabel("unknown-provider"), "unknown-provider");
  assert.equal(groupKey(grouped[0]), "provider:claude");
});

test("por máquina, la de la ventana primero y las demás por su tarea más nueva", () => {
  const tasks = [task("t1", null, { machine: "vm-2" }), task("t2", null), task("t3", null, { machine: "vm-1" }), task("t4", null, { machine: "vm-2" })];
  const grouped = applySidebarView(tasks, { ...DEFAULT_SIDEBAR_VIEW, group: "machine" }, ctx);
  assert.deepEqual(grouped.map((g) => [g.key, g.tasks.map((t) => t.id)]), [["", ["t2"]], ["vm-2", ["t1", "t4"]], ["vm-1", ["t3"]]]);
  assert.equal(groupLabel("es", grouped[0], (id) => id), "Esta máquina");
  assert.equal(groupLabel("es", grouped[1], (id) => id, (id) => id.toUpperCase()), "VM-2");
});

const byFolder = { ...DEFAULT_SIDEBAR_VIEW, group: "folder" as const };
const names = (id: string) => ({ danil: "Danil", harness: "Harness" })[id] ?? id;

test("una carpeta en dos máquinas son dos grupos rotulados, esta primero y las demás por su tarea más nueva", () => {
  const tasks = [
    task("t1", null, { folder: "danil", machine: "vm-2" }),
    task("t2", null, { folder: "harness" }),
    task("t3", null, { folder: "danil", machine: "vm-1" }),
    task("t4", null, { folder: "danil" }),
    task("t5", null, { folder: "danil", machine: "vm-2", pinned: true }),
  ];
  const grouped = applySidebarView(tasks, byFolder, ctx);
  assert.deepEqual(grouped.map((g) => [g.key, g.machine, g.tasks.map((t) => t.id)]), [
    ["danil", "", ["t4"]],
    ["danil", "vm-2", ["t5", "t1"]],
    ["danil", "vm-1", ["t3"]],
    ["harness", undefined, ["t2"]],
  ]);
  const machine = (id: string) => ({ "vm-1": "vm-principal", "vm-2": "vm-pruebas" })[id] ?? id;
  assert.deepEqual(grouped.map((g) => groupLabel("es", g, names, machine)), ["Danil · Esta máquina", "Danil · vm-pruebas", "Danil · vm-principal", "Harness"]);
  assert.deepEqual(grouped.map(groupKey), ["folder:danil@", "folder:danil@vm-2", "folder:danil@vm-1", "folder:harness"]);
});

test("ordenar por estado pone arriba lo que te necesita, luego lo listo sin ver, lo que trabaja y lo visto", () => {
  const tasks = [
    task("visto", null, { created_at: 9, updated_at: 9 }),
    task("trabaja", null, { created_at: 8, updated_at: 8 }),
    task("lista", null, { created_at: 7, updated_at: 7, sin_ver: true }),
    task("detenida", null, { created_at: 6, updated_at: 6, outcome: "interrupted" }),
    task("falló", null, { created_at: 5, updated_at: 5, outcome: "failed" }),
    task("pregunta", null, { created_at: 4, updated_at: 4, esperando: true }),
    task("fijada", null, { created_at: 1, updated_at: 1, pinned: true }),
  ];
  const [group] = applySidebarView(tasks, { ...DEFAULT_SIDEBAR_VIEW, group: "none", sort: "status" }, { live: ["trabaja"], approving: [] });
  assert.deepEqual(group.tasks.map((t) => t.id), ["fijada", "falló", "pregunta", "lista", "trabaja", "detenida", "visto"]);
});

test("ordenar por actividad usa el último turno; por creación se queda el orden de entrada", () => {
  const tasks = [
    task("nueva", null, { created_at: 3, updated_at: 3 }),
    task("media", null, { created_at: 2, updated_at: 2, last_turn_at: 50 }),
    task("vieja", null, { created_at: 1, updated_at: 10 }),
  ];
  const ids = (sort: "created" | "recent") =>
    applySidebarView(tasks, { ...DEFAULT_SIDEBAR_VIEW, group: "none", sort }, ctx)[0].tasks.map((t) => t.id);
  assert.deepEqual(ids("created"), ["nueva", "media", "vieja"]);
  assert.deepEqual(ids("recent"), ["media", "vieja", "nueva"]);
});

test("el grupo Chat (clave vacía) se rotula «Chat», sobrevive al filtro guardado y filtra tareas sin carpeta", () => {
  const emptyChat = { kind: "folder" as const, key: "", tasks: [] };
  assert.equal(groupLabel("es", emptyChat, names), "Chat");
  assert.equal(groupLabel("en", emptyChat, names), "Chat");

  const saved = sanitizeSidebarView({ folders: ["", "danil", "", 42], group: "folder" });
  assert.deepEqual(saved.folders, ["", "danil"]);
  assert.equal(scopeLabel("es", { ...DEFAULT_SIDEBAR_VIEW, folders: [""] }, names), "Chat · por carpeta");
  assert.equal(scopeLabel("en", { ...DEFAULT_SIDEBAR_VIEW, folders: ["danil", ""] }, names), "Danil, Chat · by folder");

  const tasks = [
    task("p1", null, { folder: "danil" }),
    task("c1", null, { folder: "" }),
    task("c2", null, { folder: null, machine: "vm-1" }),
  ];
  const onlyChat = applySidebarView(tasks, sanitizeSidebarView({ folders: [""], group: "folder" }), ctx);
  assert.deepEqual(onlyChat.map((g) => [g.kind, g.key, g.machine, g.tasks.map((t) => t.id)]), [
    ["folder", "", undefined, ["c1", "c2"]],
  ]);
});

// Merged from danil-services.test.ts
{
test("only valid Danil Credits pattern models and Free Router are presented as services", () => {
  assert.equal(DANIL_CREDITS_MODEL, "danil-credits/danil/equilibrado");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/ligero"), "Ligero");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/equilibrado"), "Equilibrado");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/avanzado"), "Avanzado");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/rapido"), null, "new tier delegates label to live catalog");
  assert.equal(danilCreditsTierLabel("opencode-go/kimi"), null);
  for (const tier of [
    "danil-credits/danil/ligero",
    "danil-credits/danil/equilibrado",
    "danil-credits/danil/avanzado",
  ]) {
    assert.equal(isDanilCreditsModel(tier), true);
    assert.equal(danilServiceOf(tier), "credits");
  }
  assert.equal(isDanilCreditsModel("danil-credits/danil/rapido"), true, "new tier matching canonical pattern is accepted");
  assert.equal(normalizeDanilCreditsModelId("danil/rapido"), "danil-credits/danil/rapido");
  assert.equal(danilServiceOf("danil-credits/danil/rapido"), "credits");
  assert.equal(isDanilCreditsModel("danil-credits/danil/"), false, "empty tier slug is rejected");
  assert.equal(isDanilCreditsModel("danil-credits/deepseek/deepseek-v4.1-flash"), false, "retired pilot id is rejected");
  assert.equal(danilServiceOf("danil-credits/deepseek/deepseek-v4.1-flash"), null);
  assert.equal(danilServiceOf("danil-free/reflection/beam-free"), "router", "compatible con motor viejo");
  assert.equal(danilServiceOf("danil-free/reflection/beam-contributor"), "router", "acepta cualquier modelo vivo del router");
  assert.equal(isDanilFreeRouterModel("danil-free/"), false, "prefijo vacío no es modelo válido");
  assert.equal(danilServiceOf("danil-free/"), null);
  assert.equal(danilServiceOf("reflection/beam-free"), null, "a bare upstream id is not the router route");
  assert.equal(danilServiceOf("opencode-go/kimi"), null);
  assert.equal(danilServiceOf(null), null);
  assert.equal(danilServiceOf(undefined), null);
});

test("an unknown balance is unavailable, never zero", () => {
  assert.deepEqual(creditsBalanceState(undefined), { kind: "loading" });
  assert.deepEqual(creditsBalanceState(null), { kind: "unavailable" });
  assert.deepEqual(creditsBalanceState(Number.NaN), { kind: "unavailable" });
  assert.deepEqual(creditsBalanceState(0), { kind: "amount", count: 0 });
  assert.deepEqual(creditsBalanceState(42), { kind: "amount", count: 42 });
});

test("formatCreditsCount rounds cleanly to 2 decimals without hiding positive micro-balances", () => {
  assert.equal(formatCreditsCount(0), "0");
  assert.equal(formatCreditsCount(42), "42");
  assert.equal(formatCreditsCount(974.879097), "974.88");
  assert.equal(formatCreditsCount(12.5), "12.5");
  assert.equal(formatCreditsCount(12.001), "12");
  assert.equal(formatCreditsCount(0.004), "<0.01");
});

test("formatCreditsInteger truncates decimals to whole numbers without overstating balance", () => {
  assert.equal(formatCreditsInteger(974.88), "974");
  assert.equal(formatCreditsInteger(50), "50");
  assert.equal(formatCreditsInteger(0.9), "0");
  assert.equal(formatCreditsInteger(0), "0");
  assert.equal(formatCreditsInteger(-5), "0");
  assert.equal(formatCreditsInteger(Number.NaN), "0");
});

test("formatCreditsFromMicro formats exact micro-MXN strings without losing positive micro-balances", () => {
  assert.equal(formatCreditsFromMicro("0"), "0");
  assert.equal(formatCreditsFromMicro("1000000"), "1");
  assert.equal(formatCreditsFromMicro("3500000"), "3.5");
  assert.equal(formatCreditsFromMicro("12340000"), "12.34");
  assert.equal(formatCreditsFromMicro("5000"), "<0.01");
  assert.equal(formatCreditsFromMicro("10000"), "0.01");
  assert.equal(formatCreditsFromMicro("-1"), null);
  assert.equal(formatCreditsFromMicro("1.5"), null);
  assert.equal(formatCreditsFromMicro(""), null);
  assert.equal(formatCreditsFromMicro(undefined), null);
});

test("parseAffordableDanilCreditsModel validates pattern without a hardcoded tier list", () => {
  assert.equal(normalizeDanilCreditsModelId("danil/avanzado"), "danil-credits/danil/avanzado");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/equilibrado", "en"), "Balanced");
  assert.equal(danilCreditsTierLabel("danil-credits/danil/ligero", "en"), "Light");
  assert.equal(danilCreditsTierLabel("danil/avanzado", "en"), "Advanced");

  // Pattern ^danil/[a-z0-9-]{1,40}$ accepts existing and future catalog tiers, rejects malformed values.
  assert.equal(parseAffordableDanilCreditsModel("danil/ligero"), "danil-credits/danil/ligero");
  assert.equal(parseAffordableDanilCreditsModel("danil/equilibrado"), "danil-credits/danil/equilibrado");
  assert.equal(parseAffordableDanilCreditsModel("danil/mini-2027"), "danil-credits/danil/mini-2027");
  assert.equal(parseAffordableDanilCreditsModel("danil/avanzado"), "danil-credits/danil/avanzado");
  assert.equal(parseAffordableDanilCreditsModel("danil-credits/danil/ligero"), null);
  assert.equal(parseAffordableDanilCreditsModel("danil/MAYUS"), null);
  assert.equal(parseAffordableDanilCreditsModel(`danil/${"a".repeat(41)}`), null);
  assert.equal(parseAffordableDanilCreditsModel("opencode-go/kimi"), null);
  assert.equal(parseAffordableDanilCreditsModel(""), null);
  assert.equal(parseAffordableDanilCreditsModel(undefined), null);

  assert.equal(normalizeDanilCreditsCatalogId("danil/mini-2027"), "danil-credits/danil/mini-2027");
  assert.equal(normalizeDanilCreditsCatalogId("danil-credits/danil/mini-2027"), "danil-credits/danil/mini-2027");
  assert.equal(normalizeDanilCreditsCatalogId("opencode-go/kimi"), null);
});
}

// Merged from flat.test.ts
{
const row = (id: string, created_at: number, extra: object = {}) => ({ id, created_at, ...extra });

// Al archivar o finalizar la madre, sus subtareas subían al riel: la regla miraba
// si el lanzador estaba en la lista, no si la tarea era una subtarea.

test("las delegadas de un lanzador: vivas, directas y de la más nueva a la más vieja", () => {
  const rows = [
    row("l", 1),
    row("d1", 2, { launched_by: "l" }),
    row("d2", 4, { parent: "l" }),
    row("vieja", 3, { launched_by: "l", archived: true }),
    row("nieta", 5, { launched_by: "d1" }),
    row("otra", 6),
  ];
  assert.deepEqual(delegatedOf(rows, "l").map((r) => r.id), ["d2", "d1"]);
  assert.equal(launcherOf({ parent: "p", launched_by: "q" }), "p");
  assert.equal(launcherOf({}), null);
});

test("un receptor de handoff no sale al riel y su actividad sube a la entrada de la familia", () => {
  const rows = [
    { ...row("raiz", 3), sin_ver: false },
    { ...row("a", 2), launched_by: null, launcher_available: false, handoff_parent: "raiz" },
    { ...row("b", 1), launched_by: null, launcher_available: false, handoff_parent: "a", esperando: true },
  ];
  assert.deepEqual(flattenTasks({ p: rows }).map((t) => t.row.id), ["raiz"]);
  assert.equal(launcherOf(rows[2]), "a");
  assert.deepEqual(delegatedOf(rows, "raiz").map((r) => r.id), ["a"]);
  const families = delegatedFamilies(rows);
  assert.deepEqual(families.get("raiz"), ["a", "b"], "launcher_available:false no corta la arista");
  assert.equal(delegatedAttention(rows, [], []).esperando, true);
  assert.equal(delegatedAttention(rows, [], ["b"]).aprobando, true);
});

test("la entrada visible carga la aprobación de su receptor escondido, sin mezclar máquinas", () => {
  const raiz = { ...row("raiz", 2), host: "h1" };
  const otra = { ...row("raiz", 2), host: "h2" };
  const b = { ...row("b", 1), host: "h1", handoff_parent: "raiz", launcher_available: false };
  const [conFamilia, sinFamilia] = withFamilyActivity([raiz, otra], [b], (r) => r.host, (rows) => delegatedAttention(rows, [], ["b"]));
  assert.equal(conFamilia.delegated_activity?.aprobando, true);
  assert.equal(sinFamilia, otra, "sin familia, la misma fila");
});
}

// Merged from model-presentation.test.ts
{

test("modelPresentation displays the live catalog label without hardcoded overrides", () => {
  assert.deepEqual(modelPresentation("danil-free/reflection/beam-contributor", "Reflection: Beam 1.0 Contributor"), {
    label: "Reflection: Beam 1.0 Contributor",
    creator: null,
  });
  assert.deepEqual(modelPresentation("danil-free/reflection/beam-free"), {
    label: "danil-free/reflection/beam-free",
    creator: null,
  });
});

test("consent cannot manufacture availability when no live danil-free route is present", () => {
  assert.equal(routerAvailable([]), false);
  assert.equal(routerAvailable([{ id: "reflection/beam-1.0-501b-a23b", gratis: true }]), false);
  assert.equal(routerAvailable([{ id: "danil-free/", gratis: true }]), false);
  assert.equal(routerAvailable([{ id: "danil-free/reflection/beam-free", gratis: false }]), false);
  assert.equal(routerAvailable([{ id: "danil-free/reflection/beam-free" }]), false);
  assert.equal(routerAvailable([{ id: "danil-free/reflection/beam-free", gratis: true }]), true);
  assert.equal(routerAvailable([{ id: "danil-free/reflection/beam-contributor", gratis: true }]), true);
});

test("la fila del Router dice una sola cosa según política, sí y ruta", () => {
  assert.equal(routerOfferState(undefined, null), "loading");
  assert.equal(routerOfferState(null, null), "update_engine");
  assert.equal(routerOfferState({ enabled: false, accepted: false }, null), "unavailable");
  assert.equal(routerOfferState({ enabled: true, accepted: false }, null), "activate");
  assert.equal(routerOfferState({ enabled: true, accepted: true }, false), "unavailable");
  assert.equal(routerOfferState({ enabled: true, accepted: true }, null), "loading");
  assert.equal(routerOfferState({ enabled: true, accepted: true }, true), "ready");
});
}

// Merged from preview.test.ts
{
const row = { id: "t1", title: "Revisar el checkout", esperando: false, folder: "p1", agent: "Ada", provider: "claude", model: "claude-opus-5-5", last_message: "  Listo, abrí el PR.  " };

test("la vista previa dice lo de la tarjeta flotante del escritorio, en su orden", () => {
  const p = taskPreview("es", { ...row, machine: "Mac", machine_on: false }, { live: [], approving: [] });
  assert.equal(p.title, "Revisar el checkout");
  assert.equal(p.excerpt, "Listo, abrí el PR.");
  assert.equal(p.folder, "p1");
  assert.equal(p.agent, "Ada");
  assert.equal(p.provider, "claude");
  assert.equal(p.mark, "claude");
  assert.equal(p.model, "Claude Opus 5.5");
  assert.deepEqual(p.machine, { id: "Mac", on: false });
  assert.deepEqual(p.actions, ["open", "pin", "archive"]);
  assert.deepEqual(taskPreview("es", { ...row, pinned: true, archived: true }, { live: [], approving: [] }).actions, ["open", "unpin"]);
  assert.equal(taskPreview("es", { ...row, model: null, last_message: " " }, { live: [], approving: [] }).model, null);
  assert.equal(taskPreview("es", { ...row, last_message: " " }, { live: [], approving: [] }).excerpt, null);
  const credits = taskPreview("es", { ...row, provider: "opencode", model: "danil-credits/danil/equilibrado" }, { live: [], approving: [] });
  assert.equal(credits.mark, "danil");
});

test("las palabras son las del escritorio", () => {
  assert.equal(previewLabel("es", "open"), "Abrir");
  assert.equal(previewLabel("es", "pin"), "Fijar");
  assert.equal(previewLabel("es", "unpin"), "Desfijar");
  assert.equal(previewLabel("es", "archive"), "Archivar");
  assert.equal(previewLabel("es", "folder"), "Carpeta");
  assert.equal(previewLabel("es", "provider"), "Proveedor");
  assert.equal(previewLabel("en", "default_model"), "Default model");
});

test("títulos y modelos como en el escritorio", () => {
  assert.equal(taskTitle("es", { title: "x", inbox: true }), "Bandeja anterior");
  assert.equal(taskTitle("es", { title: "x", chat_de_agente: true }), "Chat anterior del agente");
  assert.equal(taskTitle("es", { title: "x", chat_de_agente: true, agent_thread: true }), "x");
  assert.equal(taskTitle("es", { title: "env -i HOME=x", command_title: true }), "Comando en terminal");
  assert.equal(taskTitle("en", { title: "env -i HOME=x", command_title: true }), "Terminal command");
  assert.equal(m4_modelName("claude-sonnet-4-5-20250929"), "Claude Sonnet 4.5");
  assert.equal(m4_modelName("claude-opus-4-1[1m]"), "Claude Opus 4.1");
  assert.equal(m4_modelName("gpt-5.6", { models: [{ id: "gpt-5.6", label: "GPT-5.6" }] }), "GPT-5.6");
  assert.equal(m4_modelName("gpt-5.6"), "gpt-5.6");
  assert.equal(m4_modelName("danil-free/reflection/beam-free", undefined, "es"), "Router IA gratis");
  assert.equal(m4_modelName("danil-free/reflection/beam-free", undefined, "en"), "Free AI Router");
  assert.equal(
    m4_modelName("danil-free/reflection/beam-contributor", {
      models: [{ id: "danil-free/reflection/beam-contributor", label: "Reflection: Beam 1.0 Contributor" }],
    }),
    "Reflection: Beam 1.0 Contributor",
  );
});
}

// Merged from surfaces.test.ts
{
const zen: Surface = { id: "opencode-zen", provider: "opencode-zen", label: "OpenCode", catalogo: "de_pago", usable: true, marca: null, porque: null };
const free: Surface = { id: "opencode-zen:free", provider: "opencode-zen", label: "Modelos Free", catalogo: "gratuitos", usable: false, marca: "sin activar", porque: null };
const claude: Surface = { id: "claude", provider: "claude", label: "Claude Code", catalogo: "todo", usable: true, marca: null, porque: null };
const catalog = [{ id: "zen/big", gratis: false }, { id: "danil-free/reflection/beam-free", gratis: true }];

test("el chip sigue el orden de la ventana: elegido, observado y, en una subtarea, su último turno", () => {
  const turns = [{ role: "agent", model: "old" }, { role: "user", model: null }, { role: "agent", model: "last-turn" }];
  assert.equal(chipModel({ model: "chosen", observed_model: "seen", turns }), "chosen");
  assert.equal(chipModel({ model: null, observed_model: "seen", turns }), "seen");
  // Una tarea normal no toma el del último turno: lo observado manda, y sin él el CLI usa el suyo.
  assert.equal(chipModel({ model: null, observed_model: null, turns }), null);
  assert.equal(chipModel({ model: null, observed_model: "seen", parent: "p1", turns }), "last-turn");
  assert.equal(chipModel({ model: null, subagent: { id: "x" }, turns: [{ role: "user", model: "u" }] }), null);
});

test("el login único de OpenCode solo ofrece Go: el saldo de Zen ya no aparece", () => {
  assert.equal(surfaceHas(zen, { id: "opencode/deepseek-v4.1-flash", gratis: false }), false);
  assert.equal(surfaceHas(zen, { id: "opencode/claude-opus-5", gratis: false }), false);
  assert.equal(surfaceHas(zen, { id: "opencode-go/deepseek-v4.1-flash", gratis: false }), true);
  assert.equal(surfaceHas(claude, { id: "opencode/deepseek-v4.1-flash", gratis: false }), true);
  assert.equal(surfaceOf([zen], "opencode-zen", "opencode/deepseek-v4.1-flash", [{ id: "opencode/deepseek-v4.1-flash", gratis: false }], undefined), "opencode-zen");
});

test("el menú deja fuera lo no utilizable salvo la superficie de la tarea abierta", () => {
  assert.deepEqual(menuSurfaces([zen, free, claude], undefined).map((s) => s.id), ["opencode-zen", "claude"]);
  assert.deepEqual(menuSurfaces([zen, free, claude], "opencode-zen:free").map((s) => s.id), ["opencode-zen", "opencode-zen:free", "claude"]);
});

test("la superficie se deriva del modelo: una tarea de un modelo gratuito abre en los gratuitos", () => {
  const on = { ...free, usable: true };
  assert.equal(surfaceOf([zen, on], "opencode-zen", "danil-free/reflection/beam-free", catalog, undefined), "opencode-zen:free");
  assert.equal(surfaceOf([zen, on], "opencode-zen", "zen/big", catalog, "opencode-zen:free"), "opencode-zen");
  // Sin modelo, la que ya estaba se queda.
  assert.equal(surfaceOf([zen, on], "opencode-zen", "", catalog, "opencode-zen:free"), "opencode-zen:free");
  assert.equal(surfaceOf([zen, on], "codex", "", catalog, undefined), undefined);
});

test("Credits es una partición exacta con disponibilidad independiente", () => {
  const credits: Surface = { ...zen, id: "danil-credits", label: "Danil Credits", catalogo: "todo" };
  const model = { id: "danil-credits/danil/equilibrado", gratis: false };
  const tiers = [
    model,
    { id: "danil-credits/danil/ligero", gratis: false },
    { id: "danil-credits/danil/avanzado", gratis: false },
  ];
  for (const other of [...catalog, { id: "danil-credits/alias" }, { id: "danil-credits/deepseek/deepseek-v4.1-flash", gratis: false }]) {
    assert.equal(surfaceHas(credits, other), false);
  }
  for (const tier of tiers) {
    assert.equal(surfaceHas(credits, tier), true);
    for (const other of [zen, free, claude, undefined]) assert.equal(surfaceHas(other, tier), false);
    assert.equal(surfaceHas({ ...credits, provider: "other" }, tier), false);
    assert.equal(surfaceHas(credits, { ...tier, gratis: true }), false);
  }
  const mixed = [model, ...catalog];
  assert.equal(surfaceOf([credits, { ...zen, usable: false }, free], "opencode-zen", catalog[0].id, mixed, "danil-credits"), zen.id);
  assert.equal(surfaceOf([{ ...credits, usable: false }, zen, free], "opencode-zen", model.id, mixed, zen.id), "danil-credits");
});

test("con el motor nuevo, OpenCode y el Free Router son dos filas de una superficie cada una", () => {
  const opencode: Surface = { id: "opencode", provider: "opencode", label: "OpenCode", catalogo: "todo", usable: true, marca: null, porque: null };
  const router: Surface = { id: "free-router-opencode", provider: "free-router-opencode", label: "Free Router · OpenCode", catalogo: "gratuitos", usable: true, marca: null, porque: null };
  assert.equal(surfaceHas(opencode, { id: "opencode-go/deepseek-v4.1-flash", gratis: false }), true);
  assert.equal(surfaceHas(opencode, { id: "opencode/deepseek-v4.1-flash", gratis: false }), false);
  assert.equal(surfaceHas(router, catalog[1]), true);
  assert.equal(surfaceHas(router, catalog[0]), false);
  // Una tarea guardada con el id viejo abre en la fila que le toca según su modelo.
  assert.equal(surfaceOf([opencode, router], "opencode-zen", "danil-free/reflection/beam-free", catalog, undefined), "free-router-opencode");
  assert.equal(surfaceOf([opencode, router], "opencode-zen", "opencode-go/x", [{ id: "opencode-go/x", gratis: false }], undefined), "opencode");
  // Un modelo local retirado no tiene superficie.
  assert.equal(surfaceOf([opencode, router], "opencode-local", "llamacpp/qwen", [], undefined), undefined);
  const credits: Surface = { ...opencode, id: "danil-credits", label: "Danil Credits" };
  assert.equal(surfaceHas(credits, { id: "danil-credits/danil/equilibrado", gratis: false }), true);
});

test("Danil Credits elige Equilibrado por omisión aunque Ligero aparezca primero", () => {
  const credits: Surface = { id: "danil-credits", provider: "opencode", label: "Danil Credits", catalogo: "todo", usable: true, marca: null, porque: null };
  const tiers = [
    { id: "danil-credits/danil/ligero", gratis: false },
    { id: "danil-credits/danil/equilibrado", gratis: false },
    { id: "danil-credits/danil/avanzado", gratis: false },
  ];
  assert.equal(defaultSurfaceModel(credits, tiers)?.id, "danil-credits/danil/equilibrado");
  assert.equal(defaultSurfaceModel(credits, [tiers[0], tiers[2]])?.id, "danil-credits/danil/ligero");
  const claude: Surface = { id: "claude", provider: "claude", label: "Claude", catalogo: "todo", usable: true, marca: null, porque: null };
  assert.equal(defaultSurfaceModel(claude, [{ id: "sonnet" }, { id: "opus" }])?.id, "sonnet");
  const creditsClaude: Surface = { id: "danil-credits-claude", provider: "claude", label: "Danil Credits", catalogo: "todo", usable: true, marca: null, porque: null };
  assert.equal(surfaceHas(creditsClaude, tiers[0]), true);
  assert.equal(
    surfaceHas(creditsClaude, { id: "danil-credits/danil/rapido", gratis: false }),
    true,
    "surfaceHas must accept new Danil Credits tiers by pattern",
  );
  assert.equal(
    surfaceHas(creditsClaude, { id: "danil-credits/deepseek/deepseek-v4.1-flash", gratis: false }),
    false,
    "surfaceHas still rejects retired pilot ids",
  );
  assert.equal(surfaceHas(creditsClaude, { id: "sonnet", gratis: false }), false);
  assert.equal(surfaceHas(claude, tiers[0]), false);
  assert.equal(defaultSurfaceModel(creditsClaude, tiers)?.id, "danil-credits/danil/equilibrado");
});

test("una tarea de Danil Credits no cae en OpenCode mientras carga o falta el catálogo", () => {
  const opencode: Surface = { id: "opencode", provider: "opencode", label: "OpenCode", catalogo: "todo", usable: true, marca: null, porque: null };
  const credits: Surface = { id: "danil-credits", provider: "opencode", label: "Danil Credits", catalogo: "todo", usable: true, marca: null, porque: null };
  // El motor devuelve opencode antes que danil-credits; con catálogo vacío el modelo de Credits
  // sigue perteneciendo a danil-credits y no debe saltar a opencode.
  assert.equal(surfaceOf([opencode, credits], "opencode", "danil-credits/danil/avanzado", [], undefined), "danil-credits");
  assert.equal(surfaceOf([opencode, credits], "opencode", "danil-credits/danil/avanzado", [], "opencode"), "danil-credits");
  assert.equal(
    surfaceOf([opencode, { ...credits, usable: false }], "opencode", "danil-credits/danil/equilibrado", [{ id: "opencode-go/deepseek-v4.1-flash", gratis: false }], "opencode"),
    "danil-credits",
  );
  // Y un modelo de OpenCode Go con catálogo vacío tampoco queda atrapado en danil-credits.
  assert.equal(surfaceOf([opencode, credits], "opencode", "opencode-go/deepseek-v4.1-flash", [], "danil-credits"), "opencode");
});
}

// Merged from workState.test.ts
{
const git = (extra: Partial<TaskGit> = {}): TaskGit => ({
  kind: "branch", head: "current", branch: "work", has_remote: true,
  shared_with: null, pull: null, pull_known: true, stale: false, ...extra,
});
const pull = (state: "open" | "draft" | "closed" | "merged", head_sha = "current") => ({ number: 7, state, head_sha });

test("work state requires current evidence and confirmed pull presence or absence", () => {
  const cases: [TaskGit | null | undefined, WorkState][] = [
    [undefined, "unknown"], [null, "unknown"], [git({ kind: "none" }), "unknown"],
    [git({ kind: "unknown" }), "unknown"], [git({ stale: true }), "unknown"],
    [git({ head: null }), "unknown"], [git({ kind: "detached" }), "unknown"],
    [git({ pull_known: false }), "unknown"], [git({ pull_known: false, has_remote: undefined }), "unknown"],
    [git({ pull_known: false, has_remote: false }), "draft"], [git(), "draft"],
    ...(["open", "draft", "closed", "merged"] as const).map(state => [git({ pull: pull(state), pull_known: false }), "unknown"] as [TaskGit, WorkState]),
    [git({ pull: pull("open") }), "review"], [git({ pull: pull("draft") }), "draft"],
    [git({ pull: pull("closed") }), "closed"], [git({ pull: pull("merged") }), "ready"],
    [git({ pull: pull("merged", "old") }), "draft"], [git({ pull: pull("merged", "old"), head: null }), "unknown"],
    [git({ kind: "detached", pull: pull("merged") }), "unknown"],
    [git({ kind: "kn", kn: "clean" }), "draft"], [git({ kind: "kn", kn: "draft" }), "draft"],
    [git({ kind: "kn", kn: "saved" }), "ready"], [git({ kind: "kn", kn: null }), "unknown"],
    [git({ merged_locally: true }), "ready"], [git({ merged_locally: true, pull_known: false }), "unknown"],
    [git({ merged_locally: true, pull_known: false, has_remote: false }), "ready"],
    [git({ merged_locally: true, stale: true }), "unknown"],
  ];
  for (const [status, expected] of cases) {
    assert.equal(workStateOf(status), expected, JSON.stringify(status));
    assert.equal(workStateOf(status) === "ready", canFinishTask({}, status, false), "ready uses exactly the neutral finish evidence");
  }
  assert.equal(canFinishTask({ archived: true }, git({ pull: pull("merged") }), false), false);
  assert.equal(canFinishTask({}, git({ pull: pull("merged") }), true), false);
});

test("saved status preference changes meaning with stable group keys, order and pin rules", () => {
  const view = sanitizeSidebarView({ folders: [], agent: null, group: "status" });
  assert.equal(view.group, "status");
  const tasks = [
    { id: "u", esperando: true, git: undefined },
    { id: "c", esperando: false, git: git({ pull: pull("closed") }) },
    { id: "r", esperando: false, git: git({ pull: pull("merged") }) },
    { id: "v", esperando: false, git: git({ pull: pull("open") }) },
    { id: "d", esperando: false, git: git() },
    { id: "p", esperando: false, pinned: true, git: git() },
  ];
  const classify = (task: typeof tasks[number]) => workStateOf(task.git);
  const groups = applySidebarView(tasks, view, { live: ["r"], approving: ["c"], workStateOf: classify });
  assert.deepEqual(groups.map(groupKey), WORK_STATES.map(key => `status:${key}`));
  assert.deepEqual(groups[0].tasks.map(task => task.id), ["p", "d"]);
  for (const lang of ["es", "en"] as const) {
    assert.deepEqual(groups.map(group => groupLabel(lang, group, id => id)), WORK_STATES.map(key => WORK_STATUS_LABELS[lang][key]));
  }
  assert.deepEqual(applySidebarView(tasks, view, { live: [], approving: [], workStateOf: classify }), groups);
  assert.deepEqual(applySidebarView(tasks, DEFAULT_SIDEBAR_VIEW, { live: [], approving: [] }).flatMap(group => group.tasks).map(task => task.id), ["p", "u", "c", "r", "v", "d"]);
});

test("shared trees resolve before classification and saved own work wins", () => {
  const parent = { id: "parent" };
  const child = { id: "child", parent: "parent", subagent: "worker" };
  const rows = { parent: git({ pull: pull("merged") }), child: git({ shared_with: "parent" }) };
  const effective = resolveTaskGit(child, rows, [parent, child], UNKNOWN_TASK_GIT).status;
  assert.equal(workStateOf(effective), "ready");
  assert.equal(workStateOf(resolveTaskGit(child, { ...rows, child: git({ kind: "kn", kn: "saved", shared_with: "parent" }) }, [child, parent], UNKNOWN_TASK_GIT).status), "ready");
  assert.equal(workStateOf(resolveTaskGit(child, { child: git({ shared_with: "parent" }), parent: git({ shared_with: "child" }) }, [parent, child], UNKNOWN_TASK_GIT).status), "unknown");
});
}
}

// Merged from pull.test.ts
{
const git = (pull: Partial<NonNullable<TaskGit["pull"]>> = {}, rest: Partial<TaskGit> = {}): TaskGit => ({
  head: "abc",
  shared_with: null,
  pull: { number: 42, state: "open", head_sha: "abc", ...pull },
  pull_known: true,
  stale: false,
  ...rest,
});

test("sin git, sin PR o sin confirmar no hay chip", () => {
  assert.equal(cardPull(null), null);
  assert.equal(cardPull(git({}, { pull: null })), null);
  assert.equal(cardPull(git({}, { pull_known: false })), null);
});

test("el color sigue al estado del PR", () => {
  assert.deepEqual(cardPull(git()), { number: 42, state: "open", tone: "open", numberTone: "open" });
  assert.equal(cardPull(git({ state: "draft" }))?.tone, "muted");
  assert.equal(cardPull(git({ state: "closed" }))?.tone, "closed");
  assert.equal(cardPull(git({ state: "merged" }))?.tone, "merged");
  const otherHead = cardPull(git({ state: "merged", head_sha: "viejo" }));
  assert.equal(otherHead?.state, "merged_other_head");
  assert.equal(otherHead?.tone, "muted");
});

test("una subtarea hereda el Git de su dueña conservando la carpeta compartida", async () => {
  const { canFinishTask, resolveTaskGit } = await import("../../src/lib/tasks/index.ts");
  const root = { id: "root" };
  const child = { id: "child", parent: "root", subagent: "native" };
  const merged = git({ state: "merged" }, { kind: "branch" });
  const unknown = git({}, { kind: "unknown", pull: null, head: null, stale: true });
  const result = resolveTaskGit(child, { root: merged, child: { ...unknown, shared_with: "root" } }, [root, child], unknown);
  assert.equal(result.owner, "root");
  assert.equal(result.status.shared_with, "root");
  assert.equal(canFinishTask(child, result.status, false), true);
  const cycle = resolveTaskGit(child, { root: { ...unknown, shared_with: "child" }, child: { ...unknown, shared_with: "root" } }, [root, child], unknown);
  assert.equal(cycle.owner, null);
  assert.equal(canFinishTask(child, cycle.status, false), false);
});
}

// Merged from remote.test.ts
{
// El panel del escritorio: la Mac es la ventana (ids sueltos); la VM lleva prefijo.
const panel: RemoteScope = { idOf: (machine, task) => (machine === "mac" ? task : `${machine}~${task}`) };

const coordinador = { id: "coord", created_at: 3 };
const hija = { id: "vm~hija", created_at: 2, machine: "vm", remote_parent: { machine: "mac", workspace: "w", task: "coord", request_id: "r1" } };
const nieta = { id: "vm~nieta", created_at: 1, machine: "vm", launched_by: "vm~hija", launcher_available: true };
// Una hija cuyo coordinador vivía en una VM que ya no está en la cuenta.
const huerfana = { id: "zsxns1za", created_at: 4, remote_parent: { machine: "cmp_jru6tc3t2gypu24dq4xikpac4x", workspace: "w", task: "sxj0jkv9", request_id: "r2" } };

test("la hija remota se identifica por máquina y tarea del coordinador", () => {
  assert.equal(remoteLauncherOf(hija, panel), "coord");
  assert.equal(remoteLauncherOf({ ...hija, remote_parent: { machine: "vm", task: "t" } }, panel), "vm~t");
  assert.equal(remoteLauncherOf({ ...hija, remote_parent: { machine: "", task: "t" } }, panel), null, "sin máquina no se entiende");
  assert.equal(remoteLauncherOf({ ...hija, remote_parent: "coord" }, panel), null);
});

test("un motor viejo (sin `remote_parent`) sale igual: la misma referencia", () => {
  const rows = [coordinador, { id: "vm~x", created_at: 1, machine: "vm" }];
  const out = withRemoteLaunchers(rows, panel);
  assert.deepEqual(out, rows);
  assert.ok(out.every((row, i) => row === rows[i]));
});

test("con su coordinador en la lista cuelga de él: no sale suelta, sí al buscar o fijada", () => {
  const byProject = { a: [coordinador], b: [hija] };
  const conocidas = new Set(Object.values(byProject).flat().map((r) => r.id));
  const porCarpeta = { a: withRemoteLaunchers(byProject.a, panel, conocidas), b: withRemoteLaunchers(byProject.b, panel, conocidas) };
  assert.equal(porCarpeta.b[0].remote_launcher, "coord", "el coordinador de otra carpeta cuenta");
  assert.equal(porCarpeta.b[0].remote_orphan, undefined);
  assert.deepEqual(flattenTasks(porCarpeta).map((t) => t.row.id), ["coord"]);
  assert.deepEqual(flattenTasks(porCarpeta, true).map((t) => t.row.id), ["coord", "vm~hija"]);
  const fijada = { a: [coordinador], b: withRemoteLaunchers([{ ...hija, pinned: true }], panel, conocidas) };
  assert.deepEqual(flattenTasks(fijada).map((t) => t.row.id), ["coord", "vm~hija"]);
});

test("en la vista de subtareas cuelga del coordinador, con sus propias delegadas debajo", () => {
  const rows = withRemoteLaunchers([coordinador, hija, nieta], panel);
  const tree = buildTaskTree(rows);
  assert.deepEqual(tree.map((b) => b.tarea.id), ["coord"]);
  assert.deepEqual(tree[0].hijas.map((b) => b.tarea.id), ["vm~hija"]);
  assert.deepEqual(tree[0].hijas[0].hijas.map((b) => b.tarea.id), ["vm~nieta"]);
  assert.deepEqual(taskDescendants(rows, [coordinador]).map((r) => r.id), ["vm~hija", "vm~nieta"]);
  assert.deepEqual(delegatedOf(rows, "coord").map((r) => r.id), ["vm~hija"]);
});

test("una hija remota huérfana sale en la lista principal y lleva la marca", () => {
  const rows = withRemoteLaunchers([coordinador, huerfana], panel);
  const fila = rows.find((r) => r.id === huerfana.id)!;
  assert.equal(fila.remote_orphan, true);
  assert.equal(fila.remote_launcher, undefined, "no cuelga de nadie");
  assert.deepEqual(flattenTasks({ p: rows }).map((t) => t.row.id), ["zsxns1za", "coord"]);
  assert.deepEqual(buildTaskTree(rows).map((b) => [b.tarea.id, b.hijas.length]), [["coord", 0], ["zsxns1za", 0]]);
  assert.deepEqual(delegatedOf(rows, "cmp_jru6tc3t2gypu24dq4xikpac4x~sxj0jkv9"), []);
  // Sin coordinador a la vista tampoco se esconde, aunque su máquina sea de la cuenta.
  assert.deepEqual(flattenTasks({ b: withRemoteLaunchers([hija], panel) }).map((t) => t.row.id), ["vm~hija"]);
});

test("cuando el coordinador aparece, la huérfana vuelve a colgar de él", () => {
  const [antes] = withRemoteLaunchers([hija], panel);
  assert.equal(antes.remote_orphan, true);
  const despues = withRemoteLaunchers([coordinador, antes], panel);
  assert.equal(despues[1].remote_launcher, "coord");
  assert.equal("remote_orphan" in despues[1], false);
  assert.deepEqual(flattenTasks({ p: despues }).map((t) => t.row.id), ["coord"]);
});

test("la web (sin ventana) y el teléfono (`host/id`) resuelven igual con su propio id", () => {
  const web: RemoteScope = { idOf: (m, t) => `${m}~${t}` };
  const rows = withRemoteLaunchers([{ ...coordinador, id: "mac~coord", machine: "mac" }, hija], web);
  assert.deepEqual(flattenTasks({ p: rows }).map((t) => t.row.id), ["mac~coord"]);
  const phone: RemoteScope = { idOf: (m, t) => `${m}/${t}` };
  assert.equal(remoteLauncherOf(hija, phone), "mac/coord");
});
}

// Merged from card.test.ts
{
const row = { id: "t1", title: "Tarea", esperando: false, folder: "p1", agent: "Ada", last_message: "¿Borro la rama?" };

test("la marca es la de Danil cuando el turno lo sirvió Danil: Free Router o créditos", () => {
  const mark = (provider: string, model: string | null) =>
    taskCard({ ...row, provider, model }, { live: [], approving: [] }).mark;
  assert.equal(mark("claude", "claude-opus-5-5"), "claude");
  assert.equal(mark("opencode", "opencode-go/kimi"), "opencode");
  assert.equal(mark("free-router-opencode", "danil-free/reflection/beam-free"), "danil");
  assert.equal(mark("opencode", "danil-free/reflection/beam-free"), "danil");
  assert.equal(mark("opencode", "danil-credits/danil/equilibrado"), "danil");
  assert.equal(taskCard(row, { live: [], approving: [] }).mark, null);
});

test("aprobar gana a todo y una entregada sin estado lleva su marca", () => {
  assert.equal(taskCard({ ...row, esperando: true }, { live: ["t1"], approving: ["t1"] }).state, "approving");
  const delivered = taskCard({ ...row, outcome: "delivered" as const }, { live: [], approving: [] });
  assert.equal(delivered.state, null);
  assert.equal(delivered.delivered, true);
  assert.equal(taskCard({ ...row, chat_de_agente: true }, { live: [], approving: [] }).pinned, true);
});

test("group headers hide exactly the metadata they name, including folder loose rows", async () => {
  const { groupCardOptions } = await import("../../src/lib/tasks/index.ts");
  const cases = [
    [{ kind: "section", key: "active" }, false, false],
    [{ kind: "agent", key: "Ada" }, false, false],
    [{ kind: "status", key: "draft" }, false, false],
    [{ kind: "machine", key: "vm" }, false, true],
    [{ kind: "folder", key: "p1" }, true, false],
    [{ kind: "folder", key: "p1", machine: "vm" }, true, true],
    [{ kind: "folder", key: "" }, false, false],
  ] as const;
  for (const [group, hideFolder, hideMachine] of cases) {
    const options = groupCardOptions(group);
    assert.deepEqual(options, { hideFolder, hideMachine });
    const card = taskCard({ ...row, provider: "claude", machine: "vm" }, { live: [row.id], approving: [], ...options });
    assert.equal(card.folder, hideFolder ? null : "p1");
    assert.equal(card.machine?.id ?? null, hideMachine ? null : "vm");
    assert.equal(card.provider, "claude");
    assert.equal(card.state, "working");
  }
});
}
}

// Merged from git.test.ts
{
const merged: TaskGitStatus = {
  ...UNKNOWN_TASK_GIT, kind: "branch", branch: "fix/example", head: "commit", pull_known: true,
  pull: { number: 362, state: "merged", head_sha: "commit" },
};

test("una observación más antigua no pisa el pull más nuevo", () => {
  const newer: TaskGitStatus = { ...merged, checked_at: 20 };
  const older: TaskGitStatus = { ...merged, checked_at: 10, pull: { number: 362, state: "open", head_sha: "commit" } };
  assert.equal(retainGitObservation({ t: newer }, { t: older }).t.pull?.state, "merged");
});

}
