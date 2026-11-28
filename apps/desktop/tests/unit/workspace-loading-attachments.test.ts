import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import { createWorkspaceStore } from "../../../../packages/features/workspace/src/index.ts";
import { createWorkspaceLoading } from "../../../../packages/features/chat/src/queries/workspace-loading.ts";

const startup = (active: string | null) => ({
  active,
  workspaces: active ? [{ id: active, context_root: null, default_permission_mode: null }] : [],
});

test("workspace loading turns on for uncached switches and clears when the same generation finishes", () => {
  createRoot((dispose) => {
    const store = createWorkspaceStore();
    const loading = createWorkspaceLoading(() => store.generation());
    assert.equal(loading.loadingWorkspace(), false);

    const t1 = store.beginTransition(startup("ws-a"));
    const gen1 = store.generation();
    store.activate(t1);
    loading.begin(false, "ws-a");
    assert.equal(loading.loadingWorkspace(), true);

    loading.finish(gen1);
    assert.equal(loading.loadingWorkspace(), false);

    store.dispose();
    dispose();
  });
});

test("workspace loading stays off for cached switches and null workspace", () => {
  createRoot((dispose) => {
    const store = createWorkspaceStore();
    const loading = createWorkspaceLoading(() => store.generation());

    loading.begin(true, "ws-cached");
    assert.equal(loading.loadingWorkspace(), false);

    loading.begin(false, null);
    assert.equal(loading.loadingWorkspace(), false);

    store.dispose();
    dispose();
  });
});

test("stale generation cannot clear loadingWorkspace of a newer workspace switch", () => {
  createRoot((dispose) => {
    const store = createWorkspaceStore();
    const loading = createWorkspaceLoading(() => store.generation());

    const t1 = store.beginTransition(startup("ws-1"));
    const gen1 = store.generation();
    store.activate(t1);
    loading.begin(false, "ws-1");
    assert.equal(loading.loadingWorkspace(), true);

    const t2 = store.beginTransition(startup("ws-2"));
    const gen2 = store.generation();
    store.activate(t2);
    loading.begin(false, "ws-2");
    assert.equal(loading.loadingWorkspace(), true);

    // Stale transition finishes first: must not clear loading for ws-2.
    loading.finish(gen1);
    assert.equal(loading.loadingWorkspace(), true);

    // Current transition finishes: clears loading.
    loading.finish(gen2);
    assert.equal(loading.loadingWorkspace(), false);

    store.dispose();
    dispose();
  });
});
