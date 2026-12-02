import assert from "node:assert/strict";
import { test } from "node:test";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { setFreeRouterHost } from "../../../../packages/features/settings/src/queries/free-router-session.ts";
import { createPlatformFreeRouterHydration } from "../../../../packages/shell/src/app/free-router-hydration.ts";

test("createPlatformFreeRouterHydration ignores machines updates that preserve the active machine id", async () => {
  const { createRoot, createSignal } = await import("solid-js");
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const listeners = new Map<string, Set<() => void>>();
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    writable: true,
    value: {
      visibilityState: "visible",
      addEventListener(type: string, fn: () => void) {
        let set = listeners.get(type);
        if (!set) listeners.set(type, (set = new Set()));
        set.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    },
  });

  let hydrateCalls = 0;
  setFreeRouterHost({
    edge: async () => ({ status: 503, body: null }),
    identity: async () => null,
    engine: () => async () => ({}),
  });
  setMachineRoute(async (command) => {
    if (command === "workspaces_startup") hydrateCalls += 1;
    return { active: null };
  });

  try {
    const [workspaceActivo] = createSignal<string | null>("ws_1");
    const [machines, setMachines] = createSignal<readonly { id: string; active?: boolean; on?: boolean }[]>([
      { id: "m1", active: true, on: true },
      { id: "m2", active: false, on: false },
    ]);

    await createRoot(async (dispose) => {
      try {
        createPlatformFreeRouterHydration({ workspaceActivo, machines });
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(hydrateCalls, 1);

        // Inventory refreshes returning new array references with same active machine id trigger 0 hydrations.
        setMachines([
          { id: "m1", active: true, on: true },
          { id: "m2", active: false, on: true },
        ]);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(hydrateCalls, 1);

        // Switching the active machine id triggers 1 hydration.
        setMachines([
          { id: "m1", active: false, on: true },
          { id: "m2", active: true, on: true },
        ]);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(hydrateCalls, 2);
      } finally {
        dispose();
      }
    });
    assert.equal(listeners.get("visibilitychange")?.size ?? 0, 0);
  } finally {
    setMachineRoute(null);
    setFreeRouterHost(null);
    if (prevDoc) Object.defineProperty(globalThis, "document", prevDoc);
    else delete (globalThis as { document?: unknown }).document;
  }
});
