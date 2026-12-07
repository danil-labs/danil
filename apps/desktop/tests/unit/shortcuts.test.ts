import assert from "node:assert/strict";
import { test } from "node:test";
import { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";
import { isMac, isWindows } from "../../../../packages/host/src/window.ts";
import { accionDeAtajo, ariaDeAtajo, textoDeAtajo } from "../../../../packages/ui/src/lib/shortcuts.ts";
import { JSDOM } from "jsdom";
import { trimNativeMenu } from "../../src/lib/contextMenu.ts";
import { releaseNotes } from "../../src/lib/releaseNotes.ts";
import { computeComposerLayout, type ComposerLayoutInput } from "../../../../packages/features/chat/src/model/composerLayout.ts";
import type { Project } from "../../src/lib/model.ts";
import { claveDeBorrador as draftKey, esProvisional as isProvisional, idProvisional as provisionalId, proyectoDeNuevaTarea as newTaskProject, tituloProvisional as provisionalTitle } from "../../src/lib/taskDraft.ts";
import { type UsageRecord } from "../../src/lib/usage.ts";

{
{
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
}

// Merged from context-menu.test.ts
{
const setup = (development: boolean) => {
  const { window } = new JSDOM(
    `<button id="row">Tarea</button><input id="field"><textarea id="area"></textarea><div contenteditable="true"><span id="rich">x</span></div><p id="text">Texto</p>`,
  );
  trimNativeMenu(window as unknown as Window, development);
  const open = (id: string) => {
    const event = new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    window.document.getElementById(id)!.dispatchEvent(event);
    return !event.defaultPrevented;
  };
  return { window, open };
};

test("the release window drops the native menu outside text fields", () => {
  const { open } = setup(false);
  assert.equal(open("row"), false, "a task row does not offer Reload");
  assert.equal(open("text"), false);
  assert.equal(open("field"), true, "an input keeps copy and paste");
  assert.equal(open("area"), true);
  assert.equal(open("rich"), true, "inside contenteditable too");
});

}

// Merged from release-notes.test.ts
{
const rawJson = { notes_by_locale: { es: "Nota", en: "Note" } };

test("it falls back to body when the language has no note", () => {
  assert.equal(releaseNotes({ body: "Body", rawJson }, "yua"), "Body");
  assert.equal(releaseNotes({ body: "Body", rawJson: { notes_by_locale: { en: "  " } } }, "en"), "Body");
  assert.equal(releaseNotes({ body: "Body", rawJson: {} }, "es"), "Body");
  assert.equal(releaseNotes({ rawJson: { notes_by_locale: null } }, "es"), "");
});
}

// Merged from composer-layout.test.ts
{
const idleBlank: ComposerLayoutInput = {
  messageCount: 0,
  conversation: "",
  unstarted: false,
  busy: false,
  stopping: false,
  loading: false,
  hasActivity: false,
  hasTerminal: false,
  hasMachineWait: false,
  hasHandoff: false,
};

test("returning to an idle blank after a cancelled pre-creation send cleanly restores the centered picker", () => {
  assert.deepEqual(computeComposerLayout({ ...idleBlank, busy: true, hasActivity: true }), {
    empty: false,
    centered: false,
    showProjectPicker: false,
  });
  assert.deepEqual(computeComposerLayout(idleBlank), {
    empty: true,
    centered: true,
    showProjectPicker: true,
  });
});
}

// Merged from new-task.test.ts
{
const _project: Project = {
  id: "alfa",
  name: "Alfa",
  node: null,
  sources: ["manuales", "api", "diseno"],
  working_directory: "/trabajo/alfa",
  created_at: 1,
  updated_at: 1,
  sessions: 1,
  kind: "folder",
};

test("el borrador separa proyectos y conserva la sesión elegida", () => {
  assert.equal(newTaskProject(undefined, "alfa"), "alfa");
  assert.equal(newTaskProject("beta", "alfa"), "beta");
  assert.equal(draftKey("sesion-vieja", "alfa"), "sesion-vieja");
  assert.equal(draftKey(null, "alfa"), "borrador:alfa");
  assert.notEqual(
    draftKey(null, "alfa"),
    draftKey(null, "beta"),
  );

});

test("el nombre provisional es la primera línea con algo del encargo", () => {
  assert.equal(provisionalTitle("  \n\n  arregla el cohete  \ny lo demás"), "arregla el cohete");
  assert.equal(provisionalTitle("una sola línea"), "una sola línea");
  assert.equal(provisionalTitle("   \n \t "), "");
  assert.equal(provisionalTitle(""), "");
});

// Ese id no viaja a ningún `invoke` ni se guarda: nombrar con él una tarea que
// Rust ya creó pediría una sesión que no existe.
test("el id provisional se distingue del que da Rust y no se repite", () => {
  const first = provisionalId();
  const second = provisionalId();
  assert.notEqual(first, second);
  assert.equal(isProvisional(first), true);
  assert.equal(isProvisional("ad38babb"), false);
  assert.equal(isProvisional(null), false);
  assert.equal(isProvisional(undefined), false);
});
}

// Merged from context-window.test.ts
{
/**
 * Que el medidor de contexto salga con lo que cada agente publica.
 */

const _turno = (extra: Partial<UsageRecord>): UsageRecord => ({
  schema: 1, at: 0, workspace: "", provider: "x", account: null, model: null, project: "p", session: "s",
  turn: 0, tokens: { input_uncached: 0, cache_read: 0, cache_write: 0, output: 0, reasoning: 0 },
  cost_usd: null, context_used: null, context_limit: null, context_source: null, raw: null, ...extra,
});

}
}

// Merged from command-input.test.ts
{

}
