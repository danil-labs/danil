export type TaskComputerUseMode = "off" | "observe" | "act";

/** Contrato discriminado del control de Control de Pantalla en el compositor (Criterio 9). */
export type TaskComputerUseControl =
  | { kind: "hidden" }
  | {
      kind: "setup_needed";
      reason: "not_installed" | "disabled" | "unsupported_engine";
      onOpenSettings: () => void;
    }
  | {
      kind: "ready";
      mode: TaskComputerUseMode;
      ceiling: "observe" | "act";
      active: boolean;
      busy: boolean;
      lockedByOtherTask: boolean;
      onToggle: () => void;
      onSelectMode: (mode: TaskComputerUseMode) => void;
      onStop?: () => void;
    };
