import assert from "node:assert/strict";
import { test } from "node:test";
import { previewSignal } from "../../../../packages/features/code/src/model/preview-message.ts";

const own = {} as Window;
const other = {} as Window;
const frame = { contentWindow: own };
const closed = { type: "danil:preview-closed" };

test("la vista previa atiende los avisos de su propio marco", () => {
  assert.equal(previewSignal({ source: own, data: closed }, frame, null), "closed");
  assert.equal(previewSignal({ source: own, data: { type: "danil:preview-auth-required", tunnelId: "t1" } }, frame, "t1"), "auth-required");
});

test("otra página abierta no puede cerrar ni recargar la vista previa", () => {
  assert.equal(previewSignal({ source: other, data: closed }, frame, null), null);
  assert.equal(previewSignal({ source: null, data: closed }, frame, null), null);
  assert.equal(previewSignal({ source: own, data: closed }, undefined, null), null);
});

test("un aviso de otro túnel o con otra forma no hace nada", () => {
  assert.equal(previewSignal({ source: own, data: { ...closed, tunnelId: "t2" } }, frame, "t1"), null);
  for (const data of [null, "danil:preview-closed", {}, { type: 1 }]) assert.equal(previewSignal({ source: own, data }, frame, null), null);
});
