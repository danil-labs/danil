import { type Accessor, createEffect } from "solid-js";
import type { CuaScope } from "../../../engine-client/src/computerUse.ts";
import { type InvokeOptions, invoke } from "../../../engine-client/src/client.ts";
import type { TaskComputerUseControl, TaskComputerUseMode } from "../../../features/chat/src/model/computer-use.ts";
import type { HandoverState } from "../../../features/chat/src/model/handover.ts";
import type { ComposerComputerUse } from "../../../features/composer/src/queries/store.ts";
import { hasNativeComputerUse, isNativeComputerUseTarget } from "../../../host/src/computerUse.ts";
import { type ComputerUseStore, getComputerUseStore } from "../../../session/src/computer-use.ts";

export type PanelModeOverride = {
  mode: () => string;
  onMode: (next: string) => void;
};

export type CapturedDraftComputerUse = {
  enabled: boolean;
  workspace: string | null;
  claveBorrador: string;
};

export type PrepareDraftSessionInput = {
  provider: string;
  project: string;
  title: string;
  baseRef: string | null;
  agent: string | null;
  options?: InvokeOptions;
};

type EmptySessionResult = {
  session: string;
  folder?: string;
};

type ComputerUseShellDeps = {
  workspaceActivo: Accessor<string | null>;
  modo: Accessor<string>;
  elegirModo: (mode: string) => void;
  draftComputerUse: Accessor<ComposerComputerUse>;
  chooseDraftComputerUse: (mode: ComposerComputerUse) => void;
  saveDraftConfiguration: (mode?: string) => void;
  openComputerUseSettings: () => void;
  isRemoteTask: (taskId: string) => boolean;
  draftMachine: Accessor<string | null>;
  traspasos: Accessor<Readonly<Record<string, HandoverState>>>;
  claveAbierta?: Accessor<string>;
  clearDraftComputerUseFor?: (claveBorrador: string) => void;
  store?: ComputerUseStore;
  isNative?: () => boolean;
  callEngine?: <T>(command: string, args?: Record<string, unknown>, options?: InvokeOptions) => Promise<T>;
};

export function initialComputerUseMode(
  ceiling: CuaScope,
  defaultMode: CuaScope | undefined,
): CuaScope {
  return ceiling === "act" && defaultMode === "act" ? "act" : "observe";
}

