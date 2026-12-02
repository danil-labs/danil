/**
 * Configuración › Proveedores de IA completa (T3): bloque Danil arriba, un
 * solo «Agregar cuenta» con su selector, y solo los grupos con
 * cuentas, algo vivo o un fallo de lectura. Monta `dist/` con el motor simulado
 * por proveedor de `ai-providers-fixture.mjs`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { boot, sleep } from "../helpers/jsdom-app.mjs";
import { alCerrar, cerrarTodo, cuenta, diferido, motor, waitFor } from "../helpers/ai-providers-fixture.mjs";

test.afterEach(cerrarTodo);

const sup = (id, label = id) => ({ id, provider: id, label, catalogo: "todo", usable: true, marca: null, porque: null });
const LABEL = { claude: "Claude Code", codex: "Codex (ChatGPT)", antigravity: "Gemini / Antigravity", grok: "Grok" };

/** Arranca la app con el motor y abre Proveedores de IA. `surfaces` puede ser una función. */
async function abrir(nombre, m, surfaces, extra = {}) {
  m.activo = true;
  // El Router IA gratis es un agente más de `list_providers`, el que no pide nada.
  m.provs["free-router-opencode"] ??= { cuentas: [], label: "Free Router · OpenCode" };
  const proveedores = m.responses.list_providers;
  const list_providers = (args) => proveedores(args).map((p) => ({ ...p, inferencia: p.id.startsWith("free-router") ? "sin_pedir_nada" : "con_cuenta" }));
  const app = await boot("listo", nombre, { ...m.responses, list_providers, list_surfaces: surfaces, ...extra });
  await sleep(600);
  app.w.dispatchEvent(new app.w.CustomEvent("harness:open-settings", { detail: "proveedores-ia" }));
  const cerrar = alCerrar(() => app.w.close());
  const panel = await waitFor(() => app.w.document.querySelector("#cfg-panel"), "el panel");
  const doc = app.w.document;
  const s = {
    app, doc, panel, m,
    texto: () => panel.textContent,
    hueco: (id) => panel.querySelector(`[data-provider-slot="${id}"]`),
    seVe: (id) => { const h = s.hueco(id); return !!h && !h.classList.contains("hidden"); },
    vistos: () => [...panel.querySelectorAll("[data-provider-slot]")].filter((h) => !h.classList.contains("hidden")).map((h) => h.dataset.providerSlot),
    disparador: () => panel.querySelector("[data-add-account]"),
    opciones: () => [...doc.querySelectorAll("[data-add-option]")],
    opcion: (id) => doc.querySelector(`[data-add-option="${id}"]`),
    boton: (el, texto) => [...(el?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === texto || b.getAttribute("aria-label") === texto),
    // El de Configuración es el primero; el login va en otro.
    login: () => [...doc.querySelectorAll('[role="dialog"]')].find((d) => !d.querySelector("#cfg-panel")),
    fin: () => { assert.deepEqual(app.failures, []); cerrar(); },
  };
  return s;
}

async function abrirSelector(s) {
  s.disparador().dispatchEvent(new s.app.w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  return waitFor(() => s.opciones().length > 0 && s.opciones(), "el selector");
}
async function elegir(s, id) {
  await abrirSelector(s);
  s.opcion(id).dispatchEvent(new s.app.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
}

test("P50: with no accounts the Danil block comes first, the screen says so once and offers a single Add account", async () => {
  const m = motor();
  for (const id of ["claude", "codex", "grok"]) m.provs[id] = { cuentas: [] };
  const s = await abrir("p50", m, [sup("claude"), sup("codex"), sup("grok")]);
  await waitFor(() => s.panel.querySelector("[data-no-accounts]"), "sin cuentas");
  const t = s.texto();
  assert.ok(t.indexOf("Danil Credits") < t.indexOf("Router IA gratis"), "Credits, luego el Router");
  assert.ok(t.indexOf("Router IA gratis") < t.indexOf("Todavía no hay cuentas"), "el bloque Danil va arriba");
  assert.equal(s.panel.querySelectorAll("[data-add-account]").length, 1);
  assert.equal([...s.panel.querySelectorAll("button")].filter((b) => b.textContent.includes("Agregar cuenta")).length, 1, "un solo Agregar cuenta");
  assert.deepEqual(s.vistos(), []);
  assert.doesNotMatch(t, /Conectar Claude|Conectar codex|Conectar grok/i);
  s.fin();
});

test("P51: while a provider has not answered there is no 'no accounts' text", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [] };
  m.provs.codex = { cuentas: [] };
  const lenta = diferido();
  m.on.list_accounts = (args) => (args.provider === "claude" ? lenta.promise : { provider: args.provider, env_var: "", shared_credential: null, secret_note: null, active: null, accounts: [] });
  const s = await abrir("p51", m, [sup("claude"), sup("codex")]);
  await waitFor(() => m.de("list_accounts", "codex").length > 0, "codex contesta");
  await sleep(200);
  assert.equal(s.panel.querySelector("[data-no-accounts]"), null, "claude todavía no contestó");
  lenta.resolve({ provider: "claude", env_var: "", shared_credential: null, secret_note: null, active: null, accounts: [] });
  await waitFor(() => s.panel.querySelector("[data-no-accounts]"), "sin cuentas al contestar claude");
  s.fin();
});

test("P52: only providers with accounts show, in list_surfaces order, collapsed by default with active account and count, and expand on click", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [1, 2, 3, 4].map((n) => cuenta(`c${n}`)), active: "c1" };
  m.provs.codex = { cuentas: [] };
  m.provs.grok = { cuentas: [cuenta("g1")], active: "g1" };
  const s = await abrir("p52", m, [sup("grok", "Grok"), sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s.vistos().length === 2, "dos grupos");
  assert.deepEqual(s.vistos(), ["grok", "claude"]);
  for (const [id, nombre, activa, conteo] of [["grok", "Grok", "g1@ejemplo.test", "1 cuenta"], ["claude", "Claude Code", "c1@ejemplo.test", "4 cuentas"]]) {
    const cabecera = s.hueco(id).querySelector("button[aria-expanded]");
    const cuerpo = s.hueco(id).querySelector(`[data-provider-group="${id}"]`);
    assert.equal(cabecera.getAttribute("aria-expanded"), "false", `${id} plegado al entrar`);
    assert.ok(cuerpo.classList.contains("hidden"), `${id} cuerpo oculto al entrar`);
    assert.doesNotMatch(cabecera.className, /focus-visible:outline-solid|focus-visible:outline-primary/, `${id} sin anillo de foco`);
    assert.ok(cabecera.textContent.includes(nombre) && cabecera.textContent.includes(activa) && cabecera.textContent.includes("activa") && cabecera.textContent.includes(conteo), cabecera.textContent);
    cabecera.click();
    assert.equal(cabecera.getAttribute("aria-expanded"), "true", `${id} se despliega al hacer clic`);
    assert.ok(!cuerpo.classList.contains("hidden"), `${id} cuerpo visible al desplegar`);
  }
  assert.equal(esqueletosVisibles(s.panel).length, 0, "sin skeletons visibles tras cargar y desplegar");
  assert.equal(s.panel.querySelector("[data-no-accounts]"), null);
  s.fin();
});

