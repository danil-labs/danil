import assert from "node:assert/strict";
import test from "node:test";
import { lenguasDisponibles, registrarCatalogo, sumarFrases, elegirLengua, t, type Manifiesto } from "../../src/lib/i18n.ts";

// Un código propio: el motor es un singleton de módulo y otras pruebas registran `es`, `en` y `yua`.
const manifiesto: Manifiesto = {
  contrato: 1, aporta: "lengua", gate: "ninguno", codigo: "zz", endonimo: "Zz",
  version: "0.0.0", formato: "es", direccion: "ltr",
};

test("sumarFrases merges in place: earlier keys survive and later parts win", () => {
  registrarCatalogo(manifiesto, { "a.uno": "uno" });
  sumarFrases("zz", { "a.dos": "dos", "a.tres": "viejo" }, { "a.tres": "nuevo" });
  sumarFrases("zz", { "a.cuatro": "cuatro" });
  elegirLengua("zz");
  assert.deepEqual(["a.uno", "a.dos", "a.tres", "a.cuatro"].map((k) => t(k)), ["uno", "dos", "nuevo", "cuatro"]);
});

test("sumarFrases normalizes the saltillo of strings and plural forms like registrarCatalogo", () => {
  registrarCatalogo(manifiesto, { "b.registrada": "ba'al" });
  sumarFrases("zz", { "b.sumada": "ba’al ba`al" }, { "b.plural": { one: "k'iin", other: "k‘iinoʻob" } });
  elegirLengua("zz");
  assert.equal(t("b.registrada"), "baʼal");
  assert.equal(t("b.sumada"), "baʼal baʼal");
  assert.equal(t("b.plural", { count: 1 }), "kʼiin");
  assert.equal(t("b.plural", { count: 2 }), "kʼiinoʼob");
});

test("sumarFrases does not touch the parts it receives nor an unregistered language", () => {
  registrarCatalogo(manifiesto, {});
  const parte = { "c.uno": "a'b" };
  sumarFrases("zz", parte);
  assert.deepEqual(parte, { "c.uno": "a'b" }, "the source JSON stays as imported");
  sumarFrases("no-registrada", { "c.dos": "x" });
  assert.ok(!lenguasDisponibles().some((m) => m.codigo === "no-registrada"));
  sumarFrases("zz");
  elegirLengua("zz");
  assert.equal(t("c.uno"), "aʼb");
});
