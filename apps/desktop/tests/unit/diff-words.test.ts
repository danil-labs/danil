import assert from "node:assert/strict";
import test from "node:test";
import { filasDosPaneles, marcarLineas, parsearDiff, tramosCambiados, type Linea, type Tramo } from "../../../../packages/features/code/src/model/diff.ts";
import { saltoEntre } from "../../../../packages/features/code/src/model/diff.ts";

{
const trozos = (texto: string, tramos: Tramo[]) => tramos.map(([a, b]) => texto.slice(a, b));

test("una palabra añadida solo se marca del lado que la tiene", () => {
  const antes = "return a;";
  const despues = "return a + b;";
  const t = tramosCambiados(antes, despues);
  assert.ok(t);
  assert.deepEqual(t.antes, []);
  assert.deepEqual(trozos(despues, t.despues), [" + b"]);
});

test("un par casi sin nada en común no se marca", () => {
  assert.equal(tramosCambiados("import x from 'y';", "}"), null);
  assert.equal(tramosCambiados("", "algo"), null);
});

const PATCH = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,6 +1,6 @@
 uno
-const a = 1;
-const b = 2;
-const c = 3;
+const a = 10;
+const b = 20;
 dos
+nueva
 tres
`;

test("en dos paneles el lado corto lleva huecos y las filas no se descuadran", () => {
  const [archivo] = parsearDiff(PATCH);
  const lineas = archivo.hunks[0].lineas;
  const filas = filasDosPaneles(lineas).map((f) => [
    f.antes === null ? null : lineas[f.antes].texto,
    f.despues === null ? null : lineas[f.despues].texto,
  ]);
  assert.deepEqual(filas, [
    ["uno", "uno"],
    ["const a = 1;", "const a = 10;"],
    ["const b = 2;", "const b = 20;"],
    ["const c = 3;", null],
    ["dos", "dos"],
    [null, "nueva"],
    ["tres", "tres"],
  ]);
});

test("una añadida delante no desplaza a la línea que de verdad sustituye a la borrada", () => {
  const lineas: Linea[] = [
    { tipo: "del", texto: "export default function Home(): React.ReactElement {", vieja: 9, nueva: null },
    { tipo: "add", texto: "// cambio dumb sin sentido", vieja: null, nueva: 9 },
    { tipo: "add", texto: "export default function Home(): React.ReactElement  {", vieja: null, nueva: 10 },
  ];
  const tramos = marcarLineas(lineas);
  assert.ok(tramos[0].length > 0);
  assert.equal(tramos[1].length, 0);
  assert.ok(tramos[2].length > 0);
  assert.deepEqual(filasDosPaneles(lineas), [
    { antes: null, despues: 1 },
    { antes: 0, despues: 2 },
  ]);
});
}

// Merged from diff.test.ts
{
/**
 * **Lo que se prueba aquí es la numeración, no el parseo.** Un diff mal parseado
 * se ve raro y alguien lo arregla; un diff con los números corridos se ve
 * perfecto y manda a leer la línea equivocada del archivo, que es una revisión
 * que dice lo contrario de lo que pasó.
 */
const PATCH = `diff --git a/src/uno.ts b/src/uno.ts
index 1111111..2222222 100644
--- a/src/uno.ts
+++ b/src/uno.ts
@@ -10,4 +10,5 @@ export function uno() {
   const a = 1;
-  const b = 2;
+  const b = 3;
+  const c = 4;
   return a;
@@ -40,3 +41,3 @@ export function dos() {
   const d = 5;
-  return d;
+  return d + 1;
diff --git a/assets/logo.png b/assets/logo.png
new file mode 100644
index 0000000..3333333
Binary files /dev/null and b/assets/logo.png differ
diff --git a/viejo.txt b/viejo.txt
deleted file mode 100644
index 4444444..0000000
--- a/viejo.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-una
-dos
`;

test("el salto entre trozos es lo que git no mandó", () => {
  const [uno] = parsearDiff(PATCH);
  // El primero acaba en la 13 y el segundo empieza en la 41: 27 en medio.
  assert.equal(saltoEntre(uno.hunks[0], uno.hunks[1]), 27);
});

/**
 * Los cuatro casos que git produce y el patch no se parece a un diff normal.
 * Ninguno daba error: el archivo simplemente desaparecía de la revisión, o
 * llegaba con basura invisible dentro.
 */
test("un renombrado conserva de dónde venía y no finge tener cambios", () => {
  const [r] = parsearDiff(`diff --git a/viejo.ts b/nuevo.ts
similarity index 100%
rename from viejo.ts
rename to nuevo.ts
`);
  assert.equal(r.ruta, "nuevo.ts");
  assert.equal(r.desde, "viejo.ts");
  assert.equal(r.estado, "renombrado");
  assert.equal(r.hunks.length, 0);
});

}