test("P53: while list_surfaces has not answered the Danil block is up and Add account is disabled with its reason in text", async () => {
  const m = motor();
  const s = await abrir("p53", m, () => new Promise(() => {}));
  assert.ok(s.panel.querySelector('[data-ai-providers="loading"]'));
  assert.ok(s.texto().indexOf("Danil Credits") < s.texto().indexOf("Cargando…"));
  assert.equal(s.disparador().disabled, true);
  assert.ok(s.texto().includes("Podrás agregar una cuenta cuando la máquina diga qué proveedores tiene."));
  s.fin();
});

test("P54: a failed list_surfaces keeps Add account disabled until the retry brings the list", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  let falla = true;
  const s = await abrir("p54", m, () => (falla ? Promise.reject({ what: "Encendiendo…", detail: "machine_starting" }) : [sup("claude", "Claude Code")]));
  await waitFor(() => s.panel.querySelector('[data-ai-providers="failed"]'), "el fallo");
  assert.equal(s.disparador().disabled, true);
  falla = false;
  s.boton(s.panel.querySelector('[data-ai-providers="failed"]'), "Reintentar").click();
  await waitFor(() => s.seVe("claude"), "el grupo tras reintentar");
  assert.equal(s.disparador().disabled, false);
  assert.equal(s.panel.querySelector("[data-ai-providers]"), null);
  s.fin();
});