/** Compone en el shell el control por tarea y sincroniza el opt-in del borrador y `load_session` (R3). */
export function createComputerUseShell(deps: ComputerUseShellDeps) {
  const store = deps.store ?? getComputerUseStore();
  const nativeCheck = deps.isNative ?? hasNativeComputerUse;
  const engineCall = deps.callEngine ?? invoke;
  const syncedByTask = new Map<string, HandoverState>();

  // Sincroniza solo entradas recién cargadas/modificadas en `traspasos` (`CR-B1`):
  // abrir la tarea B nunca revierte el opt-in vivo de la tarea A.
  createEffect(() => {
    if (!nativeCheck()) return;
    const states = deps.traspasos();
    for (const [id, state] of Object.entries(states)) {
      if (!id || !state || typeof state.computerUse !== "boolean") continue;
      if (syncedByTask.get(id) === state) continue;
      syncedByTask.set(id, state);
      store.syncTaskSession(id, state.computerUse);
    }
  });

  function canControlTarget(taskId: string | null | undefined): boolean {
    if (!nativeCheck()) return false;
    return isNativeComputerUseTarget({
      hasTask: Boolean(taskId),
      remoteTask: Boolean(taskId && deps.isRemoteTask(taskId)),
      draftMachine: deps.draftMachine(),
    });
  }

  function controlFor(
    taskId: string | null | undefined,
    panelMode?: PanelModeOverride,
  ): TaskComputerUseControl {
    if (!canControlTarget(taskId)) return { kind: "hidden" };
    if (store.engineSupport() === "unsupported_engine") {
      return {
        kind: "setup_needed",
        reason: "unsupported_engine",
        onOpenSettings: deps.openComputerUseSettings,
      };
    }
    if (!store.installed()) {
      return {
        kind: "setup_needed",
        reason: "not_installed",
        onOpenSettings: deps.openComputerUseSettings,
      };
    }
    if (!store.enabledOnMachine()) {
      return {
        kind: "setup_needed",
        reason: "disabled",
        onOpenSettings: deps.openComputerUseSettings,
      };
    }

    const ceiling = store.effectiveCeiling();
    const defaultMode = store.policyView()?.policy.default_mode;
    const onModeStart = () => initialComputerUseMode(ceiling, defaultMode);
    const locked = Boolean(store.lockedByTask(taskId ?? null));
    const active = Boolean(
      taskId && store.activeSessions().some((session) => session.task_id === taskId),
    );
    const readMode = panelMode?.mode ?? deps.modo;
    const writeMode = panelMode?.onMode ?? deps.elegirModo;

    if (!taskId) {
      const raw = deps.draftComputerUse();
      const mode: TaskComputerUseMode = raw === "act" && ceiling === "observe" ? "observe" : raw;
      const selectDraft = (next: TaskComputerUseMode) => {
        const clamped = next === "act" && ceiling === "observe" ? "observe" : next;
        deps.chooseDraftComputerUse(clamped);
        if (clamped === "act" && readMode() !== "auto") {
          writeMode("auto");
        } else if (clamped === "observe" && ceiling === "act" && readMode() === "auto") {
          writeMode("ediciones");
        } else {
          deps.saveDraftConfiguration();
        }
      };
      return {
        kind: "ready",
        mode,
        ceiling,
        active: false,
        busy: store.busy().toggle,
        lockedByOtherTask: locked,
        onToggle: () => selectDraft(mode === "off" ? onModeStart() : "off"),
        onSelectMode: selectDraft,
      };
    }

    const enabled = store.isTaskEnabled(taskId);
    const mode: TaskComputerUseMode = !enabled
      ? "off"
      : ceiling === "act" && readMode() === "auto"
        ? "act"
        : "observe";

    const selectTask = (next: TaskComputerUseMode) => {
      const ws = deps.workspaceActivo();
      if (!ws) return;
      const clamped = next === "act" && ceiling === "observe" ? "observe" : next;
      if (clamped === "off") {
        void store.setTaskEnabled(ws, taskId, false);
        return;
      }
      if (clamped === "act" && readMode() !== "auto") {
        writeMode("auto");
      } else if (clamped === "observe" && ceiling === "act" && readMode() === "auto") {
        writeMode("ediciones");
      }
      if (!enabled) {
        void store.setTaskEnabled(ws, taskId, true);
      }
    };

    return {
      kind: "ready",
      mode,
      ceiling,
      active,
      busy: store.busy().toggle || store.busy().stop,
      lockedByOtherTask: locked,
      onToggle: () => selectTask(mode === "off" ? onModeStart() : "off"),
      onSelectMode: selectTask,
      onStop: active ? () => void store.stopTask(taskId) : undefined,
    };
  }

  /** Captura sincrónicamente el opt-in del borrador antes del primer `await` del envío (`CR-B2`). */
  function captureDraftForSend(claveBorrador: string): CapturedDraftComputerUse | null {
    if (!canControlTarget(null)) return null;
    if (deps.draftComputerUse() === "off") return null;
    return {
      enabled: true,
      workspace: deps.workspaceActivo(),
      claveBorrador,
    };
  }

  /** Pre-crea la sesión y persiste `cua_set_task_enabled(true)` antes de `send_message` (`CR-B2`). */
  async function prepareDraftSession(
    captured: CapturedDraftComputerUse,
    input: PrepareDraftSessionInput,
  ): Promise<string> {
    if (!captured.workspace) {
      throw new Error("cua_workspace_required");
    }
    const created = await engineCall<EmptySessionResult>(
      "create_empty_session",
      {
        provider: input.provider,
        project: input.project,
        title: input.title,
        baseRef: input.baseRef,
        agent: input.agent,
        space: null,
      },
      input.options,
    );
    const taskId = created?.session;
    if (!taskId) {
      throw new Error("cua_session_create_failed");
    }
    const enabled = await store.setTaskEnabled(captured.workspace, taskId, true);
    if (!enabled) {
      throw new Error(store.error() || "cua_task_enable_failed");
    }
    deps.clearDraftComputerUseFor?.(captured.claveBorrador);
    if (!deps.claveAbierta || deps.claveAbierta() === captured.claveBorrador) {
      deps.chooseDraftComputerUse("off");
    }
    return taskId;
  }

  return {
    controlFor,
    captureDraftForSend,
    prepareDraftSession,
  };
}
