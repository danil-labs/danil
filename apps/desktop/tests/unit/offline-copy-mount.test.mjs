/**
 * La copia reciente y la salida montadas: con la Mac apagada la tarea enseña lo
 * último que se vio con su aviso, lo escrito queda «Pendiente de enviar» con
 * «Cancelar», y al volver la Mac el hilo en vivo reemplaza la copia y lo
 * pendiente sale una vez.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { build } from "vite";
import solid from "vite-plugin-solid";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/offline-copy-fixture.tsx");
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

let dir;
let dom;
let fixture;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-offline-copy-"));
  dom = new JSDOM('<main id="root"></main>', { url: "http://localhost" });
  for (const key of ["window", "document", "navigator", "localStorage", "HTMLElement", "Element", "SVGElement", "Node", "MutationObserver", "Event", "CustomEvent"]) {
    Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true });
  }
  dom.window.localStorage.setItem("harness:lengua", "es");
  await build({ configFile: false, logLevel: "silent", plugins: [solid()], resolve: { conditions: ["browser"] },
    build: { outDir: dir, target: "esnext", minify: false, lib: { entry: FIXTURE, formats: ["es"], fileName: () => "fixture.mjs" } } });
  fixture = await import(pathToFileURL(join(dir, "fixture.mjs")));
});
after(async () => {
  dom?.window.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test("with the Mac off the last copy reads with its notice, pending rows cancel, and the Mac coming back swaps in the live thread", async () => {
  const harness = fixture.createOfflineCopyHarness();
  const root = document.getElementById("root");
  root.replaceChildren();
  const dispose = harness.mount(root);
  const texts = () => [...root.querySelectorAll("[data-msg]")].map((p) => p.textContent);
  const banner = () => root.querySelector("[data-offline-copy]");
  try {
    await harness.open();
    assert.deepEqual(texts(), ["hola", "respuesta guardada"]);
    assert.equal(banner(), null, "live: no notice");

    harness.forget();
    harness.goOffline();
    await harness.open();
    assert.deepEqual(texts(), ["hola", "respuesta guardada"], "the copy is painted");
    assert.match(banner()?.textContent ?? "", /Tu MacBook de Ana está desconectada\. Esto es lo último que se vio\./);
    assert.match(banner()?.textContent ?? "", /Visto por última vez: hace un momento/);

    harness.write("k1", "primero");
    harness.write("k2", "segundo");
    await tick();
    const rows = () => [...root.querySelectorAll("[data-outbox-entry]")];
    assert.equal(rows().length, 2);
    assert.match(rows()[0].textContent, /primero.*Pendiente de enviar.*Cancelar/s);
    rows()[1].querySelector("[data-outbox-cancel]").click();
    await tick();
    assert.equal(rows().length, 1, "cancel removes it before it leaves");

    harness.comeBack("respuesta nueva");
    await tick();
    await tick();
    assert.equal(banner(), null, "the live read replaces the copy");
    assert.deepEqual(harness.sent.map((args) => args.clientMessageId), ["k1"], "sent once, the cancelled one never");
    assert.equal(harness.sent[0].permissionMode, "plan", "with the mode it was written with");
    assert.equal(rows().length, 0);
    assert.ok(texts().includes("respuesta nueva"));
  } finally {
    dispose();
  }
});
