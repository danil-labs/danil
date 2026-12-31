#!/usr/bin/env node
// Gate E2E del aviso de Danil Credits, en Danil Web (`/`) y Danil Móvil (`/m/`), con el veredicto que da el servidor:
// 1. Sin saldo: el aviso sale antes de enviar y ofrece comprar a quien puede; el texto escrito sigue en el cuadro.
// 2. Al comprar (aquí o en otra parte), el aviso se quita solo, sin recargar y sin perder el texto. Al volver a la
//    ventana pregunta una sola vez, y una relectura que falla no quita el aviso ni deja de preguntar.
// 3. Con saldo, o si el servidor no lo dice (aunque el saldo sea cero), no sale.
import { baseUrl, check, chromium, createMockBackend, failures, hasMobileBuild, MACHINE_ID, mobileUrl, ORG_ID, server, waitUntil, WS_ID } from "./vm-lab.mjs";

const NOTICE = /Tu organización no tiene créditos de Danil/;
const DRAFT = "Resume los pendientes de la semana";
const MODEL = { id: "danil-credits/danil/equilibrado", label: "Equilibrado", efforts: [], default_effort: null, gratis: false, note: null };
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function creditsLab(state) {
  const treasury = { state, reads: 0 };
  const backend = createMockBackend({
    answer: (command) => {
      switch (command) {
        case "list_workspaces":
        case "workspaces_startup": return { active: WS_ID, workspaces: [{ id: WS_ID, name: "Mi espacio", projects: [], computers: [MACHINE_ID], lengua: "es" }], machine_resources: { engine: { version: "0.3.6", build: "abcdef1" } } };
        case "list_surfaces": return [{ id: "danil-credits", provider: "opencode", label: "Danil Credits", catalogo: "de_pago", usable: true, marca: null, porque: null }];
        case "list_providers": return [{ id: "opencode", label: "OpenCode", available: true, driver: true, path: null, version: null, limits: false }];
        case "list_models": return { provider: "opencode", models: [MODEL], fallback: false };
        default: return undefined;
      }
    },
    edge: (method, path) => {
      if (path === "/v1/workspaces" && method === "GET") {
        const items = [{ id: "1", org: ORG_ID, name: "Mi espacio", role: "owner", engine_workspace_id: WS_ID }];
        return { status: 200, body: { items, workspaces: items, active_workspace_id: "1", next_cursor: null } };
      }
      if (path !== "/v1/credits/balance") return undefined;
      treasury.reads++;
      if (treasury.state === "down") return { status: 503, body: { status: 503, code: "unavailable" } };
      const amount_micro = treasury.state === "available" ? "100000000" : "0";
      return { status: 200, body: { organization_id: ORG_ID, available: { currency: "MXN", amount_micro }, ...(treasury.state ? { danil_credits: { state: treasury.state } } : {}) } };
    },
  });
  return { ...backend, treasury };
}

const SURFACES = [
  { name: "Web", url: baseUrl, device: { viewport: { width: 1280, height: 800 } }, send: 'button[type="submit"]' },
  ...(hasMobileBuild ? [{ name: "Móvil", url: mobileUrl, device: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, send: '[data-testid="send"]', phone: true }] : []),
];

const browser = await chromium.launch({ headless: true });

/** Una tarea nueva con Danil Credits elegido; el primer mensaje enciende la VM y deja leídas las cuentas. */
async function newTask(surface, lab) {
  const context = await browser.newContext({ ...surface.device, locale: "es-MX" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.clock.install();
  await lab.attach(page);
  await page.goto(surface.url, { waitUntil: "domcontentloaded" });
  const input = page.locator("textarea").first();
  await input.waitFor({ state: "visible", timeout: 20_000 });
  await settle(1_200);
  lab.enableWake();
  await input.fill("Hola");
  await page.locator(surface.send).first().click();
  check(await waitUntil(() => lab.sentMessages.length === 1), `${surface.name}: la tarea sale con Danil Credits`);
  await settle(1_500);
  await page.getByText(/^Ahora no$/).first().click({ timeout: 2_500 }).catch(() => {});
  if (surface.phone) await page.goto(surface.url, { waitUntil: "domcontentloaded" });
  else await page.getByText(/^Nueva tarea$/).first().click();
  const box = page.locator("textarea").first();
  await box.waitFor({ state: "visible", timeout: 20_000 });
  await box.fill(DRAFT);
  const says = async () => NOTICE.test(await page.locator("body").innerText());
  const close = async () => { check(errors.length === 0, `${surface.name}: sin pageerror (${errors.join("; ")})`); await context.close(); };
  return { page, box, says, close };
}

async function buying(surface, returning) {
  const lab = creditsLab("no_balance");
  const { page, box, says, close } = await newTask(surface, lab);
  check(await waitUntil(says), `${surface.name}: sin saldo, el aviso sale antes de enviar`);
  check(/Comprar créditos/.test(await page.locator("body").innerText()), `${surface.name}: y ofrece comprar a quien puede`);
  check(lab.sentMessages.length === 1, `${surface.name}: sin haber enviado nada más`);
  let loads = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) loads++; });
  if (returning) {
    lab.treasury.state = "available";
    const before = lab.treasury.reads;
    await page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); });
    check(await waitUntil(() => lab.treasury.reads > before), `${surface.name}: al volver a la ventana pregunta`);
    await settle(500);
    check(lab.treasury.reads === before + 1, `${surface.name}: una sola vez`);
  } else {
    lab.treasury.state = "down";
    const before = lab.treasury.reads;
    await page.clock.runFor(31_000);
    check(await waitUntil(() => lab.treasury.reads > before), `${surface.name}: con el aviso a la vista pregunta cada 30 s`);
    await page.clock.runFor(10_000);
    await settle(500);
    check(await says(), `${surface.name}: una relectura que falla no quita el aviso`);
    lab.treasury.state = "available";
    await page.clock.runFor(31_000);
  }
  check(await waitUntil(async () => !(await says())), `${surface.name}: al comprar, el aviso se quita solo`);
  check(loads === 0, `${surface.name}: sin recargar la página`);
  check((await box.inputValue()) === DRAFT, `${surface.name}: el texto escrito sigue en el cuadro`);
  const reads = lab.treasury.reads;
  await page.clock.runFor(65_000);
  await settle(500);
  check(lab.treasury.reads === reads, `${surface.name}: y sin aviso deja de preguntar`);
  await close();
}

async function silent(surface, state) {
  const lab = creditsLab(state);
  const { says, close } = await newTask(surface, lab);
  check(await waitUntil(() => lab.treasury.reads > 0), `${surface.name}: con Danil Credits elegido lee el saldo`);
  await settle(1_500);
  check(!(await says()), `${surface.name}: ${state ? "con saldo" : "sin veredicto y saldo cero"}, no hay aviso`);
  await close();
}

try {
  if (!hasMobileBuild) console.log("  SKIP: dist-web/m/index.html no existe (corre pnpm -C apps/desktop web:phone para validar /m/)");
  await Promise.all(SURFACES.flatMap((surface) => [buying(surface, false), buying(surface, true), silent(surface, "available"), silent(surface, null)]));
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\ncredits-notice: ${failures.length} fallos`);
  process.exit(1);
}
console.log("\ncredits-notice: OK");
