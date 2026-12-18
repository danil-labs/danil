import assert from "node:assert/strict";
import test from "node:test";
import { createRoot } from "solid-js";
import {
  DEFAULT_MACHINE_POLICY,
  type CuaPlatformReadiness,
  type CuaPolicyView,
  type CuaRuntimeState,
  type IntegrationCatalog,
  type MachinePolicy,
} from "../../../../packages/engine-client/src/computerUse.ts";
import { createComputerUseStore } from "../../../../packages/session/src/computer-use.ts";
import { hasNativeComputerUse } from "../../../../packages/host/src/computerUse.ts";
import { capabilities, setCapabilities } from "../../../../packages/host/src/platform.ts";
import {
  applyObserveOnlyToggle,
  looksLikeInternalBinaryPath,
  missingMacPermissions,
} from "../../../../packages/features/settings/src/model/computer-use-port.ts";

test("computer-use store manages state, D-2A policy, actor lock, killswitch conflict and never touches localStorage", async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let storageWrites = 0;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        storageWrites++;
        throw new Error("domain state must never be written to localStorage");
      },
      removeItem: () => {
        storageWrites++;
      },
    },
  });

  try {
    await createRoot(async (dispose) => {
      let currentPolicy: MachinePolicy = { ...DEFAULT_MACHINE_POLICY };
      const catalog: IntegrationCatalog = {
        workspace: "ws-local",
        plugins: [
          {
            id: "computer-use",
            installed: true,
            installing: false,
            enabled: true,
            version: "0.32.0",
            latest: "0.32.0",
            update_available: false,
            bytes: 35_000_000,
            supported: true,
          },
        ],
      };

      const baseRuntime: CuaRuntimeState = {
        schema_version: 2,
        session_scope: "local_gui",
        active_sessions: [],
        daemon_running: false,
        revocation_epoch: 0,
        actor_lock: null,
        last_audit_entry: null,
        recent_audit: [],
      };

      const store = createComputerUseStore({
        isNative: () => true,
        readKillSwitch: async () => ({
          registered: false,
          shortcut: "Cmd+Shift+Esc",
          conflict: true,
          detail: "hotkey already taken",
          supported: true,
        }),
        openPrivacyPane: async () => true,
        rpc: async <T,>(command: string, args?: unknown): Promise<T> => {
          if (command === "cua_status") return baseRuntime as T;
          if (command === "cua_get_policy") {
            const view: CuaPolicyView = {
              policy: currentPolicy,
              builtin_blocked_apps: [{ id: "com.apple.Passwords", category: "password_manager", act_only: false }],
            };
            return view as T;
          }
          if (command === "cua_set_policy") {
            currentPolicy = (args as { policy: MachinePolicy }).policy;
            const view: CuaPolicyView = {
              policy: currentPolicy,
              builtin_blocked_apps: [{ id: "com.apple.Passwords", category: "password_manager", act_only: false }],
            };
            return view as T;
          }
          if (command === "cua_set_task_enabled") {
            const { taskId, enabled } = args as { taskId: string; enabled: boolean };
            return {
              task_id: taskId,
              enabled,
              effective_scope: currentPolicy.allow_act ? "act" : "observe",
            } as T;
          }
          if (command === "cua_stop") {
            return { ...baseRuntime, revocation_epoch: 1 } as T;
          }
          if (command === "list_integrations") return catalog as T;
          return undefined as T;
        },
      });

      await store.refresh();
      assert.equal(store.engineSupport(), "supported");
      assert.equal(store.installed(), true);
      assert.equal(store.enabledOnMachine(), true);
      assert.equal(store.effectiveCeiling(), "act");
      assert.equal(store.killSwitch()?.conflict, true);
      assert.equal(store.killSwitch()?.registered, false);

      // Update D-2A policy to observe-only + allowlist mode, then back to act.
      const observeSaved = await store.savePolicy({
        version: 1,
        default_mode: "observe",
        allow_act: false,
        app_mode: "allowlist_only",
        allowed_apps: ["com.apple.Safari"],
        blocked_apps: ["Slack"],
      });
      assert.equal(observeSaved, true);
      assert.equal(store.effectiveCeiling(), "observe");
      assert.deepEqual(store.policyView()?.policy.allowed_apps, ["com.apple.Safari"]);

      const saved = await store.savePolicy({
        version: 1,
        default_mode: "act",
        allow_act: true,
        app_mode: "allowlist_only",
        allowed_apps: ["com.apple.Safari"],
        blocked_apps: ["Slack"],
      });
      assert.equal(saved, true);
      assert.equal(store.effectiveCeiling(), "act");
      assert.deepEqual(store.policyView()?.policy.allowed_apps, ["com.apple.Safari"]);

      // Per-task opt-in & sync from load_session.
      assert.equal(store.isTaskEnabled("task-a"), false);
      assert.equal(await store.setTaskEnabled("ws-local", "task-a", true), true);
      assert.equal(store.isTaskEnabled("task-a"), true);
      store.syncTaskSession("task-b", true);
      assert.equal(store.isTaskEnabled("task-b"), true);

      // Live cua_state_changed updates active sessions, actor lock, and appends audit entry.
      store.applyRuntimeEvent({
        ...baseRuntime,
        active_sessions: [
          { task_id: "task-b", scope: "act", started_at: 1000, last_tool: "click", last_activity_at: 1001 },
        ],
        daemon_running: true,
        actor_lock: {
          session_scope: "local_gui",
          task_id: "task-b",
          acquired_at: 1000,
          last_activity_at: 1001,
          in_flight_act: 1,
          last_tool: "click",
          ttl_secs: 30,
        },
        last_audit_entry: {
          seq: 1,
          timestamp: 1001,
          task_id: "task-b",
          scope: "act",
          tool: "click",
          target_app: "Safari",
          outcome: "allowed",
          error_code: null,
          duration_ms: 14,
        },
        recent_audit: [],
      });

      assert.equal(store.isActive(), true);
      assert.equal(store.lockedByTask("task-a")?.task_id, "task-b");
      assert.equal(store.lockedByTask("task-b"), null);
      assert.equal(store.recentAudit().length, 1);
      assert.equal(store.recentAudit()[0].target_app, "Safari");

      // Kill switch fired clears active sessions immediately.
      store.applyKillSwitchFired({ shortcut: "Cmd+Shift+Esc", stopped: true, source: "shortcut" });
      assert.equal(store.isActive(), false);
      assert.equal(store.actorLock(), null);

      assert.equal(storageWrites, 0, "domain state must never write to localStorage");
      dispose();
    });
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("computer-use store degrades cleanly on older engines without v2 commands", async () => {
  await createRoot(async (dispose) => {
    const store = createComputerUseStore({
      isNative: () => true,
      readKillSwitch: async () => ({
        registered: false,
        shortcut: "",
        conflict: false,
        detail: null,
        supported: false,
      }),
      rpc: async <T,>(command: string): Promise<T> => {
        if (command === "list_integrations") return { workspace: "ws-1", plugins: [] } as T;
        throw { what: { clave: "shell.service.command" }, detail: "command" };
      },
    });
    await store.refresh();
    assert.equal(store.engineSupport(), "unsupported_engine");
    assert.equal(store.error(), null);
    dispose();
  });
});

test("hasNativeComputerUse is false when nativeWindow is false (Danil Web / Mobile)", () => {
  const prev = capabilities();
  try {
    setCapabilities({ ...prev, nativeWindow: false, computerUseNative: false });
    assert.equal(hasNativeComputerUse(), false);
    setCapabilities({ ...prev, nativeWindow: false, computerUseNative: true });
    assert.equal(hasNativeComputerUse(), false);
    setCapabilities({ ...prev, nativeWindow: true, computerUseNative: true });
    assert.equal(hasNativeComputerUse(), true);
  } finally {
    setCapabilities(prev);
  }
});

test("Sec-B1 & CR-B5: failed kill switch keeps active sessions and surfaces visible error; workspace guard sets error", async () => {
  await new Promise<void>((resolve, reject) => {
    createRoot(async (dispose) => {
      try {
        let statusShouldFail = false;
        const store = createComputerUseStore({
          isNative: () => true,
          readKillSwitch: async () => ({
            registered: true,
            shortcut: "Cmd+Shift+Esc",
            conflict: false,
            detail: null,
            supported: true,
          }),
          rpc: async <T>(command: string) => {
            if (command === "cua_status") {
              if (statusShouldFail) throw { code: "cua_status_failed", message: "status down" };
              return {
                schema_version: 2,
                session_scope: "local_gui",
                active_sessions: [
                  { task_id: "t1", scope: "act", started_at: 1, last_tool: "click", last_activity_at: 2 },
                ],
                daemon_running: true,
                revocation_epoch: 1,
                recent_audit: [],
              } as T;
            }
            if (command === "cua_get_policy") {
              return {
                policy: {
                  schema_version: 1,
                  allow_act: true,
                  default_mode: "observe",
                  app_mode: "denylist_only",
                  blocked_apps: [],
                  allowed_apps: [],
                },
                builtin_blocked_apps: [],
              } as T;
            }
            if (command === "list_integrations") {
              return { workspace: "", plugins: [] } as T;
            }
            throw new Error(`unexpected ${command}`);
          },
        });

        await store.refresh();
        assert.equal(store.activeSessions().length, 1);

        // Sec-B1: stopped === false must NOT wipe active_sessions and must surface an error
        store.applyKillSwitchFired({
          shortcut: "Cmd+Shift+Esc",
          stopped: false,
          source: "shortcut",
          error: "timeout",
        });
        assert.equal(store.activeSessions().length, 1);
        assert.equal(store.error(), "timeout");
        assert.equal(store.errorCode(), "cua_killswitch_failed");

        // Sec-B4: startup status push updates killSwitch immediately
        store.setKillSwitch({
          registered: false,
          shortcut: "Cmd+Shift+Esc",
          conflict: true,
          detail: "taken",
          supported: true,
        });
        assert.equal(store.killSwitch()?.conflict, true);

        // CR-B5: setMachineEnabled without workspace sets a clear error
        const ok = await store.setMachineEnabled(true, null);
        assert.equal(ok, false);
        assert.equal(store.errorCode(), "cua_workspace_required");

        // CR-B5: refresh must NOT wipe error if statusRes fails even when policyRes succeeds
        store.clearError();
        statusShouldFail = true;
        await store.refresh();
        assert.equal(store.errorCode(), "cua_status_failed");

        dispose();
        resolve();
      } catch (err) {
        dispose();
        reject(err);
      }
    });
  });
});

test("Sec-B5: looksLikeInternalBinaryPath rejects absolute, relative, tilde and executable paths while allowing bundle IDs and .app names", () => {
  assert.equal(looksLikeInternalBinaryPath("/Applications/Safari.app/Contents/MacOS/Safari"), true);
  assert.equal(looksLikeInternalBinaryPath("~/bin/helper"), true);
  assert.equal(looksLikeInternalBinaryPath("relative/path/app"), true);
  assert.equal(looksLikeInternalBinaryPath("C:\\Program Files\\App\\app.exe"), true);
  assert.equal(looksLikeInternalBinaryPath("script.sh"), true);
  assert.equal(looksLikeInternalBinaryPath("runner.py"), true);
  assert.equal(looksLikeInternalBinaryPath("launch.command"), true);
  assert.equal(looksLikeInternalBinaryPath("com.apple.Safari"), false);
  assert.equal(looksLikeInternalBinaryPath("Safari.app"), false);
  assert.equal(looksLikeInternalBinaryPath("1Password"), false);
});

test("single-gesture enable installs and activates helper in one toggle, and fails cleanly if install fails", async () => {
  await createRoot(async (dispose) => {
    const calls: string[] = [];
    let installed = false;
    let enabled = false;
    let failInstall = false;

    const store = createComputerUseStore({
      isNative: () => true,
      readKillSwitch: async () => ({
        registered: true,
        shortcut: "Cmd+Shift+Esc",
        conflict: false,
        detail: null,
        supported: true,
      }),
      rpc: async <T,>(command: string, args?: unknown): Promise<T> => {
        calls.push(command);
        if (command === "list_integrations") {
          return {
            workspace: "ws-local",
            plugins: [
              {
                id: "computer-use",
                installed,
                installing: false,
                enabled,
                version: installed ? "0.32.0" : null,
                latest: "0.32.0",
                update_available: false,
                bytes: 35_000_000,
                supported: true,
              },
            ],
          } as T;
        }
        if (command === "install_integration") {
          if (failInstall) throw { code: "download_failed", message: "network" };
          installed = true;
          return undefined as T;
        }
        if (command === "set_integration_enabled") {
          enabled = Boolean((args as { enabled: boolean }).enabled);
          return undefined as T;
        }
        if (command === "cua_status") {
          return {
            schema_version: 2,
            session_scope: "local_gui",
            active_sessions: [],
            daemon_running: false,
            revocation_epoch: 0,
            recent_audit: [],
          } as T;
        }
        if (command === "cua_get_policy") {
          return { policy: { ...DEFAULT_MACHINE_POLICY }, builtin_blocked_apps: [] } as T;
        }
        if (command === "cua_check_readiness") {
          return {
            platform: "macos",
            session_scope: "local_gui",
            ready: true,
            installed: true,
            capabilities: {
              observe: true,
              act: true,
              secure_input_guard: true,
              screen_lock_guard: true,
              visible_window_guard: true,
              global_kill_switch: true,
            },
            checks: [],
            session_state: { screen_locked: false, on_console: true, secure_input: false },
            restarted: false,
            accessibility: true,
            screen_recording: true,
          } as T;
        }
        return undefined as T;
      },
    });

    await store.refresh();
    assert.equal(store.installed(), false);
    assert.equal(store.enabledOnMachine(), false);

    // Failed install must NOT call set_integration_enabled.
    failInstall = true;
    calls.length = 0;
    assert.equal(await store.setMachineEnabled(true, "ws-local"), false);
    assert.deepEqual(calls, ["install_integration"]);
    assert.equal(store.errorCode(), "download_failed");

    // Successful single-gesture toggle installs, enables, and checks readiness.
    failInstall = false;
    calls.length = 0;
    assert.equal(await store.setMachineEnabled(true, "ws-local"), true);
    assert.equal(calls[0], "install_integration");
    assert.equal(calls[1], "set_integration_enabled");
    assert.ok(calls.includes("cua_check_readiness"));
    assert.equal(store.installed(), true);
    assert.equal(store.enabledOnMachine(), true);

    // Turning off does not reinstall.
    calls.length = 0;
    assert.equal(await store.setMachineEnabled(false, "ws-local"), true);
    assert.equal(calls[0], "set_integration_enabled");
    assert.ok(!calls.includes("install_integration"));
    assert.equal(store.enabledOnMachine(), false);

    dispose();
  });
});

test("applyObserveOnlyToggle preserves blocked_apps/allowed_apps and guards against null policyView", () => {
  assert.equal(DEFAULT_MACHINE_POLICY.allow_act, true);
  assert.equal(DEFAULT_MACHINE_POLICY.default_mode, "act");
  assert.equal(applyObserveOnlyToggle(null, true), null);

  const view: CuaPolicyView = {
    policy: {
      version: 1,
      default_mode: "act",
      allow_act: true,
      app_mode: "denylist_only",
      allowed_apps: ["com.apple.Safari"],
      blocked_apps: ["com.tinyspeck.slackmacgap"],
    },
    builtin_blocked_apps: [],
  };

  const observeOnly = applyObserveOnlyToggle(view, true);
  assert.deepEqual(observeOnly, {
    ...view.policy,
    allow_act: false,
    default_mode: "observe",
  });

  const backToAct = applyObserveOnlyToggle({ ...view, policy: observeOnly! }, false);
  assert.deepEqual(backToAct, {
    ...view.policy,
    allow_act: true,
    default_mode: "act",
  });
});

test("missingMacPermissions hides permissions when disabled or both granted, and surfaces only missing ones", () => {
  const baseReadiness: CuaPlatformReadiness = {
    platform: "macos",
    session_scope: "local_gui",
    ready: true,
    installed: true,
    capabilities: {
      observe: true,
      act: true,
      secure_input_guard: true,
      screen_lock_guard: true,
      visible_window_guard: true,
      global_kill_switch: true,
    },
    checks: [],
    session_state: { screen_locked: false, on_console: true, secure_input: false },
    restarted: false,
    accessibility: true,
    screen_recording: true,
  };

  // Both granted -> hidden in General.
  assert.equal(missingMacPermissions(true, baseReadiness).anyMissing, false);

  // Disabled -> hidden even if permissions are missing.
  assert.equal(
    missingMacPermissions(false, { ...baseReadiness, ready: false, accessibility: false, screen_recording: false })
      .anyMissing,
    false,
  );

  // Only screen recording missing.
  const srOnly = missingMacPermissions(true, {
    ...baseReadiness,
    ready: false,
    screen_recording: false,
    accessibility: true,
  });
  assert.equal(srOnly.anyMissing, true);
  assert.equal(srOnly.screenRecordingMissing, true);
  assert.equal(srOnly.accessibilityMissing, false);

  // Only accessibility missing.
  const axOnly = missingMacPermissions(true, {
    ...baseReadiness,
    ready: false,
    screen_recording: true,
    accessibility: false,
  });
  assert.equal(axOnly.anyMissing, true);
  assert.equal(axOnly.screenRecordingMissing, false);
  assert.equal(axOnly.accessibilityMissing, true);
});
