import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import type { CuaPolicyView, CuaRuntimeState, CuaTaskState, IntegrationCatalog } from "../../../../packages/engine-client/src/computerUse.ts";
import type { HandoverState } from "../../../../packages/features/chat/src/model/handover.ts";
import type { ComposerComputerUse } from "../../../../packages/features/composer/src/queries/store.ts";
import { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";

function withNativeCapabilities<T>(fn: () => Promise<T>): Promise<T> {
  const prev = capabilities();
  setCapabilities({ ...prev, nativeWindow: true, computerUseNative: true });
  return fn().finally(() => setCapabilities(prev));
}
import { createComputerUseStore } from "../../../../packages/session/src/computer-use.ts";
import { createComputerUseShell } from "../../../../packages/shell/src/app/computer-use-shell.ts";

function makeReadyStore(options: {
  allowAct?: boolean;
  defaultMode?: "observe" | "act";
  failEnable?: boolean;
  calls?: Array<{ command: string; args?: unknown }>;
} = {}) {
  const allowAct = options.allowAct ?? true;
  const defaultMode = options.defaultMode ?? "observe";
  const calls = options.calls ?? [];
  const store = createComputerUseStore({
    isNative: () => true,
    readKillSwitch: async () => ({
      registered: true,
      shortcut: "Cmd+Shift+Esc",
      conflict: false,
      detail: null,
      supported: true,
    }),
    rpc: async <T>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      if (command === "cua_status") {
        const state: CuaRuntimeState = {
          schema_version: 2,
          session_scope: "local_gui",
          active_sessions: [],
          daemon_running: false,
          revocation_epoch: 1,
          recent_audit: [],
        };
        return state as T;
      }
      if (command === "cua_get_policy") {
        const view: CuaPolicyView = {
          policy: {
            schema_version: 1,
            allow_act: allowAct,
            default_mode: defaultMode,
            app_mode: "denylist_only",
            blocked_apps: [],
            allowed_apps: [],
          },
          builtin_blocked_apps: [],
        };
        return view as T;
      }
      if (command === "list_integrations") {
        const cat: IntegrationCatalog = {
          workspace: "ws_1",
          plugins: [
            {
              id: "computer-use",
              installed: true,
              enabled: true,
              supported: true,
              version: "1.0.0",
              update_available: false,
              installing: false,
            },
          ],
        };
        return cat as T;
      }
      if (command === "cua_set_task_enabled") {
        if (options.failEnable) {
          throw { code: "cua_policy_denied", message: "denied by policy" };
        }
        const taskState: CuaTaskState = {
          task_id: String(args?.taskId),
          enabled: Boolean(args?.enabled),
        };
        return taskState as T;
      }
      throw new Error(`unexpected ${command}`);
    },
  });
  return { store, calls };
}

test("CR-B1: loading task B never reverts live opt-in toggled on task A (both directions)", async () => {
  await withNativeCapabilities(async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot(async (dispose) => {
      try {
        const { store } = makeReadyStore();
        await store.refresh();

        const [traspasos, setTraspasos] = createSignal<Record<string, HandoverState>>({});
        const [modo, setModo] = createSignal("ediciones");
        const [draft, setDraft] = createSignal<ComposerComputerUse>("off");
        const stateA: HandoverState = { can: false, blocked: null, provider: "claude", computerUse: false };

        createComputerUseShell({
          workspaceActivo: () => "ws_1",
          modo,
          elegirModo: setModo,
          draftComputerUse: draft,
          chooseDraftComputerUse: setDraft,
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos,
          store,
          isNative: () => true,
        });

        // Load A (false) -> toggle A ON -> load B -> A stays true
        setTraspasos({ task_a: stateA });
        await Promise.resolve();
        assert.equal(store.isTaskEnabled("task_a"), false);

        await store.setTaskEnabled("ws_1", "task_a", true);
        assert.equal(store.isTaskEnabled("task_a"), true);

        const stateB: HandoverState = { can: false, blocked: null, provider: "claude", computerUse: false };
        setTraspasos((prev) => ({ ...prev, task_b: stateB }));
        await Promise.resolve();
        assert.equal(store.isTaskEnabled("task_a"), true);
        assert.equal(store.isTaskEnabled("task_b"), false);

        // Inverse: load C (true) -> toggle C OFF -> load D -> C stays false
        const stateC: HandoverState = { can: false, blocked: null, provider: "claude", computerUse: true };
        setTraspasos((prev) => ({ ...prev, task_c: stateC }));
        await Promise.resolve();
        assert.equal(store.isTaskEnabled("task_c"), true);

        await store.setTaskEnabled("ws_1", "task_c", false);
        assert.equal(store.isTaskEnabled("task_c"), false);

        const stateD: HandoverState = { can: false, blocked: null, provider: "claude", computerUse: false };
        setTraspasos((prev) => ({ ...prev, task_d: stateD }));
        await Promise.resolve();
        assert.equal(store.isTaskEnabled("task_c"), false);

        dispose();
        resolve();
      } catch (err) {
        dispose();
        reject(err);
      }
    });
  });
  });
});

