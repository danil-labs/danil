import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/workspace-marks-fixture.tsx");
const TICK = () => new Promise((resolve) => setTimeout(resolve, 40));

const LOGO_A =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==";
const LOGO_A2 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function withDom(fn) {
  const dir = await mkdtemp(join(tmpdir(), "danil-workspace-logo-fade-"));
  const dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  const keys = [
    "window", "document", "navigator", "localStorage", "HTMLElement",
    "Element", "HTMLHeadElement", "SVGElement", "DocumentFragment", "Node",
    "MutationObserver", "Event", "MouseEvent", "KeyboardEvent", "PointerEvent",
    "CustomEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    "ResizeObserver",
  ];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value =
      key === "window"
        ? dom.window
        : key === "ResizeObserver"
          ? class { observe() {} unobserve() {} disconnect() {} }
          : key === "PointerEvent"
            ? dom.window.MouseEvent
            : dom.window[key];
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  dom.window.localStorage.clear();
  try {
    await build({
      configFile: false,
      logLevel: "silent",
      plugins: [solid()],
      resolve: { conditions: ["browser"] },
      build: {
        outDir: dir,
        target: "esnext",
        minify: false,
        lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" },
        rollupOptions: { output: { inlineDynamicImports: true } },
      },
    });
    const mod = await import(pathToFileURL(join(dir, "fixture.mjs")).href);
    await fn(mod, dom.window.document.getElementById("root"), dom.window.localStorage);
  } finally {
    dom.window.close();
    for (const [key, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    await rm(dir, { recursive: true, force: true });
  }
}

test("MarcaDeWorkspace fades in logo image on async load without writing localStorage and keeps img mounted on update", async (t) => {
  await withDom(async (mod, root, localStorage) => {
    const { createSignal, mountWorkspaceMark } = mod;
    let resolveLogo;
    const pendingLogo = new Promise((r) => {
      resolveLogo = r;
    });

    const [load, setLoad] = createSignal(() => pendingLogo);
    const dispose = mountWorkspaceMark(root, () => ({ name: "Danil Workspace", load: load() }));
    t.after(dispose);

    await TICK();
    assert.equal(root.textContent.trim(), "DW");
    assert.equal(root.querySelector("img"), null);

    resolveLogo(LOGO_A);
    await TICK();

    const img = root.querySelector("img");
    assert.ok(img, "expected workspace logo img to mount after resolve");
    assert.equal(img.getAttribute("src"), LOGO_A);
    assert.equal(img.classList.contains("motion-safe:animate-fade-in"), true);
    assert.equal(localStorage.length, 0);

    setLoad(() => () => Promise.resolve(LOGO_A2));
    await TICK();

    assert.equal(root.querySelector("img"), img);
    assert.equal(img.getAttribute("src"), LOGO_A2);
    assert.equal(img.classList.contains("motion-safe:animate-fade-in"), true);
    assert.equal(localStorage.length, 0);
  });
});
