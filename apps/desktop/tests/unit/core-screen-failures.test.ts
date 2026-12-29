import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
// El catálogo primero: sin él `t()` devuelve la clave.
import "../helpers/catalog.ts";
import { asFailure } from "../../../../packages/ui/src/lib/failure.ts";
import { prosa } from "../../../../packages/ui/src/lib/prose.ts";

/**
 * El Navegador y la Terminal pintan el fallo del motor tal como llega (`asFailure(err)`). Antes lo
 * pasaban por `String(err)` y el objeto del motor salía como «[object Object]».
 */
const motor = (clave: string, detail: string) => ({ what: { clave }, detail });

test("un fallo del motor del navegador se lee como frase y conserva el detalle para reportarlo", () => {
  // Error típico de una VM cuando faltan las librerías compartidas de Chromium.
  const err = motor(
    "browser.error.spawn_failed",
    "chrome-headless-shell: error while loading shared libraries: libnspr4.so: cannot open shared object file",
  );
  const f = asFailure(err);
  const text = prosa(f.what);
  assert.equal(text, "El navegador no pudo arrancar en esta máquina.");
  assert.doesNotMatch(text, /object Object/);
  assert.match(f.detail, /libnspr4\.so/);
});

test("cada clave del motor de navegador y terminal tiene frase propia", () => {
  const registry = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../src-tauri/crates/engine-protocol/phrase-keys.json"), "utf8"),
  ) as { keys: string[] };
  const claves = registry.keys.filter((k) => k.startsWith("browser.error.") || k.startsWith("terminal.error."));
  assert.equal(claves.length, 18);
  for (const clave of claves) {
    const text = prosa(asFailure(motor(clave, "x")).what);
    assert.notEqual(text, clave, `${clave} sin frase`);
    assert.doesNotMatch(text, /object Object|common\.failure/);
  }
});

test("un objeto sin forma conocida nunca se pinta como [object Object]", () => {
  const text = prosa(asFailure({ message: { nested: true } }).what);
  assert.doesNotMatch(text, /object Object/);
});
