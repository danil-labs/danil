import assert from "node:assert/strict";
import test from "node:test";
import { RELAY_RETURN_COOLDOWN_MS, type ReturnTarget, watchRelayReturn } from "../../../../packages/shell/src/web/relay-return.ts";

/** Una ventana mínima: sus eventos y los de su documento, y cuántos oyentes quedan. */
function page() {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  let listeners = 0;
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    target.addEventListener = (...args: Parameters<EventTarget["addEventListener"]>) => { listeners++; add(...args); };
    target.removeEventListener = (...args: Parameters<EventTarget["removeEventListener"]>) => { listeners--; remove(...args); };
  }
  const target = Object.assign(window, { document }) as unknown as ReturnTarget;
  return { target, document, window, listeners: () => listeners };
}

test("returning to the page kicks the relay sockets once per cooldown, for visibilitychange, online and focus together", () => {
  const { target, document, window } = page();
  let now = 0;
  let kicks = 0;
  let focuses = 0;
  const stop = watchRelayReturn({ kick: () => kicks++, pause() {}, close() {} }, { target, now: () => now, onFocus: () => focuses++ });
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("online"));
  assert.equal(kicks, 1, "one kick for the burst");
  assert.equal(focuses, 1, "the window's own focus work still runs on every focus");
  now += RELAY_RETURN_COOLDOWN_MS;
  window.dispatchEvent(new Event("online"));
  assert.equal(kicks, 2, "after the cooldown, the next return kicks again");
  stop();
});

test("a hidden page does not kick, and stopping removes every listener", () => {
  const { target, document, window, listeners } = page();
  let kicks = 0;
  const stop = watchRelayReturn({ kick: () => kicks++, pause() {}, close() {} }, { target, now: () => 0 });
  document.visibilityState = "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("online"));
  assert.equal(kicks, 0);
  assert.ok(listeners() > 0);
  stop();
  assert.equal(listeners(), 0);
  document.visibilityState = "visible";
  window.dispatchEvent(new Event("focus"));
  assert.equal(kicks, 0);
});

/** Un `pagehide` o `pageshow`; `persisted`: la página entra al bfcache o vuelve de él. */
const transition = (name: string, persisted: boolean) => Object.assign(new Event(name), { persisted });

test("bfcache: pagehide persisted pauses the sockets, pageshow persisted kicks them and rereads; unloading closes them", () => {
  const { target, window } = page();
  const calls: string[] = [];
  const stop = watchRelayReturn({ kick: () => calls.push("kick"), pause: () => calls.push("pause"), close: () => calls.push("close") }, { target, now: () => 0, onRestore: () => calls.push("restore") });
  window.dispatchEvent(transition("pagehide", true));
  window.dispatchEvent(transition("pageshow", true));
  window.dispatchEvent(transition("pageshow", false));
  window.dispatchEvent(transition("pagehide", false));
  assert.deepEqual(calls, ["pause", "kick", "restore", "close"]);
  stop();
});