test("CR-B2: draft opt-in pre-creates empty session and persists cua_set_task_enabled BEFORE send_message, clears only captured draft, and surfaces failure", async () => {
  await withNativeCapabilities(async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot(async (dispose) => {
      try {
        const order: string[] = [];
        const clearedKeys: string[] = [];
        const { store } = makeReadyStore({
          calls: [],
        });
        await store.refresh();

        const [workspace, setWorkspace] = createSignal<string | null>("ws_1");
        const [draft, setDraft] = createSignal<ComposerComputerUse>("observe");
        const [claveAbierta, setClaveAbierta] = createSignal("draft_A");

        const shell = createComputerUseShell({
          workspaceActivo: workspace,
          modo: () => "ediciones",
          elegirModo: () => {},
          draftComputerUse: draft,
          chooseDraftComputerUse: setDraft,
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos: () => ({}),
          claveAbierta,
          clearDraftComputerUseFor: (k) => clearedKeys.push(k),
          store,
          isNative: () => true,
          callEngine: async <T>(cmd: string) => {
            order.push(cmd);
            return { session: "sess_new_1", folder: "/tmp/proj" } as T;
          },
        });

        // Capture BEFORE any await; mutate global signals afterward (user switched draft/workspace!)
        const captured = shell.captureDraftForSend("draft_A");
        assert.deepEqual(captured, { enabled: true, workspace: "ws_1", claveBorrador: "draft_A" });
        setWorkspace("ws_other");
        setClaveAbierta("draft_B");
        setDraft("act");

        const sessionId = await shell.prepareDraftSession(captured!, {
          provider: "claude",
          project: "proj",
          title: "Hello",
          baseRef: null,
          agent: null,
        });
        assert.equal(sessionId, "sess_new_1");
        assert.deepEqual(order, ["create_empty_session"]);
        assert.equal(store.isTaskEnabled("sess_new_1"), true);
        // Only draft_A cleared; active draft_B untouched
        assert.deepEqual(clearedKeys, ["draft_A"]);
        assert.equal(draft(), "act");

        // Failure case: setTaskEnabled fails -> throws visibly so send aborts without silent failure
        const failing = makeReadyStore({ failEnable: true });
        await failing.store.refresh();
        const failingShell = createComputerUseShell({
          workspaceActivo: () => "ws_1",
          modo: () => "ediciones",
          elegirModo: () => {},
          draftComputerUse: () => "observe",
          chooseDraftComputerUse: () => {},
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos: () => ({}),
          store: failing.store,
          isNative: () => true,
          callEngine: async <T>() => ({ session: "sess_fail" }) as T,
        });
        const capFail = failingShell.captureDraftForSend("draft_X");
        await assert.rejects(
          () =>
            failingShell.prepareDraftSession(capFail!, {
              provider: "claude",
              project: "proj",
              title: "Hello",
              baseRef: null,
              agent: null,
            }),
          /cua_policy_denied/,
        );

        dispose();
        resolve();
      } catch (err) {
        dispose();
        reject(err);
      }
    });
  });
  });
});

