// Los lectores aditivos del nombre anterior y su vigencia (`src/lib/legacyCompat.ts`). Las cadenas antiguas se
// arman desde las constantes del módulo: el literal no se escribe fuera de él (guarda no-terminus-literal).
import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTH_STORAGE_PREFIX,
  DEFAULT_WEB_BASE,
  LEGACY_AUTH_STORAGE_PREFIX,
  LEGACY_NAME,
  LEGACY_TASK_LINK_SCHEME,
  LEGACY_VISUAL_DIRECTIVE,
  OLA_B_CUTOVER,
  RETIRE_AFTER,
  RETIRE_WINDOW_DAYS,
  TASK_LINK_SCHEMES,
  VISUAL_DIRECTIVE_PREFIX,
  legacyCompatActive,
  legacyEnvName,
  legacyStorageKey,
  readCompatAsyncStorage,
  readCompatStorage,
  removeCompatAsyncStorage,
  removeCompatStorage,
  writeCompatAsyncStorage,
  writeCompatStorage,
} from "../src/lib/legacyCompat.ts";
import { WEB_LAYOUT_KEY, chosenWebLayout } from "../src/lib/webLayout.ts";
import { connectorLink, internalTaskLink, previewLink } from "../src/lib/chat/links.ts";
import { mentionsVisualDirective, parseVisualDirective, startsVisualDirective, visualDirectiveLines } from "../src/lib/chat/visual.ts";

const DAY = 86_400_000;
const LEGACY_UPPER = LEGACY_NAME.toUpperCase();

test("la ventana de retiro son 90 días después del corte de Ola B", () => {
  assert.equal(RETIRE_WINDOW_DAYS, 90);
  assert.equal((Date.parse(RETIRE_AFTER) - Date.parse(OLA_B_CUTOVER)) / DAY, RETIRE_WINDOW_DAYS);
});

test("vigencia: los lectores del nombre anterior siguen hasta RETIRE_AFTER y después se borran", () => {
  assert.equal(legacyCompatActive(new Date(`${RETIRE_AFTER}T12:00:00Z`)), true);
  assert.equal(legacyCompatActive(new Date(Date.parse(RETIRE_AFTER) + 2 * DAY)), false);
  // Esta prueba empieza a fallar al vencer la ventana: es la señal para borrar legacyCompat.ts y sus lectores.
  assert.equal(legacyCompatActive(), true, `venció RETIRE_AFTER (${RETIRE_AFTER}): retira los lectores del nombre anterior`);
});

test("variables: el nombre nuevo tiene su anterior", () => {
  assert.equal(legacyEnvName("DANIL_WEB_BASE"), `${LEGACY_UPPER}_WEB_BASE`);
  assert.equal(legacyEnvName("EXPO_PUBLIC_DANIL_ALPHA"), `EXPO_PUBLIC_${LEGACY_UPPER}_ALPHA`);
  assert.equal(legacyEnvName("RELAY_ORIGIN"), null);
  assert.equal(DEFAULT_WEB_BASE, `/${LEGACY_NAME}/`);
});

test("enlaces a tareas: se leen danil://task y el esquema anterior, con las mismas reglas", () => {
  assert.deepEqual(TASK_LINK_SCHEMES, ["danil", LEGACY_TASK_LINK_SCHEME]);
  const expected = { workspace: "w1", folder: "p2", task: "s3" };
  for (const scheme of TASK_LINK_SCHEMES) {
    assert.deepEqual(internalTaskLink(`${scheme}://task?workspace=w1&folder=p2&task=s3`), expected, scheme);
    assert.deepEqual(internalTaskLink(`${scheme}://task?workspace=w1&folder=&task=s3`), { ...expected, folder: "" }, scheme);
    for (const bad of [
      `${scheme}://task?workspace=w1&folder=p2&task=s3&task=s4`,
      `${scheme}://task?workspace=w1&folder=p2&task=s3&extra=1`,
      `${scheme}://task?workspace=w1&folder=../p2&task=s3`,
      `${scheme}://task?workspace=w1&folder=p2&task=s3#frag`,
      `${scheme}://task/path?workspace=w1&folder=p2&task=s3`,
      `${scheme}://other?workspace=w1&folder=p2&task=s3`,
      `${scheme}://u:p@task?workspace=w1&folder=p2&task=s3`,
    ]) assert.equal(internalTaskLink(bad), null, bad);
  }
  // Un esquema mezclado o ajeno no pasa.
  for (const bad of ["danilx://task?workspace=w1&folder=p2&task=s3", "https://task?workspace=w1&folder=p2&task=s3", "DANIL://task?workspace=w1&folder=p2&task=s3"]) {
    assert.equal(internalTaskLink(bad), null, bad);
  }
});

test("danil://task no choca con los otros enlaces danil://", () => {
  const task = "danil://task?workspace=w1&folder=p2&task=s3";
  assert.equal(connectorLink(task), null);
  assert.equal(previewLink(task), null);
  assert.equal(internalTaskLink("danil://connect?provider=linear"), null);
  assert.equal(internalTaskLink("danil://preview?port=3000"), null);
  assert.deepEqual(connectorLink("danil://connect?provider=linear"), { provider: "linear" });
});

