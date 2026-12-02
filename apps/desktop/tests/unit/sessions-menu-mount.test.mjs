import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";
import { trimNativeMenu } from "../../src/lib/contextMenu.ts";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (read, attempts = 80) => {
  for (let i = 0; i < attempts; i++) {
    if (read()) return true;
    await sleep(25);
  }
  return false;
};

let fixtureUrl;
let tempDir;
let dom;
let mountSessionsMenuFixture;

test.before(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "danil-sessions-menu-"));
  const entry = fileURLToPath(new URL("../helpers/sessions-menu-fixture.tsx", import.meta.url));
  await build({
    configFile: false,
    root: fileURLToPath(new URL("../../", import.meta.url)),
    plugins: [solid()],
    logLevel: "silent",
    define: { __TERMINUS_VERSION__: JSON.stringify("test") },
    build: {
      outDir: tempDir,
      emptyOutDir: true,
      lib: { entry, formats: ["es"], fileName: () => "fixture.mjs" },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  fixtureUrl = pathToFileURL(join(tempDir, "fixture.mjs")).href;

  dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: "http://localhost/",
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.matchMedia ??= (q) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  });
  w.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  w.IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  w.PointerEvent ??= w.MouseEvent;
  w.scrollTo = () => {};
  w.HTMLElement.prototype.scrollTo ??= () => {};
  w.HTMLElement.prototype.scrollIntoView ??= () => {};
  w.localStorage.setItem("harness:lengua", "es");
  Object.defineProperty(w.navigator, "language", { value: "es-MX", configurable: true });
  Object.defineProperty(w.navigator, "languages", { value: ["es-MX", "es"], configurable: true });
  for (const key of Object.getOwnPropertyNames(w)) {
    if (key in globalThis) continue;
    try { globalThis[key] = w[key]; } catch {}
  }
  for (const key of ["window", "document", "navigator", "localStorage", "getComputedStyle", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent", "PointerEvent", "InputEvent", "Element", "HTMLElement", "SVGElement", "Node"]) {
    if (w[key] !== undefined) {
      try { Object.defineProperty(globalThis, key, { value: w[key], configurable: true, writable: true }); } catch {}
    }
  }
  ({ mountSessionsMenuFixture } = await import(fixtureUrl));
});

test.after(async () => {
  dom?.window?.close();
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

function mountFixture(options = {}) {
  const w = dom.window;
  const doc = w.document;
  const root = doc.createElement("div");
  doc.body.append(root);
  const mounted = mountSessionsMenuFixture(root, options);
  const cleanup = () => {
    mounted.dispose();
    root.remove();
  };
  return { doc, w, root, mounted, cleanup };
}

test("clic en los 3 puntos abre y cierra el menú (incluso con hover card abierta) sin disparar onPick", async (t) => {
  const { doc, w, root, mounted, cleanup } = mountFixture({ sidebar: true });
  t.after(cleanup);
  const row = root.querySelector('[data-sesion="t1"]');
  assert.ok(row, "la fila t1 está montada");

  const actions = row.querySelector("[data-session-actions]");
  assert.ok(actions, "existe el contenedor [data-session-actions]");
  assert.ok(
    actions.className.includes("inline-flex") && !actions.className.split(/\s+/).includes("hidden"),
    "el disparador de acciones permanece en layout (sin hidden/display:none) para no romperse en WKWebView",
  );

  const trigger = actions.querySelector('button[aria-haspopup="menu"]');
  assert.ok(trigger, "existe el botón de los 3 puntos");

  // 1. Abrir la hover card sobre la fila (400 ms de retardo).
  row.parentElement.dispatchEvent(new w.PointerEvent("pointerenter", { pointerType: "mouse", bubbles: false }));
  assert.ok(
    await until(() => doc.querySelector('[role="dialog"][aria-label="Primera tarea"]')),
    "la hover card se abre tras la pausa",
  );

  // 2. Clic (pointerdown + click) sobre los 3 puntos con la hover card abierta.
  trigger.dispatchEvent(new w.PointerEvent("pointerdown", { button: 0, pointerType: "mouse", bubbles: true, cancelable: true }));
  trigger.click();

  assert.ok(await until(() => doc.querySelector('[role="menu"]')), "el menú de acciones se abre al pulsar los 3 puntos");
  assert.equal(doc.querySelector('[role="dialog"][aria-label="Primera tarea"]'), null, "la hover card se oculta al abrir el menú");
  assert.deepEqual(mounted.picked, [], "pulsar los 3 puntos no dispara onPick");
  assert.equal(actions.dataset.abierto, "true");

  // 3. Volver a pulsar los 3 puntos cierra el menú sin abrir la tarea.
  trigger.dispatchEvent(new w.PointerEvent("pointerdown", { button: 0, pointerType: "mouse", bubbles: true, cancelable: true }));
  trigger.click();
  assert.ok(await until(() => !doc.querySelector('[role="menu"]')), "volver a pulsar los 3 puntos cierra el menú");
  assert.deepEqual(mounted.picked, [], "cerrar desde los 3 puntos tampoco dispara onPick");
});

test("clic derecho sobre una fila del riel cancela el menú nativo, oculta la hover card, abre el menú y no dispara onPick", async (t) => {
  const { doc, w, root, mounted, cleanup } = mountFixture({ sidebar: true });
  t.after(cleanup);
  const row1 = root.querySelector('[data-sesion="t1"]');
  const row2 = root.querySelector('[data-sesion="t2"]');
  assert.ok(row1 && row2);

  // Abrir hover card de t1 antes del clic derecho.
  row1.parentElement.dispatchEvent(new w.PointerEvent("pointerenter", { pointerType: "mouse", bubbles: false }));
  assert.ok(await until(() => doc.querySelector('[role="dialog"][aria-label="Primera tarea"]')));

  const ctx1 = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 140, clientY: 220 });
  row1.dispatchEvent(ctx1);
  assert.equal(ctx1.defaultPrevented, true, "contextmenu en la fila llama preventDefault()");
  assert.ok(await until(() => doc.querySelector('[role="menu"]')), "clic derecho abre el menú de acciones");
  assert.equal(doc.querySelector('[role="dialog"][aria-label="Primera tarea"]'), null, "la hover card se oculta al abrir por clic derecho");
  assert.deepEqual(mounted.picked, [], "clic derecho no dispara onPick");
  assert.equal(row1.querySelector("[data-session-actions]").dataset.abierto, "true");

  // Clic derecho sobre t2 reemplaza al menú de t1 sin perder el de t2.
  row2.dispatchEvent(new w.PointerEvent("pointerdown", { button: 2, pointerType: "mouse", bubbles: true, cancelable: true }));
  const ctx2 = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 160, clientY: 280 });
  row2.dispatchEvent(ctx2);
  assert.equal(ctx2.defaultPrevented, true);
  assert.ok(
    await until(() => doc.querySelector('[role="menu"]') && row2.querySelector("[data-session-actions]").dataset.abierto === "true"),
    "clic derecho en una segunda tarea abre su menú sin cerrarse al desmontar el anterior",
  );
  assert.equal(row1.querySelector("[data-session-actions]").dataset.abierto, undefined);
  assert.deepEqual(mounted.picked, []);
});

