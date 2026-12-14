import { callEngine, type InvokeArgs } from "./client.ts";
import { isUnknownCommand } from "./support.ts";
import { errorCode } from "../../ui/src/lib/errorCode.ts";

export type CuaScope = "observe" | "act";

export type AppPolicyMode = "denylist_only" | "allowlist_only";

export type MachinePolicy = {
  version: number;
  default_mode: CuaScope;
  allow_act: boolean;
  app_mode: AppPolicyMode;
  allowed_apps: string[];
  blocked_apps: string[];
};

export type BuiltinBlockedApp = {
  id: string;
  category: string;
  act_only: boolean;
};

export type CuaPolicyView = {
  policy: MachinePolicy;
  builtin_blocked_apps: BuiltinBlockedApp[];
};

export type CuaSession = {
  task_id: string;
  scope: CuaScope;
  started_at: number;
  last_tool: string;
  last_activity_at: number;
};

export type CuaActorLockView = {
  session_scope: string;
  task_id: string;
  acquired_at: number;
  last_activity_at: number;
  in_flight_act: number;
  last_tool: string;
  ttl_secs: number;
};

export type CuaAuditOutcome = "allowed" | "blocked" | "error";

export type CuaAuditEntry = {
  seq: number;
  timestamp: number;
  task_id: string;
  scope: CuaScope;
  tool: string;
  target_app?: string | null;
  outcome: CuaAuditOutcome;
  error_code?: string | null;
  duration_ms: number;
};

export type CuaReadinessSummary = {
  ready: boolean;
  accessibility?: boolean | null;
  screen_recording?: boolean | null;
  screen_locked: boolean;
  secure_input: boolean;
};

export type CuaRuntimeState = {
  schema_version: number;
  session_scope: string;
  active_sessions: CuaSession[];
  daemon_running: boolean;
  revocation_epoch: number;
  actor_lock?: CuaActorLockView | null;
  last_audit_entry?: CuaAuditEntry | null;
  recent_audit?: CuaAuditEntry[];
  readiness_summary?: CuaReadinessSummary | null;
  policy?: MachinePolicy | null;
  kill_switch_shortcut?: string | null;
};

export type CuaTaskState = {
  task_id: string;
  enabled: boolean;
  effective_scope: CuaScope;
};

export type CuaReadinessCheck = {
  id: string;
  status: string;
  detail?: string | null;
  remediation?: string | null;
};

export type CuaPlatformCapabilities = {
  observe: boolean;
  act: boolean;
  secure_input_guard: boolean;
  screen_lock_guard: boolean;
  visible_window_guard: boolean;
  global_kill_switch: boolean;
};

export type DesktopSessionState = {
  screen_locked: boolean;
  on_console: boolean;
  secure_input: boolean;
};

export type SigningStatus = "developer_id" | "signed" | "adhoc" | "unsigned" | "unknown";

export type HelperIdentity = {
  binary_path: string;
  app_bundle_path?: string | null;
  bundle_id?: string | null;
  signing_status: SigningStatus;
  signing_identity?: string | null;
  team_id?: string | null;
  adhoc: boolean;
  duplicate_registrations: string[];
};

export type CuaPlatformReadiness = {
  platform: string;
  session_scope: string;
  ready: boolean;
  installed: boolean;
  capabilities: CuaPlatformCapabilities;
  checks: CuaReadinessCheck[];
  identity?: HelperIdentity | null;
  session_state: DesktopSessionState;
  reset_command?: string | null;
  restarted: boolean;
  restart_skipped?: string | null;
  accessibility?: boolean;
  screen_recording?: boolean;
};

export type IntegrationPluginId = "libreoffice" | "computer-use";

export type IntegrationStatus = {
  id: IntegrationPluginId | string;
  installed: boolean;
  installing: boolean;
  enabled: boolean;
  version: string | null;
  latest: string;
  update_available: boolean;
  bytes: number | null;
  supported: boolean;
};

export type IntegrationCatalog = {
  workspace: string;
  plugins: IntegrationStatus[];
};

export const CUA_ERROR_CODES = {
  notInstalled: "cua_not_installed",
  disabledOnMachine: "cua_disabled_on_machine",
  permissionDenied: "cua_permission_denied",
  screenLocked: "cua_screen_locked",
  secureInput: "cua_secure_input",
  actorBusy: "cua_actor_busy",
  stoppedByUser: "cua_stopped_by_user",
  appPolicyBlocked: "cua_app_policy_blocked",
  sensitiveAppBlocked: "cua_sensitive_app_blocked",
  policyInvalid: "cua_policy_invalid",
  toolNotAllowed: "cua_tool_not_allowed",
  argumentNotAllowed: "cua_argument_not_allowed",
  invalidTarget: "cua_invalid_target",
  taskIdRequired: "cua_task_id_required",
} as const;