test("directiva de visualización: ::danil-visual y la anterior se leen igual", () => {
  for (const prefix of [VISUAL_DIRECTIVE_PREFIX, LEGACY_VISUAL_DIRECTIVE]) {
    const line = `${prefix}{file="chart-a.html" title="Ventas \\"Q4\\""}`;
    assert.equal(startsVisualDirective(line), true, prefix);
    assert.deepEqual(parseVisualDirective(line), { file: "chart-a.html", title: 'Ventas "Q4"' }, prefix);
    assert.deepEqual(parseVisualDirective(`${prefix}{file="b.html"}`), { file: "b.html", title: "" }, prefix);
    assert.equal(parseVisualDirective(`${prefix}{file="b.html"} y más`), null, prefix);
    assert.equal(parseVisualDirective(`${prefix}{file=""}`), null, prefix);
    assert.equal(mentionsVisualDirective(`Mira:\n\n${prefix}{file="b.html"}`), true, prefix);
  }
  for (const bad of ['::danil-visualx{file="a.html"}', '::otro-visual{file="a.html"}', ':danil-visual{file="a.html"}']) {
    assert.equal(parseVisualDirective(bad), null, bad);
  }
  assert.equal(startsVisualDirective("::otro-visual{}"), false);
  const text = `x\n${VISUAL_DIRECTIVE_PREFIX}{file="a.html"}\n${LEGACY_VISUAL_DIRECTIVE}{file="b.html"}\n  ${VISUAL_DIRECTIVE_PREFIX}{file="c.html"}`;
  assert.deepEqual([...text.matchAll(visualDirectiveLines())].map((m) => m[0]), [`${VISUAL_DIRECTIVE_PREFIX}{file="a.html"}`, `${LEGACY_VISUAL_DIRECTIVE}{file="b.html"}`]);
});

test("almacenamiento dual: lee llave nueva, cae a la anterior en ventana de 90 días y escribe solo la nueva", async () => {
  assert.equal(legacyStorageKey("danil.web.layout"), `${LEGACY_NAME}.web.layout`);
  assert.equal(legacyStorageKey(`${AUTH_STORAGE_PREFIX}session`), `${LEGACY_AUTH_STORAGE_PREFIX}session`);
  assert.equal(legacyStorageKey("otra.clave"), null);

  const map = new Map<string, string>();
  const sync = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
  const legacyLayout = legacyStorageKey(WEB_LAYOUT_KEY)!;
  map.set(legacyLayout, "mobile");

  assert.equal(readCompatStorage(sync, WEB_LAYOUT_KEY), "mobile");
  assert.equal(
    chosenWebLayout({ matchMedia: () => ({ matches: false }), sessionStorage: sync }),
    "mobile",
  );
  // Pasado RETIRE_AFTER deja de leer la llave anterior.
  assert.equal(readCompatStorage(sync, WEB_LAYOUT_KEY, new Date(Date.parse(RETIRE_AFTER) + 2 * DAY)), null);

  // Escribir guarda en la llave nueva y limpia la vieja.
  writeCompatStorage(sync, WEB_LAYOUT_KEY, "desktop");
  assert.equal(map.get(WEB_LAYOUT_KEY), "desktop");
  assert.equal(map.has(legacyLayout), false);
  assert.equal(readCompatStorage(sync, WEB_LAYOUT_KEY), "desktop");

  // Si existen ambas, la nueva tiene prioridad.
  map.set(legacyLayout, "mobile");
  assert.equal(readCompatStorage(sync, WEB_LAYOUT_KEY), "desktop");
  removeCompatStorage(sync, WEB_LAYOUT_KEY);
  assert.equal(map.has(WEB_LAYOUT_KEY), false);
  assert.equal(map.has(legacyLayout), false);

  // Variante asíncrona (usada en Móvil).
  const asyncMap = new Map<string, string>([[`${LEGACY_NAME}.theme`, "dark"]]);
  const asyncStore = {
    get: async (k: string) => asyncMap.get(k) ?? null,
    set: async (k: string, v: string) => { asyncMap.set(k, v); },
    remove: async (k: string) => { asyncMap.delete(k); },
  };
  assert.equal(await readCompatAsyncStorage(asyncStore, "danil.theme"), "dark");
  assert.equal(await readCompatAsyncStorage(asyncStore, "danil.theme", new Date(Date.parse(RETIRE_AFTER) + 2 * DAY)), null);
  await writeCompatAsyncStorage(asyncStore, "danil.theme", "light");
  assert.equal(asyncMap.get("danil.theme"), "light");
  assert.equal(asyncMap.has(`${LEGACY_NAME}.theme`), false);
  await removeCompatAsyncStorage(asyncStore, "danil.theme");
  assert.equal(asyncMap.size, 0);
});
