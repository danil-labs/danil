/**
 * El ancla de Safari (`src/lib/scrollAnchor.ts`): devuelve lo que se movió una sola
 * vez, aunque la lista vuelva a medir después.
 *
 *   node --test apps/mobile/scripts/scroll-anchor.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { restoreAnchor, scrollToEnd } from "../src/lib/scrollAnchor.ts";

/** Un hilo invertido: subir `scrollTop` baja lo que se ve. `pushed` es lo que creció por abajo. */
const thread = (scrollTop: number) => {
  const state = { pushed: 0 };
  const scroller = { scrollTop, contains: () => true } as unknown as Element;
  const element = { isConnected: true, getBoundingClientRect: () => ({ top: scroller.scrollTop - state.pushed }) } as unknown as Element;
  return { state, scroller, element };
};

test("un ancla que ya no está en el hilo no mueve nada", () => {
  const { scroller, element } = thread(500);
  restoreAnchor(scroller, { element: { ...element, isConnected: false } as Element, top: 900 });
  assert.equal(scroller.scrollTop, 500);
  restoreAnchor(scroller, null);
  assert.equal(scroller.scrollTop, 500);
});

test("a virtualized row can remount before the anchor is restored", () => {
  let row: Element | null = null;
  const scroller = { scrollTop: 500, contains: (candidate: Element) => candidate === row, querySelectorAll: () => row ? [row] : [] } as unknown as Element;
  const anchor = { element: { isConnected: false } as Element, top: -500, id: "chat-row:qa" };
  assert.equal(restoreAnchor(scroller, anchor, false), false);
  row = { id: "chat-row:qa", isConnected: true, getBoundingClientRect: () => ({ top: 300 - scroller.scrollTop }) } as unknown as Element;
  assert.equal(restoreAnchor(scroller, anchor, false), true);
  assert.equal(scroller.scrollTop, 800);
});

test("enviar baja al final aunque react-native-web haya cambiado el scrollTo del nodo", () => {
  const node = {
    scrollTop: 885,
    scrollHeight: 1583,
    // Como `ScrollView` de react-native-web: lee `y`, no `top`.
    scrollTo({ y }: { y?: number }) { node.scrollTop = y ?? 0; },
    scroll({ top }: { top: number }) { node.scrollTop = top; },
  };
  scrollToEnd(node as unknown as Element, true);
  assert.equal(node.scrollTop, 1583);
  node.scrollTop = 885;
  scrollToEnd(node as unknown as Element, false);
  assert.equal(node.scrollTop, 1583);
});
