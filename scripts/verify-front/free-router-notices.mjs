#!/usr/bin/env node
// Gate E2E del Router IA gratis con una VM recién encendida (sin pase), en Danil Web (`/`) y Danil Móvil (`/m/`):
// 1. Un mensaje con la VM apagada la enciende y dice «Preparando el Router IA gratis» hasta que llega el pase; entonces sale una vez y el aviso se va.
// 2. Si el pase no llega en un minuto, lo dice, no manda nada, el mensaje sigue en el cuadro y se puede volver a mandar; no pide conectar una cuenta.
// 3. Sin el Router, o si el motor no lo ofrece ni con el pase, sí pide conectar una cuenta.
// 4. `/m/` pide el pase solo: al abrir con la VM encendida, cuando enciende y al volver a la app; apagada no pide nada.
// `NOTICES_SHOTS=<carpeta>` guarda además los dos avisos en claro y oscuro.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { baseUrl, check, chromium, createMockBackend, failures, hasMobileBuild, MACHINE_ID, mobileUrl, server, waitUntil, WS_ID } from "./vm-lab.mjs";

const SHOTS = process.env.NOTICES_SHOTS;
const MODEL = "danil-free/reflection/beam-free";
const PROVIDERS = ["kilo", "vercel", "reflection"];
const PREPARING = /Preparando el Router IA gratis/;
const LATE = /El Router IA gratis está tardando más de lo normal/;
const CONNECT = /Conectar una cuenta|no tiene ninguna cuenta conectada|no tiene ningún proveedor listo/;
const PROMPT = "Resume los pendientes de la semana";
const attempts = (lab) => lab.rpcCalls.filter((call) => call.command === "send_message").length;
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Un motor que empieza sin pase y rechaza el turno hasta tenerlo; `hold()` retiene el pase en el borde. */
function routerLab(state, { mirror = false, consented = true, broken = false } = {}) {
  const engine = { owner: null, granted: false };
  const asked = [];
  let release = () => {};
  let held = null;
  const policy = () => ({ workspace_id: WS_ID, version: 3, providers: PROVIDERS, lines: [{ clave: "surfaces.free_off" }], terms: [], acceptance_ref: "", enabled: true, accepted: engine.granted, authority: "platform" });
  const workspaces = () => ({ active: WS_ID, workspaces: [{ id: WS_ID, name: "Mi espacio", projects: [], computers: [MACHINE_ID], lengua: "es" }], free_model_policy: policy(), machine_resources: { engine: { version: "0.3.6", build: "abcdef1" } } });
  const backend = createMockBackend({
    state,
    mirror,
    features: ["free_router_platform_v1"],
    answer: (command, args) => {
      switch (command) {
        case "list_workspaces":
        case "workspaces_startup": return workspaces();
        case "list_surfaces": return [{ id: "danil-free", provider: "opencode", label: "Router IA gratis", catalogo: "gratuitos", usable: engine.granted && !broken, marca: null, porque: null }];
        case "list_providers": return [];
        case "list_models": return { provider: "opencode", models: [{ id: MODEL, label: "Beam", efforts: [], default_effort: null, gratis: true, note: null }], fallback: false };
        case "set_free_router_union": engine.owner = args.sub ?? null; return { owner: !!engine.owner };
        case "free_router_binding": return engine.owner ? { jkt: "jkt", nonce: "local-nonce" } : { reject: "free_router.owner_required" };
        case "prove_free_router_binding": return { jwk: { kty: "EC" }, sig: "sig" };
        case "set_free_router_grant": engine.granted = true; return { sealed: true };
        case "send_message": return engine.granted ? undefined : { reject: "free_router.platform_required" };
        default: return undefined;
      }
    },
    edge: async (method, path) => {
      if (path === "/v1/workspaces" && method === "GET") {
        const items = [{ id: "1", org: "org_01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "Mi espacio", role: "owner", engine_workspace_id: WS_ID }];
        return { status: 200, body: { items, workspaces: items, active_workspace_id: "1", next_cursor: null } };
      }
      if (!path.startsWith("/v1/workspaces/1/free-router")) return undefined;
      asked.push(`${method} ${path.slice("/v1/workspaces/1".length)}`);
      if (path.endsWith("/free-router")) return { status: 200, body: { offered: true, policy: { version: 3, policy_id: "p", providers: PROVIDERS }, consent: { accepted: consented, revision: 1 } } };
      if (path.endsWith("/challenge")) return { status: 200, body: { nonce: "central-nonce" } };
      if (path.endsWith("/grant")) {
        await held;
        return { status: 200, body: { grant: "jws", expires_at: new Date(Date.now() + 600_000).toISOString() } };
      }
      return { status: 200, body: { assignment_id: "fra_1", binding_id: "frb_1" } };
    },
  });
  return {
    ...backend, engine, asked,
    hold: () => { held = new Promise((resolve) => { release = resolve; }); },
    release: () => release(),
  };
}

const SURFACES = [
  { name: "Web", file: "web", url: baseUrl, device: { viewport: { width: 1280, height: 800 } }, send: 'button[type="submit"]' },
  ...(hasMobileBuild ? [{ name: "Móvil", file: "telefono", url: mobileUrl, device: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, send: '[data-testid="send"]' }] : []),
];

const browser = await chromium.launch({ headless: true });

async function open(surface, lab, { theme = "light", clock = false } = {}) {
  const context = await browser.newContext({ ...surface.device, locale: "es-MX", colorScheme: theme });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (clock) await page.clock.install();
  await lab.attach(page);
  await page.goto(surface.url, { waitUntil: "domcontentloaded" });
  const input = page.locator("textarea").first();
  await input.waitFor({ state: "visible", timeout: 20_000 });
  await settle(800);
  const says = (what, ms = 15_000) => waitUntil(async () => what.test(await page.locator("body").innerText()), ms);
  const gone = (what, ms = 15_000) => waitUntil(async () => !what.test(await page.locator("body").innerText()), ms);
  const send = async () => {
    await input.fill(PROMPT);
    await page.locator(surface.send).first().click();
  };
  const close = async () => { lab.release(); check(errors.length === 0, `${surface.name}: sin pageerror (${errors.join("; ")})`); await context.close(); };
  return { page, input, says, gone, send, close };
}

async function shot(page, surface, notice, theme) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await settle(400);
  await page.screenshot({ path: join(SHOTS, `${surface.file}-${notice}-${theme === "dark" ? "oscuro" : "claro"}.png`) });
}

async function arrives(surface, theme) {
  const lab = routerLab("stopped");
  lab.hold();
  const { page, says, gone, send, close } = await open(surface, lab, { theme });
  check(lab.asked.length === 0, `${surface.name}: con la VM apagada no pide el pase`);
  lab.enableWake();
  await send();
  check(await says(PREPARING), `${surface.name}: mientras llega el pase dice «Preparando el Router IA gratis»`);
  check(!CONNECT.test(await page.locator("body").innerText()), `${surface.name}: mientras tanto no pide conectar una cuenta`);
  check(attempts(lab) === 0, `${surface.name}: el mensaje espera al pase, sin probar suerte con el motor`);
  await shot(page, surface, "preparando", theme);
  lab.release();
  check(await waitUntil(() => lab.sentMessages.length > 0), `${surface.name}: al llegar el pase, el mensaje sale`);
  check(await gone(PREPARING), `${surface.name}: y el aviso se va`);
  await settle(1_000);
  check(lab.sentMessages.length === 1 && lab.sentMessages[0].prompt === PROMPT && lab.sentMessages[0].model === MODEL, `${surface.name}: sale una sola vez, con el modelo del Router (${JSON.stringify(lab.sentMessages)})`);
  check(lab.getWakeCount() === 1, `${surface.name}: la VM se enciende una vez`);
  await close();
}

async function late(surface, theme) {
  const lab = routerLab("stopped");
  lab.hold();
  const { page, input, says, gone, send, close } = await open(surface, lab, { theme, clock: true });
  lab.enableWake();
  await send();
  check(await says(PREPARING), `${surface.name}, sin pase: empieza preparando`);
  await page.clock.fastForward(50_000);
  await settle(500);
  check(await says(PREPARING, 1_000) && !LATE.test(await page.locator("body").innerText()), `${surface.name}, sin pase: antes del minuto sigue esperando`);
  await page.clock.fastForward(11_000);
  check(await says(LATE), `${surface.name}, sin pase: al minuto dice que está tardando`);
  check(await gone(PREPARING), `${surface.name}, sin pase: y deja de decir que lo prepara`);
  check(await waitUntil(async () => (await input.inputValue()) === PROMPT, 5_000), `${surface.name}, sin pase: el mensaje sigue en el cuadro`);
  check(lab.sentMessages.length === 0, `${surface.name}, sin pase: no se mandó nada`);
  check(!CONNECT.test(await page.locator("body").innerText()), `${surface.name}, sin pase: no pide conectar una cuenta`);
  await shot(page, surface, "agotado", theme);
  const again = page.locator(surface.send).first();
  check((await again.count()) === 1 && (await again.isEnabled()), `${surface.name}, sin pase: se puede volver a mandar desde el cuadro`);
  await again.click({ timeout: 3_000 }).catch(() => {});
  check(await says(PREPARING), `${surface.name}, sin pase: volver a mandar espera el pase otra vez`);
  lab.release();
  check(await waitUntil(() => lab.sentMessages.length > 0), `${surface.name}, sin pase: y al reintentar, ya con el pase, sale`);
  await settle(1_000);
  check(attempts(lab) === 1, `${surface.name}, sin pase: una sola vez`);
  await close();
}

/** Lo que sí necesita una cuenta: quien no tiene el Router, o lo tiene pero su motor no lo ofrece ni con el pase. */
async function needsAccount(surface) {
  for (const [why, options] of [["sin el Router", { consented: false }], ["con el pase puesto y el Router sin servir", { broken: true }]]) {
    const lab = routerLab("stopped", options);
    const { page, input, says, send, close } = await open(surface, lab, { clock: true });
    lab.enableWake();
    await send();
    if (options.broken) {
      await waitUntil(() => lab.engine.granted);
      check(await says(LATE), `${surface.name}, ${why}: primero dice que está tardando`);
      await page.clock.fastForward(12_000);
    }
    check(await waitUntil(async () => (await input.inputValue()) === PROMPT, 15_000), `${surface.name}, ${why}: el mensaje vuelve al cuadro`);
    // La web cambia el botón; el teléfono apaga Enviar.
    const sendable = async () => { const button = page.locator(surface.send).first(); return (await button.count()) > 0 && (await button.isEnabled()); };
    check(await waitUntil(async () => !(await sendable())), `${surface.name}, ${why}: no deja mandar`);
    check(await says(CONNECT), `${surface.name}, ${why}: pide conectar una cuenta`);
    check(attempts(lab) === 0, `${surface.name}, ${why}: no se mandó nada`);
    await close();
  }
}

/** Cambia si la pestaña se ve, como al salir de la app y volver. */
const visible = (page, state) => page.evaluate((value) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => value === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

async function phoneAsks(surface) {
  const reads = (lab) => lab.asked.filter((call) => call === "GET /free-router").length;
  const on = routerLab("running");
  const opened = await open(surface, on);
  check(await waitUntil(() => on.engine.granted), "Móvil: al abrir con la VM encendida, pide el pase y lo instala sin tocar nada");
  check(on.engine.owner === "user_1", "Móvil: el pase es de quien abrió");
  await settle(1_500);
  const before = reads(on);
  await visible(opened.page, "hidden");
  await settle(300);
  check(reads(on) === before, "Móvil: al salir de la app no pide nada");
  await visible(opened.page, "visible");
  check(await waitUntil(() => reads(on) > before, 5_000), "Móvil: al volver a la app lo pide otra vez");
  await opened.close();

  const off = routerLab("stopped", { mirror: true });
  const asleep = await open(surface, off, { clock: true });
  await asleep.page.clock.fastForward(120_000);
  await settle(1_500);
  check(off.asked.length === 0, "Móvil: con la VM apagada no pide el pase, por más que siga abierto");
  off.turnOn();
  check(await waitUntil(() => off.engine.granted), "Móvil: cuando la VM enciende en otro lado, pide el pase solo");
  await asleep.close();
}

try {
  for (const surface of SURFACES) {
    console.log(`=== ${surface.name}: Router IA gratis con la VM recién encendida ===`);
    for (const theme of SHOTS ? ["light", "dark"] : ["light"]) {
      await arrives(surface, theme);
      await late(surface, theme);
    }
    await needsAccount(surface);
    if (surface.file === "telefono") await phoneAsks(surface);
  }
  if (!hasMobileBuild) console.log("  SKIP: dist-web/m/index.html no existe (corre pnpm -C apps/desktop web:phone para validar /m/)");
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\nfree-router-notices: ${failures.length} fallos`);
  process.exit(1);
}
console.log("\nfree-router-notices: OK");
