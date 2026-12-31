import assert from "node:assert/strict";
import test from "node:test";
import { followWindowState } from "../../../../packages/ui/src/lib/windowActivity.ts";

function fakeWindow() {
  const page = Object.assign(new EventTarget(), {
    hidden: false,
    focused: true,
    hasFocus: () => page.focused,
    documentElement: { dataset: {} as DOMStringMap },
  });
  const view = new EventTarget();
  return { page, view, state: () => page.documentElement.dataset.windowState };
}

test("the state follows focus and visibility, and hidden wins over focus", () => {
  const { page, view, state } = fakeWindow();
  const stop = followWindowState(page, view);
  assert.equal(state(), "active");
  page.focused = false; view.dispatchEvent(new Event("blur"));
  assert.equal(state(), "unfocused");
  page.hidden = true; page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(state(), "hidden");
  page.hidden = false; page.focused = true; page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(state(), "active");
  stop();
  assert.equal(state(), undefined);
  page.hidden = true; page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(state(), undefined, "nothing listens after stopping");
});

test("focusing an iframe of the app blurs the window but keeps it active", () => {
  const { page, view, state } = fakeWindow();
  const stop = followWindowState(page, view);
  view.dispatchEvent(new Event("blur"));
  assert.equal(state(), "active");
  stop();
});
