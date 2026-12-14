import { type Accessor, createEffect } from "solid-js";
import type { TaskComputerUseControl, TaskComputerUseMode } from "../../../features/chat/src/model/computer-use";
import type { HandoverState } from "../../../features/chat/src/model/handover";
import type { ComposerComputerUse } from "../../../features/composer/src/queries/store";
import { hasNativeComputerUse, isNativeComputerUseTarget } from "../../../host/src/computerUse";
import { getComputerUseStore } from "../../../session/src/computer-use";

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
};

/** Compone en el shell el control por tarea y sincroniza el opt-in del borrador y `load_session` (R3). */
export function createComputerUseShell(deps: ComputerUseShellDeps) {
  const store = getComputerUseStore();

  // Sincroniza `Session.computer_use` proyectado por `load_session`.
  createEffect(() => {
    if (!hasNativeComputerUse()) return;
    const states = deps.traspasos();
    for (const [id, state] of Object.entries(states)) {
      if (id && state && typeof state.computerUse === "boolean") {
        store.syncTaskSession(id, state.computerUse);
      }
    }
  });

  function canControlTarget(taskId: string | null | undefined): boolean {
    return isNativeComputerUseTarget({
      hasTask: Boolean(taskId),
      remoteTask: Boolean(taskId && deps.isRemoteTask(taskId)),
      draftMachine: deps.draftMachine(),
    });
  }

  function controlFor(taskId: string | null | undefined): TaskComputerUseControl {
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
    const locked = Boolean(store.lockedByTask(taskId ?? null));
    const active = Boolean(
      taskId && store.activeSessions().some((session) => session.task_id === taskId),
    );

    if (!taskId) {
      const raw = deps.draftComputerUse();
      const mode: TaskComputerUseMode = raw === "act" && ceiling === "observe" ? "observe" : raw;
      const selectDraft = (next: TaskComputerUseMode) => {
        const clamped = next === "act" && ceiling === "observe" ? "observe" : next;
        deps.chooseDraftComputerUse(clamped);
        if (clamped === "act" && deps.modo() !== "auto") {
          deps.elegirModo("auto");
        } else if (clamped === "observe" && ceiling === "act" && deps.modo() === "auto") {
          deps.elegirModo("ediciones");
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
        onToggle: () => selectDraft(mode === "off" ? ceiling : "off"),
        onSelectMode: selectDraft,
      };
    }

    const enabled = store.isTaskEnabled(taskId);
    const mode: TaskComputerUseMode = !enabled
      ? "off"
      : ceiling === "act" && deps.modo() === "auto"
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
      if (clamped === "act" && deps.modo() !== "auto") {
        deps.elegirModo("auto");
      } else if (clamped === "observe" && ceiling === "act" && deps.modo() === "auto") {
        deps.elegirModo("ediciones");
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
      onToggle: () => selectTask(mode === "off" ? ceiling : "off"),
      onSelectMode: selectTask,
      onStop: active ? () => void store.stopTask(taskId) : undefined,
    };
  }

  function applyDraftToCreatedTask(workspace: string | null, taskId: string) {
    if (!hasNativeComputerUse() || !workspace) return;
    const requested = deps.draftComputerUse();
    if (requested === "off") return;
    deps.chooseDraftComputerUse("off");
    void store.setTaskEnabled(workspace, taskId, true);
  }

  return {
    controlFor,
    applyDraftToCreatedTask,
  };
}
