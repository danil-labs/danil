/**
 * Cuándo el chat del teléfono sigue el final (`src/lib/follow.ts`), con la regla
 * del hilo del escritorio: pegado abajo sigue, si subió no se mueve, y el botón
 * aparece y baja.
 *
 *   node --test apps/mobile/scripts/follow.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Follow, MARGIN, OPENED, SLOP, fromTop, jumped, measuredFollow, scrolled, shouldStick, showJump, unseen } from "../src/lib/follow.ts";

const VIEWPORT = 600;
/** Un scroll a `offset` con `content` de alto. */
const at = (state: Follow, offset: number, content: number, replies = 0) => scrolled(state, { offset, content, viewport: VIEWPORT }, replies);

test("tocar el botón baja y vuelve a seguir", () => {
  let s = at(at(OPENED, 1400, 2000, 1), 300, 2000, 1);
  s = jumped(s);
  assert.equal(shouldStick(s), true);
  assert.equal(showJump(s), false);
  assert.equal(unseen(s, 4), 0);
  // La bajada animada emite scrolls hacia abajo, aún lejos del final: no suelta.
  s = at(s, 700, 2000, 1);
  assert.equal(shouldStick(s), true);
  s = at(s, 1400, 2000, 1);
  assert.equal(s.near, true);
});

test("el redondeo al crecer no suelta; un arrastre lento sí", () => {
  // Abajo con 9629; crece a 10294 y el navegador mueve el scroll un píxel hacia arriba.
  let s = at(OPENED, 9029, 9629);
  s = at(s, 9028, 10294);
  assert.equal(shouldStick(s), true, "un píxel no es un gesto");
  // Antes de que baje, la persona arrastra despacio hacia arriba: un píxel por evento.
  for (let k = 2; k <= SLOP + 2; k++) s = at(s, 9029 - k, 10294);
  assert.equal(shouldStick(s), false, "los píxeles sueltos se suman");
});

test("en la lista invertida el final es el desplazamiento 0", () => {
  const metrics = { content: 2000, viewport: VIEWPORT };
  assert.equal(fromTop(0, metrics), 1400);
  assert.equal(scrolled(OPENED, { ...metrics, offset: fromTop(0, metrics) }, 0).near, true);
  assert.equal(scrolled(OPENED, { ...metrics, offset: fromTop(900, metrics) }, 0).near, false);
});

test("nativo mide el marco antes que el contenido: una lista larga no se da por abajo", () => {
  const closed: Follow = { ...OPENED, following: false, near: false };
  const framed = measuredFollow(closed, { offset: 0, content: 0, viewport: 400 }, 0);
  assert.equal(framed, closed, "con una sola medida no se decide nada");
  const long = measuredFollow(framed, { offset: 0, content: 3000, viewport: 400 }, 0);
  assert.equal(long.following, false, "crecer después no la lleva al final");
  assert.equal(measuredFollow(closed, { offset: 0, content: 300, viewport: 400 }, 0).following, true, "lo que cabe sí está en su final");
});