test("P55: a refresh of list_surfaces that fails keeps the groups painted", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  let falla = false;
  const s = await abrir("p55", m, () => (falla ? Promise.reject({ what: "caída", detail: "io" }) : [sup("claude", "Claude Code")]));
  await waitFor(() => s.seVe("claude"), "el grupo");
  const nodo = s.hueco("claude");
  falla = true;
  s.app.emit("account", { account: "c1", kind: "done", text: "" });
  await sleep(300);
  assert.equal(s.hueco("claude"), nodo);
  assert.ok(s.seVe("claude"));
  assert.equal(s.panel.querySelector('[data-ai-providers="failed"]'), null);
  s.fin();
});

test("P56: with no surfaces the picker offers exactly the agents Danil can install", async () => {
  const m = motor();
  for (const id of Object.keys(LABEL)) m.provs[id] = { cuentas: [] };
  const s = await abrir("p56", m, []);
  assert.ok(s.panel.querySelector('[data-ai-providers="supported"]'));
  const opciones = await abrirSelector(s);
  assert.deepEqual(opciones.map((o) => o.textContent.trim()), Object.values(LABEL));
  assert.doesNotMatch(s.doc.querySelector("[data-add-account-menu]").textContent, /Router IA gratis/);
  s.fin();
});

test("P57: choosing a hidden provider opens its group, adds once and the new account shows with its count", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  m.provs.codex = { cuentas: [] };
  const s = await abrir("p57", m, [sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s.seVe("claude") && s.panel.querySelector("[data-provider-slot='codex']"), "claude a la vista");
  assert.equal(s.seVe("codex"), false);
  await elegir(s, "codex");
  await waitFor(() => s.seVe("codex"), "codex aparece");
  await waitFor(() => s.opciones().length === 0, "el selector se cierra");
  assert.equal(s.hueco("codex").querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "true");
  assert.ok(!s.hueco("codex").querySelector('[data-provider-group="codex"]').classList.contains("hidden"), "codex queda desplegado al elegirlo");
  await waitFor(() => m.de("login_account", "codex").length === 1, "login");
  assert.equal(m.de("add_account", "codex").length, 1);
  assert.deepEqual(m.de("add_account", "codex")[0].args, { provider: "codex", label: "" });
  const id = m.de("login_account", "codex")[0].args.id;
  m.publicar("codex", id);
  s.app.emit("account", { account: id, kind: "done", text: "" });
  await waitFor(() => s.hueco("codex").querySelector("[data-account-count]")?.textContent.includes("1 cuenta"), "1 cuenta");
  assert.ok(s.hueco("codex").querySelector("[data-account-grid] > li"), "la tarjeta nueva");
  assert.equal(esqueletosVisibles(s.panel).length, 0);
  s.fin();
});

test("P58: a second account of a provider that shares its credential is disabled with its reason as visible text", async () => {
  const m = motor();
  m.provs.antigravity = { cuentas: [cuenta("a1")], active: "a1", shared_credential: "Antigravity guarda una sola sesión en esta computadora." };
  m.provs.claude = { cuentas: [] };
  const s = await abrir("p58", m, [sup("antigravity", "Gemini / Antigravity"), sup("claude", "Claude Code")]);
  await waitFor(() => s.seVe("antigravity"), "el grupo");
  await abrirSelector(s);
  const o = s.opcion("antigravity");
  assert.equal(o.getAttribute("aria-disabled"), "true");
  assert.ok(o.textContent.includes("Antigravity guarda una sola sesión en esta computadora."), o.textContent);
  assert.ok(o.textContent.includes("Para conectar otra cuenta, quita primero la que está."));
  assert.notEqual(s.opcion("claude").getAttribute("aria-disabled"), "true");
  s.fin();
});

