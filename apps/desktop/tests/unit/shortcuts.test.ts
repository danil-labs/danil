import assert from "node:assert/strict";
import { test } from "node:test";
import { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";
import { isMac, isWindows } from "../../../../packages/host/src/window.ts";
import { accionDeAtajo, ariaDeAtajo, textoDeAtajo } from "../../../../packages/ui/src/lib/shortcuts.ts";

function withMockNavigator<T>(mock: Record<string, unknown>, run: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: mock,
    configurable: true,
    writable: true,
  });
  try {
    return run();
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
}

function keyEvent(init: {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.code ?? "",
    metaKey: Boolean(init.metaKey),
    ctrlKey: Boolean(init.ctrlKey),
    altKey: Boolean(init.altKey),
    shiftKey: Boolean(init.shiftKey),
    defaultPrevented: false,
  } as KeyboardEvent;
}

test("isMac and isWindows prioritize userAgentData.platform then platform then userAgent", () => {
  const cases = [
    { nav: { userAgentData: { platform: "macOS" }, platform: "Win32", userAgent: "Windows" }, mac: true, win: false },
    { nav: { userAgentData: { platform: "Windows" }, platform: "MacIntel", userAgent: "Mac OS X" }, mac: false, win: true },
    { nav: { userAgentData: { platform: "Linux" }, platform: "Linux x86_64", userAgent: "Mozilla/5.0" }, mac: false, win: false },
    { nav: { platform: "MacIntel", userAgent: "Mozilla/5.0" }, mac: true, win: false },
    { nav: { platform: "Win32", userAgent: "Mozilla/5.0" }, mac: false, win: true },
    { nav: { platform: "Darwin", userAgent: "Mozilla/5.0" }, mac: true, win: false },
    { nav: { platform: "iPhone", userAgent: "iPhone OS like Mac OS X" }, mac: false, win: false },
  ];

  for (const item of cases) {
    withMockNavigator(item.nav, () => {
      assert.equal(isMac(), item.mac, `isMac mismatch for ${JSON.stringify(item.nav)}`);
      assert.equal(isWindows(), item.win, `isWindows mismatch for ${JSON.stringify(item.nav)}`);
    });
  }
});

test("textoDeAtajo and ariaDeAtajo use browser-safe newTask shortcut on web and Ctrl+T/Cmd+T on native Desk", () => {
  const prevCaps = capabilities();
  try {
    setCapabilities({ ...prevCaps, nativeWindow: false });
    withMockNavigator({ userAgentData: { platform: "macOS" } }, () => {
      assert.equal(textoDeAtajo("newTask"), "⇧⌘O");
      assert.equal(ariaDeAtajo("newTask"), "Meta+Shift+O");
    });
    withMockNavigator({ userAgentData: { platform: "Linux" } }, () => {
      assert.equal(textoDeAtajo("newTask"), "Ctrl+Shift+O");
      assert.equal(ariaDeAtajo("newTask"), "Control+Shift+O");
    });

    setCapabilities({ ...prevCaps, nativeWindow: true });
    withMockNavigator({ userAgentData: { platform: "macOS" } }, () => {
      assert.equal(textoDeAtajo("newTask"), "⌘T");
      assert.equal(ariaDeAtajo("newTask"), "Meta+T");
    });
    withMockNavigator({ userAgentData: { platform: "Windows" } }, () => {
      assert.equal(textoDeAtajo("newTask"), "Ctrl+T");
      assert.equal(ariaDeAtajo("newTask"), "Control+T");
    });
  } finally {
    setCapabilities(prevCaps);
  }
});

test("accionDeAtajo matches Ctrl/Cmd+Shift+O and Ctrl/Cmd+T for newTask", () => {
  assert.equal(accionDeAtajo(keyEvent({ key: "O", code: "KeyO", ctrlKey: true, shiftKey: true })), "newTask");
  assert.equal(accionDeAtajo(keyEvent({ key: "o", code: "KeyO", metaKey: true, shiftKey: true })), "newTask");
  assert.equal(accionDeAtajo(keyEvent({ key: "t", code: "KeyT", metaKey: true })), "newTask");
  assert.equal(accionDeAtajo(keyEvent({ key: "t", code: "KeyT", ctrlKey: true })), "newTask");
  assert.equal(accionDeAtajo(keyEvent({ key: "o", code: "KeyO", ctrlKey: true, shiftKey: true, altKey: true })), null);
  assert.equal(accionDeAtajo(keyEvent({ key: "k", code: "KeyK", ctrlKey: true })), "search");
  assert.equal(accionDeAtajo(keyEvent({ key: "b", code: "KeyB", ctrlKey: true })), "sidebar");
  assert.equal(accionDeAtajo(keyEvent({ key: "b", code: "KeyB", metaKey: true, altKey: true })), "workTree");
});
