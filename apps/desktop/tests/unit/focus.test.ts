/**
 * Que un `focus()` automático no le quite el sitio a quien está escribiendo.
 * La guarda vive en `src/lib/focus.ts` y la usan los `focus()` que no nacen de
 * un gesto. El caso legítimo se comprueba en `scripts/guards/mount-frontend.mjs`.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const g = globalThis as unknown as Record<string, unknown>;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLInputElement = dom.window.HTMLInputElement;
g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;

const { atenderElCampo, enfocarSiNadieEscribe, escribiendoEnOtroSitio, pedirElCampo } =
  await import("../../src/lib/focus.ts");

const doc = dom.window.document;

function poner(html: string): HTMLElement {
  doc.body.innerHTML = html;
  return doc.body.firstElementChild as HTMLElement;
}

function par(html: string): [HTMLElement, HTMLElement] {
  doc.body.innerHTML = html;
  return [doc.body.children[0] as HTMLElement, doc.body.children[1] as HTMLElement];
}

test("reenfocar el campo que ya lo tiene sigue permitido", () => {
  const destino = poner("<textarea></textarea>");
  destino.focus();
  assert.equal(escribiendoEnOtroSitio(destino), false);
  enfocarSiNadieEscribe(destino);
  assert.equal(doc.activeElement, destino);
});

const _unTic = () => new Promise((listo) => setTimeout(listo));

test("uno de solo lectura lo deja pasar al que puede", () => {
  const [ajeno, campo] = par("<textarea></textarea><textarea></textarea>");
  const bajas = [
    atenderElCampo(() => false),
    atenderElCampo(() => (campo.focus(), true)),
  ];
  pedirElCampo();
  assert.equal(doc.activeElement, campo);
  assert.notEqual(doc.activeElement, ajeno);
  for (const baja of bajas) baja();
});