test("P59: with a login under way its provider is busy in the picker and another stays available", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [] };
  m.provs.codex = { cuentas: [] };
  const s = await abrir("p59", m, [sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s.panel.querySelector("[data-no-accounts]"), "sin cuentas");
  await elegir(s, "claude");
  await waitFor(() => s.login(), "modal del login");
  await abrirSelector(s);
  assert.equal(s.opcion("claude").getAttribute("aria-disabled"), "true");
  assert.ok(s.opcion("claude").textContent.includes("Hay otra conexión a medias"));
  assert.notEqual(s.opcion("codex").getAttribute("aria-disabled"), "true");
  s.fin();
});

test("P60/P61: reordering or dropping providers in list_surfaces keeps the live login, the expanded/folded state and each node", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  m.provs.codex = { cuentas: [], label: "Codex" };
  m.provs.grok = { cuentas: [cuenta("g1")], active: "g1" };
  let orden = ["claude", "codex", "grok"];
  const s = await abrir("p60", m, () => orden.map((id) => sup(id, LABEL[id])));
  await waitFor(() => s.seVe("claude") && s.seVe("grok"), "grupos");
  const grok = s.hueco("grok");
  assert.equal(grok.querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "false", "grok inicia plegado");
  grok.querySelector("button[aria-expanded]").click();
  assert.equal(grok.querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "true", "grok desplegado al hacer clic");
  await elegir(s, "codex");
  await waitFor(() => s.login(), "modal de codex");
  const codex = s.hueco("codex");
  for (const nuevo of [["grok", "codex"], ["codex", "claude", "grok"]]) {
    orden = nuevo;
    s.app.emit("account", { account: "otra", kind: "url", text: "" });
    await waitFor(() => [...s.panel.querySelectorAll("[data-provider-slot]")].map((h) => h.dataset.providerSlot).join() === nuevo.join(), `orden ${nuevo}`);
    assert.ok(s.login()?.textContent.includes("Codex"), "el modal sigue siendo de codex");
    assert.equal(s.hueco("codex"), codex, "mismo nodo de codex");
    assert.equal(s.hueco("grok"), grok, "mismo nodo de grok");
    assert.equal(grok.querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "true", "grok conserva su despliegue");
  }
  assert.equal(m.de("cancel_login").length, 0);
  s.fin();
});

test("P62: in a governed workspace this screen has no governance notice and Add account still works; Skills keeps its notice", async () => {
  const m = motor();
  m.provs.codex = { cuentas: [] };
  const governed = { workspace_id: "w", workspace_name: "Equipo", server: "x", mode: "managed", locked: ["models", "skills"], policy_revision: "1", expires_at: 9999999999, last_ok: 1 };
  const s = await abrir("p62", m, [sup("codex", "Codex")], {
    radiant_governance_status: { governed, stale: false, notice: null, summary: null },
    list_skill_sources: { fuentes: [], rotas: [] },
    list_source_skills: [],
  });
  s.app.w.dispatchEvent(new s.app.w.CustomEvent("harness:open-settings", { detail: "skills" }));
  await waitFor(() => s.app.w.document.querySelector("#cfg-panel")?.textContent.includes("Lo administra Danil Teams · workspace Equipo"), "el workspace está gobernado: Skills lo dice");
  s.app.w.dispatchEvent(new s.app.w.CustomEvent("harness:open-settings", { detail: "proveedores-ia" }));
  const panel = await waitFor(() => s.app.w.document.querySelector("[data-add-account]")?.closest("#cfg-panel"), "Proveedores de IA");
  assert.doesNotMatch(panel.textContent, /Lo administra Danil Teams/);
  assert.equal(panel.querySelector("[data-add-account]").disabled, false);
  assert.equal(panel.closest("fieldset[disabled]"), null);
  await elegir(s, "codex");
  await waitFor(() => m.de("add_account", "codex").length === 1, "el alta sale como hoy");
  s.fin();
});

