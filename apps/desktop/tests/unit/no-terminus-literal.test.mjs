// El trinquete del nombre anterior (`scripts/guards/no-terminus-literal.mjs`): cuenta, excluye y solo deja bajar.
import assert from "node:assert/strict";
import test from "node:test";
import { win32 } from "node:path";
import { EXCLUDED, countLiteral, countTree, regressions, repoPath } from "../../scripts/guards/no-terminus-literal.mjs";

const OLD = ["t", "erminus"].join("");

test("cuenta el literal sin distinguir mayúsculas", () => {
  assert.equal(countLiteral(`${OLD} ${OLD.toUpperCase()} x_${OLD}_y`), 3);
  assert.equal(countLiteral("danil"), 0);
});

test("el módulo de compatibilidad, los lockfiles y los binarios no cuentan", () => {
  assert.ok(EXCLUDED.has("packages/ui/src/lib/legacyCompat.ts"));
  const files = { "packages/ui/src/lib/legacyCompat.ts": OLD.repeat(5), "pnpm-lock.yaml": OLD, "a.ts": `${OLD}\n${OLD}`, "b.png": `\0${OLD}`, "c.ts": "danil" };
  const counts = countTree([...Object.keys(files), "borrado.ts"], (path) => Buffer.from(files[path]), (path) => path in files);
  assert.deepEqual(counts, { "a.ts": 2 });
});

test("solo baja: subir en un archivo o traerlo en uno nuevo falla; bajar no", () => {
  const baseline = { "a.ts": 3, "b.ts": 1 };
  assert.deepEqual(regressions({ "a.ts": 3, "b.ts": 1 }, baseline), []);
  assert.deepEqual(regressions({ "a.ts": 2 }, baseline), []);
  assert.deepEqual(regressions({ "a.ts": 4, "b.ts": 1 }, baseline), [{ path: "a.ts", now: 4, before: 3 }]);
  assert.deepEqual(regressions({ "a.ts": 3, "c.ts": 1 }, baseline), [{ path: "c.ts", now: 1, before: 0 }]);
});

test("el árbol real no pasa de su baseline", async () => {
  const { readFileSync } = await import("node:fs");
  const baseline = JSON.parse(readFileSync(new URL("../../scripts/guards/no-terminus-literal-baseline.json", import.meta.url), "utf8"));
  assert.deepEqual(regressions(countTree(), baseline.files), []);
});

test("las exclusiones usan `/` como `git ls-files`, también con rutas de Windows", () => {
  assert.equal(repoPath("C:\\repo", "C:\\repo\\apps\\desktop\\scripts\\guards\\x.mjs", win32.relative), "apps/desktop/scripts/guards/x.mjs");
  for (const path of EXCLUDED.keys()) assert.ok(!path.includes("\\"), path);
  assert.ok(EXCLUDED.has("apps/desktop/scripts/guards/no-terminus-literal.mjs"));
  assert.ok(EXCLUDED.has("apps/desktop/scripts/guards/no-terminus-literal-baseline.json"));
});