test("clic derecho sobre una fila en vista de lista abre el menú completo sin disparar onPick", async (t) => {
  const { doc, w, root, mounted, cleanup } = mountFixture({ sidebar: false });
  t.after(cleanup);
  const row = root.querySelector('[data-sesion="t1"]');
  assert.ok(row);
  const ctx = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 120, clientY: 180 });
  row.dispatchEvent(ctx);
  assert.equal(ctx.defaultPrevented, true, "contextmenu en vista de lista llama preventDefault()");
  assert.ok(await until(() => doc.querySelector('[role="menu"]')), "clic derecho en vista de lista abre el menú");
  const labels = [...doc.querySelectorAll('[role="menu"] [role="menuitem"]')].map((el) => el.textContent.trim());
  assert.ok(labels.some((l) => l.includes("Etapa")), "el menú en vista de lista conserva las acciones propias de lista");
  assert.deepEqual(mounted.picked, [], "clic derecho en vista de lista no dispara onPick");
});

test("clic derecho durante renombrado en línea, en modo readOnly o durante arrastre no intercepta ni abre el menú", async () => {
  // 1. Durante renombrado en línea ([data-session-rename])
  {
    const { doc, w, root, cleanup } = mountFixture({ sidebar: true });
    try {
      const row = root.querySelector('[data-sesion="t1"]');
      row.dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true, cancelable: true }));
      assert.ok(await until(() => row.querySelector("[data-session-rename] input")), "doble clic activa el campo de renombrado");

      const input = row.querySelector("[data-session-rename] input");
      const ctxInput = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 100, clientY: 100 });
      input.dispatchEvent(ctxInput);
      assert.equal(ctxInput.defaultPrevented, false, "clic derecho en el input de renombrado no se intercepta");
      await sleep(60);
      assert.equal(doc.querySelector('[role="menu"]'), null, "no se abre el menú de acciones durante renombrado");
    } finally {
      cleanup();
    }
  }

  // 2. En modo readOnly
  {
    const { doc, w, root, cleanup } = mountFixture({ sidebar: true, readOnly: true });
    try {
      const row = root.querySelector('[data-sesion="t1"]');
      const ctxReadOnly = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 100, clientY: 100 });
      row.dispatchEvent(ctxReadOnly);
      assert.equal(ctxReadOnly.defaultPrevented, false, "en readOnly no intercepta contextmenu");
      await sleep(60);
      assert.equal(doc.querySelector('[role="menu"]'), null, "en readOnly no abre el menú");
    } finally {
      cleanup();
    }
  }

  // 3. Con arrastre en curso (draggedTask)
  {
    const { doc, w, root, cleanup } = mountFixture({ sidebar: true, draggedTask: "t1" });
    try {
      const row = root.querySelector('[data-sesion="t1"]');
      const ctxDrag = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 100, clientY: 100 });
      row.dispatchEvent(ctxDrag);
      assert.equal(ctxDrag.defaultPrevented, false, "durante arrastre no intercepta contextmenu");
      await sleep(60);
      assert.equal(doc.querySelector('[role="menu"]'), null, "durante arrastre no abre el menú");
    } finally {
      cleanup();
    }
  }

  // 4. Con trimNativeMenu activo (Desk release): clic derecho en la fila sigue abriendo el menú.
  {
    const { doc, w, root, cleanup } = mountFixture({ sidebar: true });
    try {
      trimNativeMenu(w, false);
      const row = root.querySelector('[data-sesion="t1"]');
      const ctxRow = new w.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 130, clientY: 200 });
      row.dispatchEvent(ctxRow);
      assert.equal(ctxRow.defaultPrevented, true, "en Desk release, contextmenu queda prevenido");
      assert.ok(await until(() => doc.querySelector('[role="menu"]')), "y el menú de acciones de la tarea sí se abre");
    } finally {
      cleanup();
    }
  }
});