test("P65: the free router row in the Danil block offers to turn it on with today's consent", async () => {
  const m = motor();
  const policy = { workspace_id: "w", version: 3, providers: ["kilo", "vercel", "reflection"], lines: [{ t: "Datos" }], acceptance_ref: "ref", enabled: true, terms: [], accepted: false };
  const gratis = { provider: "free-router-opencode", models: [{ id: "danil-free/reflection/beam-free", label: "Beam", gratis: true, note: null, efforts: [], default_effort: null }], fallback: false };
  const s = await abrir("p65", m, [sup("free-router-opencode", "Free Router · OpenCode")], { machine_list: [{ id: "m1", active: true }], list_models: gratis, workspaces_startup: { workspaces: [{ id: "w", name: "Danil", context_root: null }], active: "w", free_model_policy: policy } });
  const danil = await waitFor(() => s.panel.querySelector('section[aria-label="Danil"]'), "bloque Danil");
  const activar = await waitFor(() => { const b = s.boton(danil, "Activar modelos gratuitos"); return b && !b.disabled && b; }, "la fila del Router con Activar");
  assert.ok(danil.textContent.includes("Router IA gratis"));
  assert.ok(danil.querySelector('[aria-label="Danil Credits"]'), "y la de Credits");
  activar.click();
  const consentimiento = await waitFor(() => s.login(), "el diálogo de consentimiento de hoy");
  assert.ok(s.boton(consentimiento, "Activar") && s.boton(consentimiento, "Cancelar"), consentimiento.textContent);
  assert.equal(s.panel.querySelector('[data-provider-slot="free-router-opencode"]'), null, "el Router no es un grupo");
  s.fin();
});

test("the free router row is named 'Router IA gratis' even when the engine does not declare it, and its list failure sits under that name", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  const base = m.responses.list_providers;
  const sinRouter = (args) => base(args).filter((p) => !p.id.startsWith("free-router"));
  m.on.list_accounts = (args) => (args.provider.startsWith("free-router") ? Promise.reject({ what: "caída", detail: "command" }) : { provider: args.provider, env_var: "", shared_credential: null, secret_note: null, active: "c1", accounts: [cuenta("c1")] });
  const s = await abrir("router-name", m, [sup("claude", "Claude Code")], { list_providers: sinRouter });
  const danil = await waitFor(() => s.panel.querySelector('section[aria-label="Danil"]'), "bloque Danil");
  const fila = await waitFor(() => [...danil.querySelectorAll("div")].find((d) => d.textContent.trim() === "Router IA gratis" && d.closest(".border-b")), "la fila del Router con nombre");
  assert.ok(fila.closest(".border-b").textContent.includes("Comprobar proveedor"), "el nombre va en la fila de su acción");
  const texto = await waitFor(() => danil.textContent.includes("No se pudieron leer las cuentas.") && danil.textContent, "el fallo del Router");
  assert.ok(texto.indexOf("Router IA gratis") < texto.indexOf("No se pudieron leer las cuentas."), "el fallo va bajo el nombre");
  s.fin();
});

test("P2-b: two surfaces of the same provider share one group and the screen still has a single Add account", async () => {
  const m = motor();
  m.provs.opencode = { cuentas: [cuenta("o1")], active: "o1" };
  const s = await abrir("two-surfaces", m, [sup("opencode", "OpenCode"), { ...sup("opencode", "OpenCode"), id: "opencode-zen", label: "OpenCode Zen" }]);
  await waitFor(() => s.seVe("opencode") && s.hueco("opencode").textContent.includes("o1@ejemplo.test"), "el grupo con su cuenta");
  await sleep(300);
  const agregar = [...s.panel.querySelectorAll("button")].filter((b) => /Agregar cuenta/.test(b.textContent));
  assert.equal(agregar.length, 1, agregar.map((b) => b.outerHTML.slice(0, 80)).join("\n"));
  assert.ok(agregar[0].matches("[data-add-account]"));
  assert.doesNotMatch(s.hueco("opencode").textContent, /Conectar /);
  assert.equal(s.panel.querySelectorAll("[data-provider-slot]").length, 1, "un grupo por proveedor");
  s.fin();
});

