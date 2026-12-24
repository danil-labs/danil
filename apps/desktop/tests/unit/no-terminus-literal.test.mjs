// El trinquete de los nombres anteriores (`scripts/guards/no-terminus-literal.mjs`): cuenta `terminus` y `seldon`, excluye y solo deja bajar.
import assert from "node:assert/strict";
import test from "node:test";
import { win32 } from "node:path";
import {
  EXCLUDED,
  countLiteral,
  countSeldon,
  countSeldonTree,
  countTree,
  regressions,
  repoPath,
} from "../../scripts/guards/no-terminus-literal.mjs";

const OLD = ["t", "erminus"].join("");
const OLD_ENGINE = ["s", "eldon"].join("");

test("cuenta ambos literales por separado sin distinguir mayúsculas", () => {
  assert.equal(countLiteral(`${OLD} ${OLD.toUpperCase()} x_${OLD}_y ${OLD_ENGINE}`), 3);
  assert.equal(countLiteral("danil"), 0);
  assert.equal(countSeldon(`${OLD_ENGINE} ${OLD_ENGINE.toUpperCase()} x_${OLD_ENGINE}_y ${OLD}`), 3);
  assert.equal(countSeldon("danil-engine"), 0);
});

test("el módulo de compatibilidad, los lockfiles y los binarios no cuentan", () => {
  assert.ok(EXCLUDED.has("packages/ui/src/lib/legacyCompat.ts"));
  const files = {
    "packages/ui/src/lib/legacyCompat.ts": `${OLD.repeat(5)} ${OLD_ENGINE.repeat(2)}`,
    "pnpm-lock.yaml": `${OLD} ${OLD_ENGINE}`,
    "a.ts": `${OLD}\n${OLD}\n${OLD_ENGINE}`,
    "b.png": `\0${OLD}${OLD_ENGINE}`,
    "c.ts": "danil",
  };
  const all = [...Object.keys(files), "borrado.ts"];
  const read = (path) => Buffer.from(files[path]);
  const exists = (path) => path in files;
  assert.deepEqual(countTree(all, read, exists), { "a.ts": 2 });
  assert.deepEqual(countSeldonTree(all, read, exists), { "a.ts": 1 });
});

test("solo baja: subir en un archivo o traerlo en uno nuevo falla; bajar no", () => {
  const baseline = { "a.ts": 3, "b.ts": 1 };
  assert.deepEqual(regressions({ "a.ts": 3, "b.ts": 1 }, baseline), []);
  assert.deepEqual(regressions({ "a.ts": 2 }, baseline), []);
  assert.deepEqual(regressions({ "a.ts": 4, "b.ts": 1 }, baseline), [{ path: "a.ts", now: 4, before: 3 }]);
  assert.deepEqual(regressions({ "a.ts": 3, "c.ts": 1 }, baseline), [{ path: "c.ts", now: 1, before: 0 }]);
});

test("el árbol real no pasa de su baseline (terminus ni seldon)", async () => {
  const { readFileSync } = await import("node:fs");
  const baseline = JSON.parse(readFileSync(new URL("../../scripts/guards/no-terminus-literal-baseline.json", import.meta.url), "utf8"));
  assert.ok(baseline.seldon && typeof baseline.seldon.total === "number" && baseline.seldon.files, "falta sección seldon en el baseline");
  assert.deepEqual(regressions(countTree(), baseline.files), []);
  assert.deepEqual(regressions(countSeldonTree(), baseline.seldon.files), []);
});

test("las exclusiones usan `/` como `git ls-files`, también con rutas de Windows", () => {
  assert.equal(repoPath("C:\\repo", "C:\\repo\\apps\\desktop\\scripts\\guards\\x.mjs", win32.relative), "apps/desktop/scripts/guards/x.mjs");
  for (const path of EXCLUDED.keys()) assert.ok(!path.includes("\\"), path);
  assert.ok(EXCLUDED.has("apps/desktop/scripts/guards/no-terminus-literal.mjs"));
  assert.ok(EXCLUDED.has("apps/desktop/scripts/guards/no-terminus-literal-baseline.json"));
});
