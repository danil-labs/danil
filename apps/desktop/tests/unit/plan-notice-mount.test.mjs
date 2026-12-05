/**
 * PN-1..PN-5: el aviso de plan junto al composer lee `GET /v1/billing/organization` una vez por workspace y
 * contexto. Las re-emisiones del riel con la misma clave no relanzan ni abortan la lectura en vuelo; cambiar de
 * clave pide otra y suelta la anterior; lo guardado y vigente pinta sin pedir; desmontar suelta lo pendiente.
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

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "../helpers/plan-notice-fixture.tsx");
const SUSPENDED_TEAM = { status: 200, body: { organization_id: "org_A", plan_key: "team", state: "suspended", edition: null, payer: { is_you: true } } };
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

let dir;
let dom;
let fixture;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "danil-plan-notice-"));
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

function mounted() {
  const harness = fixture.createPlanNoticeHarness();
  const root = document.getElementById("root");
  root.replaceChildren();
  const dispose = harness.mount(root);
  const aborted = () => harness.signals.filter((signal) => signal.aborted).length;
  const shown = () => root.querySelector("[data-plan-notice]")?.getAttribute("data-plan-notice") ?? null;
  return { harness, root, dispose, aborted, shown };
}

test("PN-1: 50 re-emisiones del riel con la misma clave hacen una sola lectura y no abortan la que va en vuelo", async () => {
  const { harness, dispose, aborted, shown } = mounted();
  await tick();
  assert.equal(harness.signals.length, 1);
  assert.equal(harness.sends.length, 1);
  for (let i = 0; i < 50; i++) harness.reemit("w1");
  await tick();
  assert.equal(harness.signals.length, 1, "una re-emisión con la misma clave no relanza la lectura");
  assert.equal(aborted(), 0, "una re-emisión con la misma clave no aborta la lectura en vuelo");
  harness.reply(SUSPENDED_TEAM);
  await tick();
  assert.equal(shown(), "team_owner");
  for (let i = 0; i < 50; i++) harness.reemit("w1");
  await tick();
  assert.equal(harness.signals.length, 1);
  assert.equal(harness.sends.length, 1, "≤1 GET /v1/billing/organization para 100 re-emisiones");
  assert.equal(shown(), "team_owner", "el aviso no parpadea");
  dispose();
});

test("PN-2: cambiar de clave pide una vez más y aborta la lectura anterior", async () => {
  const { harness, dispose, aborted } = mounted();
  await tick();
  assert.equal(harness.signals.length, 1);
  harness.setContext("ctx_B");
  await tick();
  assert.equal(harness.signals.length, 2, "otra clave, otra lectura");
  assert.equal(harness.sends.length, 2);
  assert.equal(harness.sends[1].context, "ctx_B");
  assert.equal(aborted(), 1, "la lectura de la clave anterior se suelta");
  assert.equal(harness.signals[0].aborted, true);
  assert.equal(harness.signals[1].aborted, false);
  for (let i = 0; i < 50; i++) harness.reemit("w1");
  await tick();
  assert.equal(harness.signals.length, 2);
  dispose();
});

test("PN-3: con el plan guardado y vigente, remontar pinta al momento sin pedir nada", async () => {
  const first = mounted();
  await tick();
  first.harness.reply(SUSPENDED_TEAM);
  await tick();
  assert.equal(first.shown(), "team_owner");
  first.dispose();
  first.harness.advance(10_000);
  const again = first.harness.mount(first.root);
  assert.equal(first.root.querySelector("[data-plan-notice]")?.getAttribute("data-plan-notice"), "team_owner", "pinta en el mismo tick, sin esqueleto");
  await tick();
  assert.equal(first.harness.signals.length, 1, "dentro del TTL no se pide otra vez");
  assert.equal(first.harness.sends.length, 1);
  again();
});

test("PN-4: vencido el TTL de 30 s, remontar pide una vez más", async () => {
  const first = mounted();
  await tick();
  first.harness.reply(SUSPENDED_TEAM);
  await tick();
  first.dispose();
  first.harness.advance(31_000);
  const again = first.harness.mount(first.root);
  await tick();
  assert.equal(first.harness.signals.length, 2, "vencido el TTL, una lectura más");
  assert.equal(first.harness.sends.length, 2);
  for (let i = 0; i < 50; i++) first.harness.reemit("w1");
  await tick();
  assert.equal(first.harness.signals.length, 2);
  again();
});

test("PN-5: desmontar aborta la lectura en vuelo y no pide nada más", async () => {
  const { harness, dispose, aborted, root } = mounted();
  await tick();
  assert.equal(harness.signals.length, 1);
  dispose();
  assert.equal(aborted(), 1, "desmontar suelta la lectura");
  harness.reemit("w1");
  harness.reply(SUSPENDED_TEAM);
  await tick();
  assert.equal(harness.signals.length, 1);
  assert.equal(harness.sends.length, 1);
  assert.equal(root.querySelector("[data-plan-notice]"), null);
});