test("P66: an account added outside this screen while Configuration is open shows its group when Configuration opens again", async () => {
  // No hay alta desde el popover del chat en `src` (solo Accounts, onboarding y WslMachine llaman `add_account`):
  // se prueba lo observable, una cuenta que el motor publica fuera de esta pantalla.
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  m.provs.codex = { cuentas: [] };
  const s = await abrir("p66", m, [sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s.seVe("claude"), "claude");
  assert.equal(s.seVe("codex"), false);
  m.provs.codex.cuentas.push(cuenta("x1"));
  m.provs.codex.active = "x1";
  s.app.emit("account", { account: "x1", kind: "done", text: "" });
  [...s.doc.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Cerrar configuración (Esc)").click();
  await waitFor(() => !s.doc.querySelector("#cfg-panel"), "Configuración cerrada");
  s.app.w.dispatchEvent(new s.app.w.CustomEvent("harness:open-settings", { detail: "proveedores-ia" }));
  const slot = await waitFor(() => { const h = s.doc.querySelector('#cfg-panel [data-provider-slot="codex"]'); return h && !h.classList.contains("hidden") && h; }, "el grupo codex al reabrir");
  await waitFor(() => slot.querySelector("[data-account-count]")?.textContent.includes("1 cuenta"), "1 cuenta");
  s.fin();
});

test("P38/P39: removing the last account hides the group, even with tasks waiting, and focus returns to Add account", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1", espera: [{ id: "t1" }] };
  m.provs.codex = { cuentas: [cuenta("x1")], active: "x1" };
  const s = await abrir("p39", m, [sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s.seVe("claude"), "claude");
  const hueco = s.hueco("claude");
  const mas = await waitFor(() => [...hueco.querySelectorAll("button")].find((b) => b.getAttribute("aria-label")?.startsWith("Más acciones")), "Más acciones");
  mas.focus(); // Como con el ratón: el menú devuelve el foco a su disparador.
  mas.dispatchEvent(new s.app.w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  const item = await waitFor(() => [...s.doc.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === "Quitar esta cuenta"), "Quitar");
  item.dispatchEvent(new s.app.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  // jsdom no anima: sin `animationend` el menú cerrado sigue montado y su foco de salida llega tarde.
  s.doc.querySelector('[role="menu"]')?.dispatchEvent(new s.app.w.Event("animationend", { bubbles: true }));
  await waitFor(() => !s.doc.querySelector('[role="menu"]'), "el menú se desmonta");
  const si = await waitFor(() => s.boton(hueco, "Sí, quitar"), "Sí, quitar");
  si.focus();
  si.click();
  await waitFor(() => !s.seVe("claude"), "el grupo se va");
  assert.equal(m.de("remove_account", "claude").length, 1);
  assert.ok(s.seVe("codex"));
  await waitFor(() => s.doc.activeElement === s.disparador(), "el foco en Agregar cuenta");
  assert.doesNotMatch(s.panel.textContent.replace(hueco.textContent, ""), /en espera|Reponer|sin cupo/);
  s.fin();
});

test("S6: a provider whose account list failed shows the failure with a retry that reads it again", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  let falla = true;
  m.on.list_accounts = (args) => (falla ? Promise.reject({ what: "caída", detail: "command" }) : { provider: args.provider, env_var: "", shared_credential: null, secret_note: null, active: "c1", accounts: [cuenta("c1")] });
  const s = await abrir("s6", m, [sup("claude", "Claude Code")]);
  await waitFor(() => s.seVe("claude") && s.texto().includes("No se pudieron leer las cuentas."), "el fallo a la vista");
  falla = false;
  s.boton(s.hueco("claude"), "Reintentar").click();
  await waitFor(() => s.hueco("claude").querySelector("[data-account-grid] > li"), "la cuenta tras reintentar");
  assert.ok(!s.hueco("claude").textContent.includes("No se pudieron leer las cuentas."));
  s.fin();
});

test("P67: closing Configuration with a login open does not call cancel_login, as today", async () => {
  const m = motor();
  m.provs.codex = { cuentas: [] };
  const s = await abrir("p67", m, [sup("codex", "Codex")]);
  await waitFor(() => s.panel.querySelector("[data-no-accounts]"), "sin cuentas");
  await elegir(s, "codex");
  await waitFor(() => s.login(), "modal");
  const cerrar = [...s.doc.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Cerrar configuración (Esc)");
  cerrar.click();
  await waitFor(() => !s.doc.querySelector("#cfg-panel"), "Configuración cerrada");
  // Medido: `Accounts` no cancela al desmontarse; el motor cierra el login a medias (§ 9 de ingeniería).
  await sleep(300);
  assert.equal(m.de("cancel_login").length, 0);
  s.fin();
});

const esqueletosVisibles = (panel) => [...panel.querySelectorAll('[aria-busy="true"]')].filter((n) => !n.closest(".hidden"));

test("SKELETON: accounts loaded with hanging tasks_awaiting_quota and pending/failing sibling providers leave zero visible skeletons", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  m.provs.codex = { cuentas: [] };
  m.provs.grok = { cuentas: [] };
  const codexPendiente = diferido();
  const esperaColgada = diferido();
  m.on.list_accounts = (args) => {
    if (args.provider === "codex") return codexPendiente.promise;
    if (args.provider === "grok") return Promise.reject({ what: "caída", detail: "disco ilegible" });
    return { provider: args.provider, env_var: "", shared_credential: null, secret_note: null, active: "c1", accounts: [cuenta("c1")] };
  };
  m.on.tasks_awaiting_quota = () => esperaColgada.promise;
  const s = await abrir("skeleton-partial-load", m, [sup("claude", "Claude Code"), sup("codex", "Codex"), sup("grok", "Grok")]);
  await waitFor(() => s.seVe("claude") && s.seVe("grok"), "claude cargado y grok con error");
  await sleep(100);
  assert.equal(esqueletosVisibles(s.panel).length, 0, "ningún Skeleton visible plegado aunque codex siga pendiente y tasks_awaiting_quota cuelgue");
  s.hueco("claude").querySelector("button[aria-expanded]").click();
  s.hueco("grok").querySelector("button[aria-expanded]").click();
  assert.equal(esqueletosVisibles(s.panel).length, 0, "ningún Skeleton visible tras desplegar claude y grok");
  assert.equal(s.hueco("claude").querySelectorAll("[data-account-grid] > li").length, 1);
  assert.ok(s.hueco("grok").textContent.includes("No se pudieron leer las cuentas."));
  codexPendiente.resolve({ provider: "codex", env_var: "", shared_credential: null, secret_note: null, active: null, accounts: [] });
  await sleep(100);
  assert.equal(esqueletosVisibles(s.panel).length, 0);
  s.fin();
});

test("SKELETON: zero accounts and supported (no surfaces) views leave zero visible skeletons", async () => {
  const m0 = motor();
  for (const id of ["claude", "codex"]) m0.provs[id] = { cuentas: [] };
  const s0 = await abrir("skeleton-zero", m0, [sup("claude", "Claude Code"), sup("codex", "Codex")]);
  await waitFor(() => s0.panel.querySelector("[data-no-accounts]"), "sin cuentas");
  assert.equal(esqueletosVisibles(s0.panel).length, 0, "sin Skeleton con 0 cuentas");
  s0.fin();

  const ms = motor();
  for (const id of Object.keys(LABEL)) ms.provs[id] = { cuentas: [] };
  ms.on.list_accounts = () => new Promise(() => {});
  const ss = await abrir("skeleton-supported", ms, []);
  await waitFor(() => ss.panel.querySelector('[data-ai-providers="supported"]'), "vista supported");
  await sleep(100);
  assert.equal(esqueletosVisibles(ss.panel).length, 0, "sin Skeleton debajo de «Esta máquina todavía no tiene asistentes de IA instalados.»");
  assert.equal(ss.panel.querySelector("[data-no-accounts]"), null);
  ss.fin();
});

test("SKELETON: multi-surface providers (opencode + danil-credits / opencode-zen) mount a single Accounts without duplicate cards or inner skeletons", async () => {
  const m = motor();
  m.provs.opencode = { cuentas: [cuenta("o1")], active: "o1" };
  m.on.tasks_awaiting_quota = () => new Promise(() => {});
  const s = await abrir("skeleton-multisurface", m, [
    { ...sup("opencode", "OpenCode"), catalogo: "de_pago" },
    { ...sup("opencode", "Danil Credits"), id: "danil-credits", label: "Danil Credits" },
    { ...sup("opencode", "OpenCode Zen"), id: "opencode-zen", label: "OpenCode Zen" },
  ]);
  await waitFor(() => s.seVe("opencode") && s.hueco("opencode").querySelectorAll("[data-account-grid] > li").length === 1, "una sola tarjeta de opencode");
  await sleep(200);
  s.hueco("opencode").querySelector("button[aria-expanded]").click();
  assert.equal(s.hueco("opencode").querySelectorAll("[data-account-grid]").length, 1, "un solo Accounts dentro del grupo");
  assert.equal(s.hueco("opencode").querySelectorAll("[data-account-grid] > li").length, 1, "sin tarjetas duplicadas");
  assert.doesNotMatch(s.hueco("opencode").textContent, /Danil Credits|OpenCode Zen/);
  assert.equal(esqueletosVisibles(s.panel).length, 0, "sin Skeleton interno ni externo");
  s.fin();
});

test("SKELETON: switching workspace resets stale surfaces, ignores out-of-order responses, and leaves zero visible skeletons once loaded", async () => {
  const m = motor();
  m.provs.claude = { cuentas: [cuenta("c1")], active: "c1" };
  m.provs.codex = { cuentas: [cuenta("x1")], active: "x1" };
  let activeWs = "w1";
  const w1 = { id: "w1", name: "Workspace 1", context_root: null };
  const w2 = { id: "w2", name: "Workspace 2", context_root: null };
  let ws2Surfaces = diferido();
  let call = 0;
  const surfaces = () => {
    call++;
    if (activeWs === "w1") return [sup("claude", "Claude Code")];
    return ws2Surfaces.promise;
  };
  const s = await abrir("skeleton-workspace-switch", m, surfaces, {
    list_workspaces: () => ({ workspaces: [w1, w2], active: activeWs }),
    workspaces_startup: () => ({ workspaces: [w1, w2], active: activeWs }),
  });
  await waitFor(() => s.seVe("claude"), "claude en w1");
  assert.equal(s.hueco("claude").querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "false");
  assert.equal(esqueletosVisibles(s.panel).length, 0);

  activeWs = "w2";
  s.app.w.dispatchEvent(new s.app.w.CustomEvent("harness:workspace"));
  await waitFor(() => s.panel.querySelector('[data-ai-providers="loading"]'), "cargando superficies del nuevo workspace");
  assert.equal(s.hueco("claude"), null, "no se quedan los grupos del workspace anterior");
  ws2Surfaces.resolve([sup("codex", "Codex")]);
  await waitFor(() => s.seVe("codex"), "codex en w2");
  await sleep(100);
  assert.equal(s.hueco("codex").querySelector("button[aria-expanded]").getAttribute("aria-expanded"), "false");
  s.hueco("codex").querySelector("button[aria-expanded]").click();
  assert.equal(esqueletosVisibles(s.panel).length, 0, "sin Skeleton tras cargar y desplegar w2");
  assert.ok(call >= 2);
  s.fin();
});
