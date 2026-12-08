import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const { base64De: toBase64, copyText, imagenPegada: pastedImage } = await import("../../../../packages/host/src/clipboard.ts");
const { capabilities, setCapabilities } = await import("../../../../packages/host/src/platform.ts");
const { elegirLengua: chooseLanguage, registrarCatalogo: registerCatalog } = await import("../../src/lib/i18n.ts");

const repoRoot = resolve(import.meta.dirname, "../..");
const readJson = (path: string) => JSON.parse(readFileSync(resolve(repoRoot, path), "utf8"));
registerCatalog(readJson("src/locales/es/manifiesto.json"), readJson("src/locales/es/common.json"));
chooseLanguage("es");

type FakeItem = { kind: string; type: string; getAsFile: () => unknown };

const clipboard = (items: FakeItem[]) =>
  ({ items }) as unknown as Parameters<typeof pastedImage>[0];

const file = (type: string) => ({ type, nombre: "falso" });

test("Entre texto y una imagen se queda con la imagen", () => {
  const png = file("image/png");
  const mixed = clipboard([
    { kind: "string", type: "text/html", getAsFile: () => null },
    { kind: "file", type: "image/png", getAsFile: () => png },
  ]);
  assert.equal(pastedImage(mixed), png);
});

test("Un lector que falla rechaza con la clave del catálogo", async () => {
  class BrokenReader {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() {
      this.onerror?.();
    }
  }
  const previous = globalThis.FileReader;
  globalThis.FileReader = BrokenReader as never;
  try {
    await assert.rejects(toBase64({} as never), (e: unknown) => {
      assert.deepEqual(e, {
        what: { clave: "chat.attachments.paste_unreadable" },
        detail: "",
      });
      return true;
    });
  } finally {
    globalThis.FileReader = previous;
  }
});

test("En Web copia directo con navigator.clipboard sin await import previo", async () => {
  const prevCaps = capabilities();
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let calledSync = false;
  let written = "";
  setCapabilities({ ...prevCaps, nativeWindow: false });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText(text: string) {
          calledSync = true;
          written = text;
          return Promise.resolve();
        },
      },
    },
  });
  try {
    const pending = copyText("hola web");
    assert.equal(calledSync, true, "writeText debe invocarse en el mismo turno del clic para conservar user activation");
    await pending;
    assert.equal(written, "hola web");
  } finally {
    setCapabilities(prevCaps);
    if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

const _ipc = (respond: (cmd: string, args: unknown) => unknown) => {
  const previous = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: unknown) => respond(cmd, args),
      transformCallback: (f: unknown) => f,
    },
  };
  return () => {
    (globalThis as Record<string, unknown>).window = previous;
  };
};

