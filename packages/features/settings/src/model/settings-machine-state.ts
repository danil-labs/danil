import type { Machine, MachineAvailability } from "../../../../ui/src/lib/machine.ts";
import {
  classifyMachineFailure,
  type FormattedMachineFailure,
  isMachineTransportError,
  type MachineFailureContext,
  type MachineFailureView,
} from "../../../../ui/src/lib/machine-status.ts";

/**
 * Estado normalizado de la máquina vista desde Configuración.
 * Una máquina apagada, encendiéndose o pausada nunca es un error en rojo ni «máquina perdida».
 */
export type SettingsMachinePhase =
  | { kind: "ready"; machineName?: string }
  | { kind: "no_machines" }
  | { kind: "stopped"; machineName?: string; wakes: boolean }
  | { kind: "starting"; machineName?: string }
  | { kind: "suspended"; machineName?: string }
  | { kind: "unreachable"; machineName?: string; wakes: boolean };

const CALM_FAILURE_KINDS = new Set([
  "stopped",
  "waking",
  "plan_blocked",
  "no_capacity",
  "storage_busy",
]);

/** Resuelve la fase de máquina para un panel de Configuración a partir del puerto `MaquinasDeAjustes`. */
export function resolveSettingsMachinePhase(input: {
  availability?: MachineAvailability | null;
  machines: readonly Machine[];
  machineName?: (id: string, local?: boolean) => string;
}): SettingsMachinePhase {
  const { availability, machines, machineName } = input;
  if (machines.length === 0) {
    if (availability?.kind === "no_machines") return { kind: "no_machines" };
    if (availability?.kind === "offline") {
      return availability.wakeable
        ? { kind: "stopped", wakes: true }
        : { kind: "unreachable", wakes: false };
    }
    return { kind: "ready" };
  }

  const primary = machines.find((m) => m.active) ?? machines[0];
  const nameOf = (m?: Machine): string | undefined => {
    const target = m ?? primary;
    return target ? machineName?.(target.id, target.local)?.trim() || undefined : undefined;
  };

  const readyMachine = machines.find((m) => m.on || m.power === "on");
  if (readyMachine) {
    return { kind: "ready", machineName: nameOf(primary?.on || primary?.power === "on" ? primary : readyMachine) };
  }
  const startingMachine = machines.find((m) => m.power === "starting" || m.connection === "starting");
  if (startingMachine) {
    return { kind: "starting", machineName: nameOf(startingMachine) };
  }
  const suspendedMachine = machines.find((m) => m.connection === "suspended");
  if (suspendedMachine) {
    return { kind: "suspended", machineName: nameOf(suspendedMachine) };
  }
  const stoppedMachine = machines.find((m) => m.connection === "stopped" || m.wakes);
  if (stoppedMachine) {
    return { kind: "stopped", machineName: nameOf(stoppedMachine), wakes: machines.some((m) => m.wakes) };
  }
  return { kind: "unreachable", machineName: nameOf(primary), wakes: false };
}

/** Clave de i18n del distintivo corto para una fase no-lista de máquina en Configuración. */
export function settingsMachineBadgeKey(phase: Pick<SettingsMachinePhase, "kind">):
  | "settings.machine.starting_badge"
  | "settings.machine.suspended_badge"
  | "settings.machine.stopped_badge"
  | "settings.machine.unreachable_badge" {
  if (phase.kind === "starting") return "settings.machine.starting_badge";
  if (phase.kind === "suspended") return "settings.machine.suspended_badge";
  if (phase.kind === "stopped") return "settings.machine.stopped_badge";
  return "settings.machine.unreachable_badge";
}

/**
 * Normaliza un fallo ocurrido durante un intento explícito de encender la VM.
 * Si el clasificador general lo etiquetó como estado neutro (`stopped`/`waking`),
 * se convierte en `start_failed` (aviso ámbar) para que la persona vea que el encendido falló.
 */
export function normalizeExplicitWakeFailure(
  view: FormattedMachineFailure | null,
  fallbackMessage: string,
): FormattedMachineFailure {
  if (view && view.kind !== "stopped" && view.kind !== "waking") return view;
  return {
    kind: "start_failed",
    tone: "warning",
    message: fallbackMessage,
    action: "retry",
  };
}

/** Convierte una `SettingsMachinePhase` en el contexto que consume `classifyMachineFailure` / `machineFailureView`. */
export function machineContextFromPhase(
  phase: SettingsMachinePhase,
  lang?: "es" | "en",
): MachineFailureContext {
  switch (phase.kind) {
    case "stopped":
      return { machineName: phase.machineName, wakes: phase.wakes, state: "stopped", power: "off", lang };
    case "starting":
      return { machineName: phase.machineName, wakes: true, state: "starting", power: "starting", lang };
    case "suspended":
      return { machineName: phase.machineName, wakes: false, state: "suspended", power: "off", lang };
    case "unreachable":
      return { machineName: phase.machineName, wakes: phase.wakes, state: "offline", power: "off", lang };
    case "ready":
      return { machineName: phase.machineName, power: "on", lang };
    case "no_machines":
      return { wakes: false, power: "off", lang };
  }
}

/** True cuando la máquina está en un estado normal no-listo que se muestra con aviso sereno, no en rojo. */
export function isCalmMachinePhase(phase: SettingsMachinePhase): boolean {
  return phase.kind === "stopped" || phase.kind === "starting" || phase.kind === "suspended" || phase.kind === "unreachable";
}

/** Clasifica un error ocurrido en Configuración usando el estado actual de la máquina. */
export function classifySettingsFailure(
  error: unknown,
  phase: SettingsMachinePhase,
  lang?: "es" | "en",
): MachineFailureView | null {
  return classifyMachineFailure(error, machineContextFromPhase(phase, lang));
}

/**
 * True si el error corresponde a una máquina apagada, encendiéndose, pausada o sin conexión
 * y por tanto NO debe renderizarse como error rojo (`<FailureNote>` / `role="alert"`).
 */
export function isCalmMachineFailure(error: unknown, phase: SettingsMachinePhase): boolean {
  const view = classifySettingsFailure(error, phase);
  if (view && CALM_FAILURE_KINDS.has(view.kind)) return true;
  if (isCalmMachinePhase(phase) && isMachineTransportError(error)) return true;
  return false;
}
