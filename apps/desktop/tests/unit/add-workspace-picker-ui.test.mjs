import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (read) => { for (let i = 0; i < 100; i++) { if (read()) return true; await sleep(20); } return false; };

/** Un selector falso con el catálogo dado (`webWorkspacePicker` ya resuelto). */
const fakePicker = (organizations, rows = []) => ({
  catalog: async () => ({ organizations, rows, partial: false }),
  canConnect: true, connect: async () => {}, admit: async () => "admitted", add: async () => {},
  createFirst: async () => ({ row: null }), resume: () => false, subscribe: () => () => {}, takeHarnessWorkspace: () => null,
});
const org = (over) => ({ session: "s1", sub: "user_a", email: "a@example.test", context: "ctx_" + over.org, admission_required: false, catalog_state: "empty", ...over });

test("el «+» de la web: Free sin máquina, de pago sin workspace y org bloqueada (regla 11)", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "danil-add-picker-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = fileURLToPath(new URL("../helpers/add-workspace-picker.tsx", import.meta.url));
  await build({ configFile: false, root: fileURLToPath(new URL("../../", import.meta.url)), plugins: [solid()], logLevel: "silent", define: { __TERMINUS_VERSION__: JSON.stringify("test"), "import.meta.env.BASE_URL": JSON.stringify("/") }, build: { outDir: dir, emptyOutDir: true, lib: { entry, formats: ["es"], fileName: () => "fixture.mjs" }, rollupOptions: { output: { inlineDynamicImports: true } } } });
  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://app.danil.ai/" });
  for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Event", "KeyboardEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame"]) {
    if (key in dom.window && !(key in globalThis && key === "navigator")) globalThis[key] = key === "requestAnimationFrame" ? (fn) => setTimeout(fn, 0) : dom.window[key];
  }
  const { mountPicker } = await import(pathToFileURL(join(dir, "fixture.mjs")).href);
  const view = async (picker) => {
    const host = document.createElement("div");
    document.body.replaceChildren(host);
    const dispose = mountPicker(host, picker);
    await until(() => host.querySelector("[data-picker-free-desk], [data-picker-create-first], [data-picker-workspace], [data-create-workspace]"));
    await sleep(30);
    return { host, dispose };
  };

  // Free sin máquina: ni su organización, ni filas deshabilitadas, ni «Crear workspace»; mensaje de Desk y contratar un plan.
  {
    const { host, dispose } = await view(fakePicker([org({ org: "org_free", organization: "Cuenta de Alejandro", plan: "free", role: "owner", personal: true })]));
    assert.ok(host.querySelector("[data-picker-free-desk]"), "mensaje de Danil Desk");
    assert.ok(host.querySelector("[data-hire-plan]"), "contratar un plan");
    assert.equal(host.querySelector("[data-create-workspace]"), null, "sin «Crear workspace»");
    assert.equal(host.querySelector("[data-picker-state], [data-picker-organization], [data-picker-create-first]"), null, "sin filas de organización");
    assert.ok(!host.textContent.includes("Cuenta de Alejandro"), "su cuenta personal no aparece");
    assert.equal(host.querySelector("[data-picker-list]"), null, "sin filas no se pinta la lista (no queda una franja vacía entre bordes)");
    dispose();
  }
  // Organización de pago sin workspace (owner): «Crear tu primer workspace» ahí; y «Crear workspace» (no «Contratar»).
  {
    const { host, dispose } = await view(fakePicker([org({ org: "org_team", organization: "Equipo", plan: "team", role: "owner" })]));
    assert.ok(host.querySelector('[data-picker-create-first="org_team"]'));
    assert.ok(host.querySelector("[data-picker-list]"), "con filas, la lista sí");
    assert.ok(host.querySelector("[data-create-workspace]"));
    assert.equal(host.querySelector("[data-hire-plan], [data-picker-free-desk]"), null);
    dispose();
  }
  // Organización bloqueada (suscripción terminada): no aparece, aunque sea de pago y la persona sea owner.
  {
    const { host, dispose } = await view(fakePicker([
      org({ org: "org_old", organization: "Los de siempre", plan: "team", role: "owner", status: "blocked" }),
      org({ org: "org_free", organization: "Cuenta de Ana", plan: "free", role: "owner", personal: true }),
    ]));
    assert.ok(!host.textContent.includes("Los de siempre"), "la bloqueada no aparece");
    assert.equal(host.querySelector("[data-picker-create-first]"), null);
    dispose();
  }
});
