import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { createBrowserViewer, VIEWER_HEARTBEAT_MS } from "../../../../packages/features/browser/src/screens/browser-viewer.ts";

/** Un documento y un reloj de mentira: la vista se apaga al ocultarse y al salir, y late cada minuto visible. */
function harness(initial: "visible" | "hidden", hasSession = true) {
  const calls: { sessionId: string; active: boolean }[] = [];
  const target = new EventTarget();
  const doc = {
    visibilityState: initial as DocumentVisibilityState,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  };
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 1;
  let dispose = () => {};
  createRoot((d) => {
    dispose = d;
    createBrowserViewer(() => (hasSession ? ({ session_id: "brw_1" } as never) : null), {
      doc: doc as never,
      send: async (args) => {
        calls.push(args);
        return true;
      },
      every: (fn, ms) => {
        timers.set(next, { fn, ms });
        return next++;
      },
      stop: (h) => timers.delete(h as number),
    });
  });
  const setVisibility = (v: "visible" | "hidden") => {
    doc.visibilityState = v;
    target.dispatchEvent(new Event("visibilitychange"));
  };
  const tick = () => [...timers.values()].forEach((t) => t.fn());
  return { calls, timers, setVisibility, tick, dispose: () => dispose() };
}

test("visible: late cada minuto con active:true; al ocultarse, active:false y sin latido", () => {
  const h = harness("visible");
  assert.equal(h.timers.size, 1);
  assert.equal([...h.timers.values()][0].ms, VIEWER_HEARTBEAT_MS);
  h.tick();
  assert.deepEqual(h.calls, [{ sessionId: "brw_1", active: true }]);
  h.setVisibility("hidden");
  assert.deepEqual(h.calls.at(-1), { sessionId: "brw_1", active: false });
  assert.equal(h.timers.size, 0);
  h.setVisibility("visible");
  assert.deepEqual(h.calls.at(-1), { sessionId: "brw_1", active: true });
  assert.equal(h.timers.size, 1);
  h.dispose();
});

test("al salir de la pantalla: active:false, sin latido ni listener", () => {
  const h = harness("visible");
  h.dispose();
  assert.deepEqual(h.calls.at(-1), { sessionId: "brw_1", active: false });
  assert.equal(h.timers.size, 0);
  const before = h.calls.length;
  h.setVisibility("hidden");
  assert.equal(h.calls.length, before);
});

test("sin sesión no se llama al motor", () => {
  const h = harness("visible", false);
  h.tick();
  h.setVisibility("hidden");
  h.dispose();
  assert.deepEqual(h.calls, []);
});