test("CR-B3: onToggle from off respects policy.default_mode (observe vs act)", async () => {
  await withNativeCapabilities(async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot(async (dispose) => {
      try {
        // Case 1: allow_act: true, default_mode: "observe" -> toggle from off picks "observe"
        const obs = makeReadyStore({ allowAct: true, defaultMode: "observe" });
        await obs.store.refresh();
        const [draft1, setDraft1] = createSignal<ComposerComputerUse>("off");
        const [modo1, setModo1] = createSignal("ediciones");
        const shell1 = createComputerUseShell({
          workspaceActivo: () => "ws_1",
          modo: modo1,
          elegirModo: setModo1,
          draftComputerUse: draft1,
          chooseDraftComputerUse: setDraft1,
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos: () => ({}),
          store: obs.store,
          isNative: () => true,
        });
        const ctrl1 = shell1.controlFor(null);
        assert.equal(ctrl1.kind, "ready");
        ctrl1.onToggle();
        assert.equal(draft1(), "observe");
        assert.equal(modo1(), "ediciones");

        // Case 2: allow_act: true, default_mode: "act" -> toggle from off picks "act"
        const act = makeReadyStore({ allowAct: true, defaultMode: "act" });
        await act.store.refresh();
        const [draft2, setDraft2] = createSignal<ComposerComputerUse>("off");
        const [modo2, setModo2] = createSignal("ediciones");
        const shell2 = createComputerUseShell({
          workspaceActivo: () => "ws_1",
          modo: modo2,
          elegirModo: setModo2,
          draftComputerUse: draft2,
          chooseDraftComputerUse: setDraft2,
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos: () => ({}),
          store: act.store,
          isNative: () => true,
        });
        const ctrl2 = shell2.controlFor(null);
        assert.equal(ctrl2.kind, "ready");
        ctrl2.onToggle();
        assert.equal(draft2(), "act");
        assert.equal(modo2(), "auto");

        dispose();
        resolve();
      } catch (err) {
        dispose();
        reject(err);
      }
    });
  });
  });
});

test("CR-B4: split/inline panels use their own mode/onMode without mutating the main panel", async () => {
  await withNativeCapabilities(async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot(async (dispose) => {
      try {
        const { store } = makeReadyStore({ allowAct: true, defaultMode: "observe" });
        await store.refresh();
        await store.setTaskEnabled("ws_1", "task_main", true);
        await store.setTaskEnabled("ws_1", "task_split", true);

        const [mainMode, setMainMode] = createSignal("ediciones");
        const [splitMode, setSplitMode] = createSignal("auto");

        const shell = createComputerUseShell({
          workspaceActivo: () => "ws_1",
          modo: mainMode,
          elegirModo: setMainMode,
          draftComputerUse: () => "off",
          chooseDraftComputerUse: () => {},
          saveDraftConfiguration: () => {},
          openComputerUseSettings: () => {},
          isRemoteTask: () => false,
          draftMachine: () => null,
          traspasos: () => ({}),
          store,
          isNative: () => true,
        });

        const ctrlMain = shell.controlFor("task_main", { mode: mainMode, onMode: setMainMode });
        const ctrlSplit = shell.controlFor("task_split", { mode: splitMode, onMode: setSplitMode });
        assert.equal(ctrlMain.kind, "ready");
        assert.equal(ctrlSplit.kind, "ready");
        assert.equal(ctrlMain.mode, "observe");
        assert.equal(ctrlSplit.mode, "act");

        // Changing split panel to observe must NOT touch mainMode
        ctrlSplit.onSelectMode("observe");
        assert.equal(splitMode(), "ediciones");
        assert.equal(mainMode(), "ediciones");

        // Changing split panel to act must NOT touch mainMode
        ctrlSplit.onSelectMode("act");
        assert.equal(splitMode(), "auto");
        assert.equal(mainMode(), "ediciones");

        dispose();
        resolve();
      } catch (err) {
        dispose();
        reject(err);
      }
    });
  });
  });
});
