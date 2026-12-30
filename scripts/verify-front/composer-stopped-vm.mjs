#!/usr/bin/env node
// Gate E2E del compositor con VM detenida (`stopped` -> despertar -> enviar) en Danil Web (`/`) y Danil Móvil (`/m/`):
// 1. Web navegador frío + VM `stopped` (con Antigravity conectada en el motor):
//    - Nunca muestra «Conectar una cuenta» antes de despertar.
//    - El botón Enviar está habilitado tras escribir.
//    - Al enviar, despierta la VM, consulta cuentas/modelos y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
// 2. Web recarga con caché + VM `stopped`:
//    - Hidrata Antigravity desde caché local por `(workspace, máquina)` sin mostrar «Conectar una cuenta».
//    - Al enviar, despierta la VM y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
// 3. Web navegador frío + VM `stopped` sin cuentas reales en el motor:
//    - Antes de enviar no bloquea ni muestra «Conectar una cuenta».
//    - Al enviar, despierta la VM, el motor confirma 0 cuentas utilizables, no envía `send_message`, conserva el borrador y muestra «Conectar una cuenta».
// 4. Móvil (`/m/`) navegador frío + caché con VM `stopped` (cuando `dist-web/m/index.html` está compilado):
//    - El botón Enviar está habilitado con VM `stopped` (frío y caché).
//    - Al enviar, despierta la VM y ejecuta `send_message` con `provider: "antigravity"` y su modelo.
import { baseUrl, check, chromium, createMockBackend, failures, hasMobileBuild, mobileUrl, server, waitUntil } from "./vm-lab.mjs";

const browser = await chromium.launch({ headless: true });

