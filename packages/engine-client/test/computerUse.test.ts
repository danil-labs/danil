import assert from "node:assert/strict";
import test from "node:test";
import type { CuaPlatformReadiness, CuaPolicyView, CuaRuntimeState, CuaTaskState, IntegrationCatalog } from "../src/computerUse.ts";
import { CUA_ERROR_CODES, checkIntegration, cuaCheckReadiness, cuaGetPolicy, cuaSetPolicy, cuaSetTaskEnabled, cuaStatus, cuaStop, DEFAULT_MACHINE_POLICY, installIntegration, listIntegrations, setIntegrationEnabled, uninstallIntegration, updateIntegration } from "../src/computerUse.ts";

test("computerUse RPC wrappers serialize 1:1 with computer_use_control v1/v2 and integrations", async () => {
  const calls: Array<{ command: string; args?: unknown }> = [];

  const runtime: CuaRuntimeState = {
    schema_version: 2,
    session_scope: "local_gui",
    active_sessions: [
      { task_id: "t1", scope: "observe", started_at: 100, last_tool: "screenshot", last_activity_at: 105 },
    ],
    daemon_running: true,
    revocation_epoch: 3,
    actor_lock: null,
    last_audit_entry: null,
    recent_audit: [],
    readiness_summary: { ready: true, accessibility: true, screen_recording: true, screen_locked: false, secure_input: false },
    policy: DEFAULT_MACHINE_POLICY,
    kill_switch_shortcut: "Cmd+Shift+Esc",
  };

  const policyView: CuaPolicyView = {
    policy: {
      ...DEFAULT_MACHINE_POLICY,
      allow_act: true,
      default_mode: "act",
      app_mode: "allowlist_only",
      allowed_apps: ["com.apple.Safari"],
      blocked_apps: ["com.tinyspeck.slackmacgap"],
    },
    builtin_blocked_apps: [{ id: "com.apple.Passwords", category: "password_manager", act_only: false }],
  };

  const taskState: CuaTaskState = { task_id: "t1", enabled: true, effective_scope: "act" };

  const readiness: CuaPlatformReadiness = {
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
    checks: [
      { id: "helper_installed", status: "pass" },
      { id: "accessibility", status: "pass" },
      { id: "screen_recording", status: "pass" },
    ],
    identity: {
      binary_path: "/Applications/Danil Cua Machine Use.app/Contents/MacOS/cua-driver",
      app_bundle_path: "/Applications/Danil Cua Machine Use.app",
      bundle_id: "ai.danil.desktop.cua-machine-use",
      signing_status: "developer_id",
      signing_identity: "Developer ID Application: Software y Servicios Danil",
      team_id: "TEAM123456",
      adhoc: false,
      duplicate_registrations: [],
    },
    session_state: { screen_locked: false, on_console: true, secure_input: false },
    reset_command: null,
    restarted: false,
    restart_skipped: null,
    accessibility: true,
    screen_recording: true,
  };

  const catalog: IntegrationCatalog = {
    workspace: "ws-1",
    plugins: [
      {
        id: "computer-use",
        installed: true,
        installing: false,
        enabled: true,
        version: "0.32.0",
        latest: "0.32.0",
        update_available: false,
        bytes: 42_000_000,
        supported: true,
      },
    ],
  };

  const rpc = async <T,>(command: string, args?: unknown): Promise<T> => {
    calls.push({ command, args });
    switch (command) {
      case "cua_status":
      case "cua_stop":
        return runtime as T;
      case "cua_get_policy":
      case "cua_set_policy":
        return policyView as T;
      case "cua_set_task_enabled":
        return taskState as T;
      case "cua_check_readiness":
        return readiness as T;
      case "list_integrations":
        return catalog as T;
      case "check_integration":
        return { ready: true, id: "computer-use" } as T;
      default:
        return undefined as T;
    }
  };

  const st = await cuaStatus(rpc);
  assert.equal(st.ok, true);
  if (st.ok) assert.deepEqual(st.value, runtime);

  const stopped = await cuaStop({ taskId: "t1", revokeDaemon: true }, rpc);
  assert.equal(stopped.ok, true);

  const gp = await cuaGetPolicy(rpc);
  assert.equal(gp.ok, true);
  if (gp.ok) assert.equal(gp.value.builtin_blocked_apps[0].id, "com.apple.Passwords");

  const sp = await cuaSetPolicy(policyView.policy, rpc);
  assert.equal(sp.ok, true);

  const te = await cuaSetTaskEnabled({ workspace: "ws-1", taskId: "t1", enabled: true }, rpc);
  assert.equal(te.ok, true);
  if (te.ok) assert.deepEqual(te.value, taskState);

  const rd = await cuaCheckReadiness({ restartIfUnready: false }, rpc);
  assert.equal(rd.ok, true);
  if (rd.ok) assert.equal(rd.value.identity?.bundle_id, "ai.danil.desktop.cua-machine-use");

  assert.equal((await listIntegrations(rpc)).ok, true);
  assert.equal((await installIntegration("computer-use", rpc)).ok, true);
  assert.equal((await updateIntegration("computer-use", rpc)).ok, true);
  assert.equal((await uninstallIntegration("computer-use", rpc)).ok, true);
  assert.equal((await setIntegrationEnabled({ id: "computer-use", workspace: "ws-1", enabled: true }, rpc)).ok, true);
  assert.equal((await checkIntegration("computer-use", rpc)).ok, true);

  assert.deepEqual(
    calls.find((c) => c.command === "cua_stop"),
    { command: "cua_stop", args: { taskId: "t1", revokeDaemon: true } },
  );
  assert.deepEqual(
    calls.find((c) => c.command === "cua_set_task_enabled"),
    { command: "cua_set_task_enabled", args: { workspace: "ws-1", taskId: "t1", enabled: true } },
  );
  assert.deepEqual(
    calls.find((c) => c.command === "cua_check_readiness"),
    { command: "cua_check_readiness", args: { restartIfUnready: false } },
  );
});

test("degrades cleanly to unsupported_engine when an older engine does not know v2 commands (R-10)", async () => {
  const unknownByPhrase = async (): Promise<never> => {
    throw { what: { clave: "shell.service.command" }, detail: "command" };
  };
  const unknownByCode = async (): Promise<never> => {
    throw { code: "unknown_command", detail: "cua_get_policy" };
  };

  const res1 = await cuaGetPolicy(unknownByPhrase);
  assert.deepEqual(res1, { ok: false, kind: "unsupported_engine", command: "cua_get_policy" });

  const res2 = await cuaCheckReadiness({ restartIfUnready: true }, unknownByCode);
  assert.deepEqual(res2, { ok: false, kind: "unsupported_engine", command: "cua_check_readiness" });

  const res3 = await cuaSetTaskEnabled(
    { workspace: "ws-1", taskId: "t1", enabled: true },
    async () => {
      throw { detail: CUA_ERROR_CODES.notInstalled };
    },
  );
  assert.equal(res3.ok, false);
  if (!res3.ok && res3.kind === "error") {
    assert.equal(res3.code, CUA_ERROR_CODES.notInstalled);
  }
});
