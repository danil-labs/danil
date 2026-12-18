import assert from "node:assert/strict";
import test from "node:test";
import { carpetaFaltanteEnDisco } from "../src/lib/model.ts";
import { carpetaFaltanteEnDisco as fromIndex } from "../src/index.ts";

test("carpetaFaltanteEnDisco distingue carpetas locales faltantes de existentes, motores viejos y remotas no materializadas", () => {
  assert.equal(fromIndex, carpetaFaltanteEnDisco, "packages/ui/src/index.ts reexporta el mismo helper");

  assert.equal(
    carpetaFaltanteEnDisco({ path_exists: true }),
    false,
    "carpeta existente en disco no es faltante",
  );
  assert.equal(
    carpetaFaltanteEnDisco({ path_exists: undefined }),
    false,
    "motor anterior sin path_exists se trata como existente (retrocompatible)",
  );
  assert.equal(
    carpetaFaltanteEnDisco({}),
    false,
    "objeto sin path_exists ni materialized se trata como existente",
  );
  assert.equal(
    carpetaFaltanteEnDisco({ path_exists: false }),
    true,
    "carpeta local con path_exists=false es faltante",
  );
  assert.equal(
    carpetaFaltanteEnDisco({ path_exists: false, materialized: true }),
    true,
    "carpeta local materializada con path_exists=false es faltante",
  );
  assert.equal(
    carpetaFaltanteEnDisco({ path_exists: false, materialized: false }),
    false,
    "proyecto de cuenta aún no clonado (materialized=false) no es carpeta rota",
  );
  assert.equal(
    carpetaFaltanteEnDisco({ materialized: false }),
    false,
    "proyecto no materializado sin path_exists no es carpeta rota",
  );
  assert.equal(carpetaFaltanteEnDisco(null), false);
  assert.equal(carpetaFaltanteEnDisco(undefined), false);
});