try {
  // === WEB TESTS (/) ===
  console.log("=== Danil Web (/): compositor con VM detenida ===");
  const webBackend = createMockBackend();
  const webCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const webPage = await webCtx.newPage();
  const webPageErrors = [];
  webPage.on("pageerror", (e) => webPageErrors.push(e.message));
  await webBackend.attach(webPage);

  // 1. Navegador frío + VM stopped (Antigravity conectada en el motor)
  await webPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const webInput = webPage.locator("textarea").first();
  await webInput.waitFor({ state: "visible", timeout: 15_000 });
  await webPage.waitForTimeout(800);

  const connectBtnCold = await webPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBtnCold === 0, "Web frío + VM stopped: nunca muestra «Conectar una cuenta»");

  await webInput.fill("Hola con Antigravity en frío");
  const webSendBtn = webPage.locator('button[type="submit"]').first();
  await webSendBtn.waitFor({ state: "visible", timeout: 5_000 });
  const coldDisabled = await webSendBtn.isDisabled();
  check(!coldDisabled, "Web frío + VM stopped: botón Enviar habilitado tras escribir");

  webBackend.enableWake();
  await webSendBtn.click();
  const coldSent = await waitUntil(() => webBackend.sentMessages.length >= 1, 15_000);
  check(coldSent, "Web frío + VM stopped: enviar despierta la VM y ejecuta send_message");
  if (coldSent) {
    const msg = webBackend.sentMessages.at(-1);
    check(msg.provider === "antigravity", `Web frío: send_message usa provider real (antigravity), recibido=${msg.provider}`);
    check(msg.model === "antigravity-pro", `Web frío: send_message usa modelo real (antigravity-pro), recibido=${msg.model}`);
    check(webBackend.getWakeCount() >= 1, `Web frío: despertó VM (wakeCount=${webBackend.getWakeCount()})`);
  }

  // 2. Recarga con caché + VM stopped de nuevo
  const prevSendCount = webBackend.sentMessages.length;
  const prevWakeCount = webBackend.getWakeCount();
  webBackend.setStopped();
  await webPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await webInput.waitFor({ state: "visible", timeout: 15_000 });
  await webPage.waitForTimeout(800);

  const connectBtnCached = await webPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBtnCached === 0, "Web caché + VM stopped: nunca muestra «Conectar una cuenta»");
  const bodyCached = await webPage.locator("body").innerText();
  check(/Antigravity/i.test(bodyCached), "Web caché + VM stopped: hidrata y muestra Antigravity desde caché");

  await webInput.fill("Hola con Antigravity desde caché");
  const cachedDisabled = await webSendBtn.isDisabled();
  check(!cachedDisabled, "Web caché + VM stopped: botón Enviar habilitado");

  webBackend.enableWake();
  await webSendBtn.click();
  const cachedSent = await waitUntil(() => webBackend.sentMessages.length > prevSendCount, 15_000);
  check(cachedSent, "Web caché + VM stopped: enviar despierta la VM y ejecuta send_message");
  if (cachedSent) {
    const msg = webBackend.sentMessages.at(-1);
    check(msg.provider === "antigravity", `Web caché: send_message usa antigravity (recibido=${msg.provider})`);
    check(msg.model === "antigravity-pro", `Web caché: send_message usa antigravity-pro (recibido=${msg.model})`);
    check(webBackend.getWakeCount() > prevWakeCount, "Web caché: despertó VM al enviar");
  }
  check(webPageErrors.length === 0, `Web escenarios 1-2 sin pageerror (${webPageErrors.join("; ")})`);
  await webCtx.close();

  // 3. Web navegador frío + VM stopped con 0 cuentas reales en el motor
  const emptyBackend = createMockBackend();
  emptyBackend.setHasAccount(false);
  const emptyCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "es-MX" });
  const emptyPage = await emptyCtx.newPage();
  const emptyPageErrors = [];
  emptyPage.on("pageerror", (e) => emptyPageErrors.push(e.message));
  await emptyBackend.attach(emptyPage);

  await emptyPage.goto(baseUrl, { waitUntil: "domcontentloaded" });
  const emptyInput = emptyPage.locator("textarea").first();
  await emptyInput.waitFor({ state: "visible", timeout: 15_000 });
  await emptyPage.waitForTimeout(800);

  const connectBeforeWake = await emptyPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count();
  check(connectBeforeWake === 0, "Web sin cuentas + VM stopped: NO muestra «Conectar una cuenta» antes de despertar");

  await emptyInput.fill("Borrador que debe conservarse");
  const emptySendBtn = emptyPage.locator('button[type="submit"]').first();
  check(!(await emptySendBtn.isDisabled()), "Web sin cuentas + VM stopped: botón Enviar habilitado antes de despertar");

  emptyBackend.enableWake();
  await emptySendBtn.click();
  const confirmedEmpty = await waitUntil(
    async () => (await emptyPage.locator("button", { hasText: /Conectar una cuenta|Connect an account/i }).count()) > 0,
    15_000,
  );
  check(confirmedEmpty, "Web sin cuentas: tras despertar y confirmar 0 cuentas en el motor, SÍ muestra «Conectar una cuenta»");
  const draftRestored = await waitUntil(
    async () => (await emptyInput.inputValue()) === "Borrador que debe conservarse",
    5_000,
  );
  const restoredText = await emptyInput.inputValue();
  check(draftRestored && restoredText === "Borrador que debe conservarse", `Web sin cuentas: restaura borrador (recibido=${JSON.stringify(restoredText)})`);
  check(emptyBackend.sentMessages.length === 0, "Web sin cuentas: nunca emite send_message sin cuenta");
  check(emptyPageErrors.length === 0, `Web escenario 3 sin pageerror (${emptyPageErrors.join("; ")})`);
  await emptyCtx.close();

  // === MOBILE TESTS (/m/) ===
  if (hasMobileBuild) {
    console.log("=== Danil Móvil (/m/): compositor con VM detenida ===");
    const mobBackend = createMockBackend();
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: "es-MX",
      isMobile: true,
      hasTouch: true,
    });
    const mobPage = await mobCtx.newPage();
    const mobPageErrors = [];
    mobPage.on("pageerror", (e) => mobPageErrors.push(e.message));
    await mobBackend.attach(mobPage);

    // 4a. Móvil navegador frío + VM stopped
    await mobPage.goto(mobileUrl, { waitUntil: "domcontentloaded" });
    const mobInput = mobPage.locator("textarea").first();
    await mobInput.waitFor({ state: "visible", timeout: 20_000 });
    await mobPage.waitForTimeout(800);

    const mobBodyCold = await mobPage.locator("body").innerText();
    check(
      !/no tiene ningún proveedor listo|has no provider ready/i.test(mobBodyCold),
      "Móvil frío + VM stopped: no muestra falso aviso de sin proveedor",
    );

    await mobInput.fill("Hola desde móvil en frío");
    const mobSendBtn = mobPage.locator('[data-testid="send"], [aria-label*="Enviar"], [aria-label*="Send"]').first();
    await mobSendBtn.waitFor({ state: "visible", timeout: 5_000 });
    const mobColdDisabled = await mobSendBtn.evaluate((el) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled"));
    check(!mobColdDisabled, "Móvil frío + VM stopped: botón Enviar habilitado tras escribir");

    mobBackend.enableWake();
    await mobSendBtn.click();
    const mobColdSent = await waitUntil(() => mobBackend.sentMessages.length >= 1, 15_000);
    check(mobColdSent, "Móvil frío + VM stopped: enviar despierta la VM y ejecuta send_message");
    if (mobColdSent) {
      const msg = mobBackend.sentMessages.at(-1);
      check(msg.provider === "antigravity", `Móvil frío: send_message usa antigravity (recibido=${msg.provider})`);
      check(msg.model === "antigravity-pro", `Móvil frío: send_message usa antigravity-pro (recibido=${msg.model})`);
      check(mobBackend.getWakeCount() >= 1, "Móvil frío: despertó VM al enviar");
    }

    // 4b. Móvil recarga con caché + VM stopped de nuevo
    const mobPrevSend = mobBackend.sentMessages.length;
    const mobPrevWake = mobBackend.getWakeCount();
    mobBackend.setStopped();
    await mobPage.goto(mobileUrl, { waitUntil: "domcontentloaded" });
    await mobInput.waitFor({ state: "visible", timeout: 20_000 });
    await mobPage.waitForTimeout(800);

    await mobInput.fill("Hola desde móvil con caché");
    const mobCachedDisabled = await mobSendBtn.evaluate((el) => el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled"));
    check(!mobCachedDisabled, "Móvil caché + VM stopped: botón Enviar habilitado");

    mobBackend.enableWake();
    await mobSendBtn.click();
    const mobCachedSent = await waitUntil(() => mobBackend.sentMessages.length > mobPrevSend, 15_000);
    check(mobCachedSent, "Móvil caché + VM stopped: enviar despierta la VM y ejecuta send_message");
    if (mobCachedSent) {
      const msg = mobBackend.sentMessages.at(-1);
      check(msg.provider === "antigravity", `Móvil caché: send_message usa antigravity (recibido=${msg.provider})`);
      check(mobBackend.getWakeCount() > mobPrevWake, "Móvil caché: despertó VM al enviar");
    }
    check(mobPageErrors.length === 0, `Móvil sin pageerror (${mobPageErrors.join("; ")})`);
    await mobCtx.close();
  } else {
    console.log("  SKIP: dist-web/m/index.html no existe (corre pnpm -C apps/desktop web:phone para validar /m/)");
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\ncomposer-stopped-vm: ${failures.length} fallos`);
  process.exit(1);
}
console.log("\ncomposer-stopped-vm: OK");