export type CuaRpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "unsupported_engine"; command: string }
  | { ok: false; kind: "error"; error: unknown; code: string | null };

export type CuaRpcCaller = <T>(command: string, args?: InvokeArgs) => Promise<T>;

export const DEFAULT_MACHINE_POLICY: MachinePolicy = {
  version: 1,
  default_mode: "observe",
  allow_act: false,
  app_mode: "denylist_only",
  allowed_apps: [],
  blocked_apps: [],
};

function classifyError(command: string, error: unknown): CuaRpcResult<never> {
  if (isUnknownCommand(error)) {
    return { ok: false, kind: "unsupported_engine", command };
  }
  return { ok: false, kind: "error", error, code: errorCode(error) };
}

async function run<T>(command: string, exec: () => Promise<T>): Promise<CuaRpcResult<T>> {
  try {
    return { ok: true, value: await exec() };
  } catch (error) {
    return classifyError(command, error);
  }
}

export function cuaStatus(rpc: CuaRpcCaller = callEngine): Promise<CuaRpcResult<CuaRuntimeState>> {
  return run("cua_status", () => rpc<CuaRuntimeState>("cua_status", {}));
}

export function cuaStop(
  args: { taskId?: string; revokeDaemon?: boolean } = {},
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<CuaRuntimeState>> {
  const payload: Record<string, unknown> = {};
  if (args.taskId !== undefined) payload.taskId = args.taskId;
  if (args.revokeDaemon !== undefined) payload.revokeDaemon = args.revokeDaemon;
  return run("cua_stop", () => rpc<CuaRuntimeState>("cua_stop", payload));
}

export function cuaGetPolicy(rpc: CuaRpcCaller = callEngine): Promise<CuaRpcResult<CuaPolicyView>> {
  return run("cua_get_policy", () => rpc<CuaPolicyView>("cua_get_policy", {}));
}

export function cuaSetPolicy(
  policy: MachinePolicy,
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<CuaPolicyView>> {
  return run("cua_set_policy", () => rpc<CuaPolicyView>("cua_set_policy", { policy }));
}

export function cuaSetTaskEnabled(
  args: { workspace: string; taskId: string; enabled: boolean },
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<CuaTaskState>> {
  return run("cua_set_task_enabled", () =>
    rpc<CuaTaskState>("cua_set_task_enabled", {
      workspace: args.workspace,
      taskId: args.taskId,
      enabled: args.enabled,
    }),
  );
}

export function cuaCheckReadiness(
  args: { restartIfUnready?: boolean } = {},
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<CuaPlatformReadiness>> {
  const payload: Record<string, unknown> = {};
  if (args.restartIfUnready !== undefined) payload.restartIfUnready = args.restartIfUnready;
  return run("cua_check_readiness", () => rpc<CuaPlatformReadiness>("cua_check_readiness", payload));
}

export function listIntegrations(rpc: CuaRpcCaller = callEngine): Promise<CuaRpcResult<IntegrationCatalog>> {
  return run("list_integrations", () => rpc<IntegrationCatalog>("list_integrations", {}));
}

export function installIntegration(
  id: IntegrationPluginId,
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<void>> {
  return run("install_integration", () => rpc<void>("install_integration", { id }));
}

export function updateIntegration(
  id: IntegrationPluginId,
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<void>> {
  return run("update_integration", () => rpc<void>("update_integration", { id }));
}

export function uninstallIntegration(
  id: IntegrationPluginId,
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<void>> {
  return run("uninstall_integration", () => rpc<void>("uninstall_integration", { id }));
}

export function setIntegrationEnabled(
  args: { id: IntegrationPluginId; workspace: string; enabled: boolean },
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<void>> {
  return run("set_integration_enabled", () =>
    rpc<void>("set_integration_enabled", {
      id: args.id,
      workspace: args.workspace,
      enabled: args.enabled,
    }),
  );
}

export function checkIntegration(
  id: IntegrationPluginId,
  rpc: CuaRpcCaller = callEngine,
): Promise<CuaRpcResult<Record<string, unknown>>> {
  return run("check_integration", () => rpc<Record<string, unknown>>("check_integration", { id }));
}
