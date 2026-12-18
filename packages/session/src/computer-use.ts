import { batch, createMemo, createRoot, createSignal } from "solid-js";
import type { CuaActorLockView, CuaAuditEntry, CuaPlatformReadiness, CuaPolicyView, CuaRpcCaller, CuaRpcResult, CuaRuntimeState, CuaScope, CuaSession, IntegrationStatus, MachinePolicy } from "../../engine-client/src/computerUse.ts";
import { checkIntegration, cuaCheckReadiness, cuaGetPolicy, cuaSetPolicy, cuaSetTaskEnabled, cuaStatus, cuaStop, installIntegration, listIntegrations, setIntegrationEnabled, uninstallIntegration, updateIntegration } from "../../engine-client/src/computerUse.ts";
import { hasNativeComputerUse, type KillSwitchFiredEvent, type KillSwitchStatus, killSwitchStatus, type MacPrivacyPane, openMacPrivacyPane } from "../../host/src/computerUse.ts";

export type CuaEngineSupport = "unknown" | "supported" | "unsupported_engine";

export type CuaBusyState = {
  refresh: boolean;
  install: boolean;
  policy: boolean;
  readiness: boolean;
  stop: boolean;
  toggle: boolean;
};

export type ComputerUseStoreDeps = {
  rpc?: CuaRpcCaller;
  isNative?: () => boolean;
  readKillSwitch?: () => Promise<KillSwitchStatus>;
  openPrivacyPane?: (pane: MacPrivacyPane) => Promise<boolean>;
};

const MAX_RECENT_AUDIT = 50;

function mergeAuditEntries(
  previous: readonly CuaAuditEntry[] | undefined,
  incoming: CuaRuntimeState,
): CuaAuditEntry[] {
  if (incoming.recent_audit && incoming.recent_audit.length > 0) {
    return incoming.recent_audit.slice(-MAX_RECENT_AUDIT);
  }
  const base = previous ? [...previous] : [];
  const last = incoming.last_audit_entry;
  if (last && !base.some((entry) => entry.seq === last.seq)) {
    base.push(last);
    if (base.length > MAX_RECENT_AUDIT) {
      base.splice(0, base.length - MAX_RECENT_AUDIT);
    }
  }
  return base;
}

function mergeRuntimeState(
  previous: CuaRuntimeState | null,
  incoming: CuaRuntimeState,
): CuaRuntimeState {
  return {
    ...incoming,
    recent_audit: mergeAuditEntries(previous?.recent_audit, incoming),
    policy: incoming.policy ?? previous?.policy ?? null,
    kill_switch_shortcut: incoming.kill_switch_shortcut ?? previous?.kill_switch_shortcut ?? null,
  };
}

function errorMessageOf(error: unknown, code: string | null): string {
  if (code) return code;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "cua_operation_failed";
}

