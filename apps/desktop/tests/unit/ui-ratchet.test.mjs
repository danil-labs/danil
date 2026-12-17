// El trinquete de UI (`scripts/guards/ui-ratchet.mjs`): qué caza, qué excluye y que solo deja bajar.
import assert from "node:assert/strict";
import test from "node:test";
import { buttonClassRestyles, compare, count, isExcluded, pressableLooksLikeButton, scaleMisses, scanFile, stripComments } from "../../scripts/guards/ui-ratchet.mjs";

// Los nombres de la paleta se arman en partes: Tailwind no debe ver la clase escrita en el repo.
const gray = ["neu", "tral-6", "00"].join("");
const ctx = { colors: new Set(["neutral-500", "surface"]), textSteps: new Map([[11, "caption"]]), constants: new Map() };
const metrics = (path, source) => count(scanFile(path, source, ctx));

test("los comentarios no cuentan y las líneas siguen cuadrando", () => {
  const source = '// #ff0000\nconst a = "#00ff00"; /* rgb(1 2 3) */\nconst url = "https://x.test/#abc";';
  const stripped = stripComments(source);
  assert.equal(stripped.split("\n").length, 3);
  assert.ok(!stripped.includes("#ff0000") && !stripped.includes("rgb(1"));
  assert.deepEqual(metrics("packages/a/src/x.ts", source), { "raw-color": 1 });
});

test("colores, radios, sombras, tamaños y espaciados a mano", () => {
  const source = `<div class="text-${gray} bg-[#fff] text-neutral-500 rounded-xl rounded-md rounded shadow-[0_0_1px_red] shadow-sm text-[13.5px] px-[7px] top-[var(--x)]" />`;
  assert.deepEqual(metrics("packages/a/src/x.tsx", source), {
    "raw-color": 1,
    "non-token-color-class": 2,
    "off-scale-radius": 2,
    "raw-shadow": 1,
    "raw-font-size": 1,
    "arbitrary-spacing": 1,
  });
});

test("las clases se buscan en cadenas: una variable `rounded` o un texto de JSX no son clases", () => {
  const source = 'const rounded = Math.round(1);\nconst shadow = rounded;\n<p>rounded</p>\n<div class={`rounded ${shadow}`} />';
  assert.deepEqual(metrics("packages/a/src/x.tsx", source), { "off-scale-radius": 1 });
});

test("Móvil cuenta radios y tamaños numéricos, no los tokens", () => {
  const source = "const s = StyleSheet.create({ a: { borderRadius: 10, fontSize: TEXT.body }, b: { borderRadius: RADIUS.md, fontSize: 13 } });";
  assert.deepEqual(metrics("apps/mobile/src/app/x.tsx", source), { "off-scale-radius": 1, "raw-font-size": 1 });
});

test("un Pressable con aspecto de botón cuenta; una fila no", () => {
  assert.ok(pressableLooksLikeButton("grid size-6 place-items-center rounded-sm hover:bg-surface-muted"));
  assert.ok(!pressableLooksLikeButton("flex w-full items-center gap-2 rounded-sm px-2 hover:bg-surface-muted"));
  assert.ok(!pressableLooksLikeButton("text-primary underline"));
  assert.ok(!pressableLooksLikeButton("rounded-sm focus-visible:outline-2"));
  const source = 'const ICONO = "grid size-6 rounded-sm";\n<Pressable class={ICONO} />\n<Pressable class="underline" />\n<button />';
  assert.deepEqual(metrics("packages/features/x/src/a.tsx", source), { "raw-button": 2 });
  assert.deepEqual(metrics("packages/ui/src/a.tsx", source), {});
});

test("un Button con el aspecto pisado cuenta; el layout no", () => {
  assert.ok(buttonClassRestyles("size-7 rounded-full"));
  assert.ok(buttonClassRestyles("min-h-11 px-5 text-lead"));
  assert.ok(!buttonClassRestyles("ml-auto w-full shrink-0"));
  assert.deepEqual(metrics("packages/features/x/src/a.tsx", '<Button class="ml-auto" />\n<Button class="h-8 px-3" />'), { "button-restyle": 1 });
});

test("un componente de feature con nombre de catálogo cuenta; en la biblioteca no", () => {
  const source = "export function PlanBanner() {}\nexport const MachineChip = () => null;\nexport function Row() {}";
  assert.deepEqual(metrics("packages/features/x/src/a.tsx", source), { "feature-component-name": 2 });
  assert.deepEqual(metrics("packages/ui/src/a.tsx", source), {});
});

test("un tamaño con escalón se escribe con el escalón", () => {
  assert.deepEqual(scaleMisses("packages/a/src/x.tsx", '<p class="text-[11px] text-[0.6875rem] text-[12.5px]" />', ctx.textSteps), [
    "packages/a/src/x.tsx:1: text-[11px] es text-caption",
    "packages/a/src/x.tsx:1: text-[0.6875rem] es text-caption",
  ]);
});

test("tokens, pruebas y catálogos de idioma quedan fuera", () => {
  assert.ok(isExcluded("packages/ui/src/styles/global.css"));
  assert.ok(isExcluded("packages/ui/test/x.test.ts"));
  assert.ok(isExcluded("packages/ui/src/locales/es.ts"));
  assert.ok(!isExcluded("packages/ui/src/Button.tsx"));
});

test("solo baja: subir o un archivo nuevo falla, y una línea base por encima pide --update", () => {
  const baseline = { "a.tsx": { "raw-color": 2 }, "b.tsx": { "raw-button": 1 } };
  assert.deepEqual(compare({ "a.tsx": { "raw-color": 2 }, "b.tsx": { "raw-button": 1 } }, baseline), { up: [], down: [] });
  assert.deepEqual(compare({ "a.tsx": { "raw-color": 3 }, "b.tsx": { "raw-button": 1 } }, baseline).up, [{ path: "a.tsx", metric: "raw-color", now: 3, before: 2 }]);
  assert.deepEqual(compare({ ...baseline, "c.tsx": { "raw-shadow": 1 } }, baseline).up, [{ path: "c.tsx", metric: "raw-shadow", now: 1, before: 0 }]);
  assert.deepEqual(compare({ "a.tsx": { "raw-color": 1 } }, baseline).down, [
    { path: "a.tsx", metric: "raw-color", now: 1, before: 2 },
    { path: "b.tsx", metric: "raw-button", now: 0, before: 1 },
  ]);
});
