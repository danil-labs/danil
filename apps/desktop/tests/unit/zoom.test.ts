import assert from "node:assert/strict";
import test from "node:test";

import {
  clampZoom,
  offsetOnZoom,
  ZOOM_MAX,
  ZOOM_MIN,
} from "../../../../packages/ui/src/lib/zoom.ts";

test("el zoom no sale de sus topes", () => {
  assert.equal(clampZoom(0), ZOOM_MIN);
  assert.equal(clampZoom(1000), ZOOM_MAX);
  assert.equal(clampZoom(2), 2);
  assert.equal(clampZoom(Number.NaN), 1);
});

test("el punto bajo el cursor se queda quieto al acercar", () => {
  assert.deepEqual(offsetOnZoom({ x: 0, y: 0 }, { x: 10, y: -4 }, 1, 2), {
    x: -10,
    y: 4,
  });
});

test("bloquearAtajoDeEscala bloquea Ctrl/Cmd + y - en web sin alterar la escala y permite Ctrl+0", async () => {
  const store = new Map<string, string>();
  const styleVars = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    },
    document: {
      documentElement: {
        style: {
          setProperty: (k: string, v: string) => void styleVars.set(k, v),
          getPropertyValue: (k: string) => styleVars.get(k) ?? "",
        },
      },
    },
  });

  const { bloquearAtajoDeEscala, restablecerEscala } = await import(
    "../../../../packages/ui/src/lib/window-zoom.ts"
  );

  restablecerEscala();
  assert.equal(styleVars.get("--escala-ui"), "1");

  const makeEvent = (overrides: Partial<KeyboardEvent>) => {
    let prevented = false;
    const event = {
      key: "",
      code: "",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault: () => { prevented = true; },
      ...overrides,
    } as KeyboardEvent;
    return { event, wasPrevented: () => prevented };
  };

  for (const overrides of [
    { ctrlKey: true, key: "+" },
    { ctrlKey: true, key: "=" },
    { ctrlKey: true, key: "", code: "Equal" },
    { ctrlKey: true, key: "", code: "NumpadAdd" },
    { ctrlKey: true, key: "-" },
    { ctrlKey: true, key: "_" },
    { ctrlKey: true, key: "", code: "Minus" },
    { ctrlKey: true, key: "", code: "NumpadSubtract" },
    { metaKey: true, key: "=" },
    { metaKey: true, key: "-" },
  ]) {
    const { event, wasPrevented } = makeEvent(overrides);
    bloquearAtajoDeEscala(event);
    assert.equal(wasPrevented(), true, `Expected preventDefault for ${JSON.stringify(overrides)}`);
  }

  for (const overrides of [
    { ctrlKey: true, key: "0" },
    { key: "+" },
    { key: "-" },
    { ctrlKey: true, altKey: true, key: "=" },
    { ctrlKey: true, key: "=", defaultPrevented: true },
  ]) {
    const { event, wasPrevented } = makeEvent(overrides);
    bloquearAtajoDeEscala(event);
    assert.equal(wasPrevented(), false, `Did not expect preventDefault for ${JSON.stringify(overrides)}`);
  }

  assert.equal(styleVars.get("--escala-ui"), "1");
  assert.equal(store.size, 0);
});