export function createComputerUseStore(deps: ComputerUseStoreDeps = {}) {
  const rpc = deps.rpc;
  const isNative = deps.isNative ?? hasNativeComputerUse;
  const readKillSwitch = deps.readKillSwitch ?? killSwitchStatus;
  const openPane = deps.openPrivacyPane ?? openMacPrivacyPane;

  const [engineSupport, setEngineSupport] = createSignal<CuaEngineSupport>("unknown");
  const [runtime, setRuntime] = createSignal<CuaRuntimeState | null>(null);
  const [policyView, setPolicyView] = createSignal<CuaPolicyView | null>(null);
  const [integration, setIntegration] = createSignal<IntegrationStatus | null>(null);
  const [workspaceId, setWorkspaceId] = createSignal<string | null>(null);
  const [readiness, setReadiness] = createSignal<CuaPlatformReadiness | null>(null);
  const [killSwitch, setKillSwitch] = createSignal<KillSwitchStatus | null>(null);
  const [lastKillSwitchEvent, setLastKillSwitchEvent] = createSignal<KillSwitchFiredEvent | null>(null);
  const [taskOptIn, setTaskOptIn] = createSignal<Record<string, boolean>>({});
  const [busy, setBusy] = createSignal<CuaBusyState>({
    refresh: false,
    install: false,
    policy: false,
    readiness: false,
    stop: false,
    toggle: false,
  });
  const [error, setError] = createSignal<string | null>(null);
  const [lastErrorCode, setLastErrorCode] = createSignal<string | null>(null);

  const setBusyFlag = (key: keyof CuaBusyState, value: boolean) =>
    setBusy((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));

  const recordFailure = <T>(res: CuaRpcResult<T>): boolean => {
    if (res.ok) return false;
    if (res.kind === "unsupported_engine") {
      setEngineSupport("unsupported_engine");
      return true;
    }
    setLastErrorCode(res.code);
    setError(errorMessageOf(res.error, res.code));
    return true;
  };

  const installed = createMemo(() => Boolean(integration()?.installed));
  const enabledOnMachine = createMemo(() => Boolean(integration()?.installed && integration()?.enabled));
  const activeSessions = createMemo<CuaSession[]>(() => runtime()?.active_sessions ?? []);
  const isActive = createMemo(() => activeSessions().length > 0);
  const actorLock = createMemo<CuaActorLockView | null>(() => runtime()?.actor_lock ?? null);
  const recentAudit = createMemo<CuaAuditEntry[]>(() => runtime()?.recent_audit ?? []);
  const effectiveCeiling = createMemo<CuaScope>(() => (policyView()?.policy.allow_act ? "act" : "observe"));

  function lockedByTask(taskId: string | null | undefined): CuaActorLockView | null {
    const lock = actorLock();
    if (!lock) return null;
    if (taskId && lock.task_id === taskId) return null;
    return lock;
  }

  function isTaskEnabled(taskId: string | null | undefined): boolean {
    if (!taskId) return false;
    return Boolean(taskOptIn()[taskId]);
  }

  function syncTaskSession(taskId: string, computerUse: boolean | undefined) {
    const enabled = Boolean(computerUse);
    setTaskOptIn((prev) => (prev[taskId] === enabled ? prev : { ...prev, [taskId]: enabled }));
  }

  function applyRuntimeEvent(state: CuaRuntimeState) {
    batch(() => {
      if (engineSupport() === "unknown") setEngineSupport("supported");
      setRuntime((prev) => mergeRuntimeState(prev, state));
      if (state.policy) {
        setPolicyView((prev) => (prev ? { ...prev, policy: state.policy! } : prev));
      }
    });
  }

  function applyKillSwitchFired(event: KillSwitchFiredEvent) {
    batch(() => {
      setLastKillSwitchEvent(event);
      if (event.stopped) {
        setRuntime((prev) =>
          prev ? { ...prev, active_sessions: [], actor_lock: null, daemon_running: false } : prev,
        );
        setError(null);
        setLastErrorCode(null);
      } else {
        const detail = event.error?.trim() || "cua_killswitch_failed";
        setLastErrorCode("cua_killswitch_failed");
        setError(detail);
      }
    });
    void refresh({ includeReadiness: false });
  }

  function updateKillSwitch(status: KillSwitchStatus) {
    setKillSwitch(status);
  }

  async function refresh(options: { includeReadiness?: boolean } = {}): Promise<void> {
    if (!isNative()) return;
    setBusyFlag("refresh", true);
    try {
      const [statusRes, policyRes, catalogRes, ks] = await Promise.all([
        cuaStatus(rpc),
        cuaGetPolicy(rpc),
        listIntegrations(rpc),
        readKillSwitch().catch(() => null),
      ]);
      batch(() => {
        if (ks) setKillSwitch(ks);
        if (catalogRes.ok) {
          setWorkspaceId(catalogRes.value.workspace);
          const item = catalogRes.value.plugins.find((plugin) => plugin.id === "computer-use") ?? null;
          setIntegration(item);
        }
        if (statusRes.ok) {
          setRuntime((prev) => mergeRuntimeState(prev, statusRes.value));
        }
        if (policyRes.ok) {
          setPolicyView(policyRes.value);
          setEngineSupport("supported");
          if (statusRes.ok && catalogRes.ok) {
            if (lastErrorCode() !== "cua_killswitch_failed") {
              setError(null);
              setLastErrorCode(null);
            }
          } else if (!statusRes.ok) {
            recordFailure(statusRes);
          } else if (!catalogRes.ok) {
            recordFailure(catalogRes);
          }
        } else if (policyRes.kind === "unsupported_engine") {
          setEngineSupport("unsupported_engine");
        } else if (!statusRes.ok && statusRes.kind === "unsupported_engine") {
          setEngineSupport("unsupported_engine");
        } else if (!policyRes.ok) {
          recordFailure(policyRes);
        }
      });
      if (options.includeReadiness && engineSupport() !== "unsupported_engine") {
        await checkReadiness(false);
      }
    } finally {
      setBusyFlag("refresh", false);
    }
  }

  async function runBusy<T>(flag: keyof CuaBusyState, fallback: T, fn: () => Promise<T>): Promise<T> {
    if (!isNative()) return fallback;
    setBusyFlag(flag, true);
    setError(null);
    setLastErrorCode(null);
    try {
      return await fn();
    } finally {
      setBusyFlag(flag, false);
    }
  }

  const install = () =>
    runBusy("install", false, async () => {
      if (recordFailure(await installIntegration("computer-use", rpc))) return false;
      await refresh({ includeReadiness: true });
      return true;
    });

  const update = () =>
    runBusy("install", false, async () => {
      if (recordFailure(await updateIntegration("computer-use", rpc))) return false;
      await refresh({ includeReadiness: true });
      return true;
    });

  const uninstall = () =>
    runBusy("install", false, async () => {
      if (recordFailure(await uninstallIntegration("computer-use", rpc))) return false;
      setReadiness(null);
      await refresh({ includeReadiness: false });
      return true;
    });

  const setMachineEnabled = (enabled: boolean, workspace?: string | null) =>
    runBusy("toggle", false, async () => {
      const targetWorkspace = workspace ?? workspaceId();
      if (!targetWorkspace) {
        setLastErrorCode("cua_workspace_required");
        setError("cua_workspace_required");
        return false;
      }
      const current = integration();
      if (enabled && current && !current.supported) {
        return false;
      }
      if (enabled && !current?.installed) {
        setBusyFlag("install", true);
        try {
          if (recordFailure(await installIntegration("computer-use", rpc))) {
            return false;
          }
          setIntegration((prev) => (prev ? { ...prev, installed: true, installing: false } : prev));
        } finally {
          setBusyFlag("install", false);
        }
      }
      const res = await setIntegrationEnabled({ id: "computer-use", workspace: targetWorkspace, enabled }, rpc);
      if (recordFailure(res)) return false;
      await refresh({ includeReadiness: enabled });
      return true;
    });

  const savePolicy = (policy: MachinePolicy) =>
    runBusy("policy", false, async () => {
      const res = await cuaSetPolicy(policy, rpc);
      if (recordFailure(res)) return false;
      if (res.ok) {
        batch(() => {
          setPolicyView(res.value);
          setEngineSupport("supported");
          setRuntime((prev) => (prev ? { ...prev, policy: res.value.policy } : prev));
        });
      }
      return true;
    });

  const checkReadiness = (restartIfUnready = true) =>
    runBusy<CuaPlatformReadiness | null>("readiness", null, async () => {
      const res = await cuaCheckReadiness({ restartIfUnready }, rpc);
      if (res.ok) {
        setReadiness(res.value);
        setEngineSupport("supported");
        return res.value;
      }
      if (res.kind === "unsupported_engine") {
        // Motores anteriores sin `cua_check_readiness`: sondeo de respaldo con `check_integration`.
        setEngineSupport("unsupported_engine");
        const fallback = await checkIntegration("computer-use", rpc);
        if (!fallback.ok && fallback.kind !== "unsupported_engine") {
          recordFailure(fallback);
        }
        return null;
      }
      recordFailure(res);
      return null;
    });

  const setTaskEnabled = (workspace: string, taskId: string, enabled: boolean) =>
    runBusy("toggle", false, async () => {
      const res = await cuaSetTaskEnabled({ workspace, taskId, enabled }, rpc);
      if (recordFailure(res)) return false;
      if (res.ok) setTaskOptIn((prev) => ({ ...prev, [res.value.task_id]: res.value.enabled }));
      return true;
    });

  const stopAll = (revokeDaemon = true) =>
    runBusy("stop", false, async () => {
      const res = await cuaStop({ revokeDaemon }, rpc);
      if (recordFailure(res)) return false;
      if (res.ok) setRuntime((prev) => mergeRuntimeState(prev, res.value));
      return true;
    });

  const stopTask = (taskId: string) =>
    runBusy("stop", false, async () => {
      const res = await cuaStop({ taskId, revokeDaemon: false }, rpc);
      if (recordFailure(res)) return false;
      if (res.ok) setRuntime((prev) => mergeRuntimeState(prev, res.value));
      return true;
    });

  function openPrivacyPane(pane: MacPrivacyPane): Promise<boolean> {
    return openPane(pane);
  }

  function clearError() {
    setError(null);
    setLastErrorCode(null);
  }

  return {
    engineSupport,
    runtime,
    policyView,
    integration,
    workspaceId,
    readiness,
    killSwitch,
    lastKillSwitchEvent,
    taskOptIn,
    busy,
    error,
    errorCode: lastErrorCode,
    installed,
    enabledOnMachine,
    activeSessions,
    isActive,
    actorLock,
    recentAudit,
    effectiveCeiling,
    lockedByTask,
    isTaskEnabled,
    syncTaskSession,
    applyRuntimeEvent,
    applyKillSwitchFired,
    setKillSwitch: updateKillSwitch,
    refresh,
    install,
    update,
    uninstall,
    setMachineEnabled,
    savePolicy,
    checkReadiness,
    setTaskEnabled,
    stopAll,
    stopTask,
    openPrivacyPane,
    clearError,
  };
}

export type ComputerUseStore = ReturnType<typeof createComputerUseStore>;

let sharedStore: ComputerUseStore | null = null;

export function getComputerUseStore(): ComputerUseStore {
  if (!sharedStore) {
    sharedStore = createRoot(() => createComputerUseStore());
  }
  return sharedStore;
}
