import type { Machine, MachineAvailability } from "../../../../ui/src/lib/machine.ts";
import {
  classifyMachineFailure,
  extractMachineErrorCode,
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

const MACHINE_TRANSPORT_CODES = new Set([
  "machine_off",
  "machine_stopped",
  "machine_starting",
  "machine_suspended",
  "machine_lost",
  "machine_timeout",
  "machine_unreachable",
  "app_unavailable",
  "plan_blocked",
  "entitlement_revoked",
  "suspended",
  "operation_in_progress",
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
  const resolvedName = primary ? machineName?.(primary.id, primary.local)?.trim() || undefined : undefined;

  if (machines.some((m) => m.on || m.power === "on")) {
    return { kind: "ready", machineName: resolvedName };
  }
  if (machines.some((m) => m.power === "starting" || m.connection === "starting")) {
    return { kind: "starting", machineName: resolvedName };
  }
  if (machines.some((m) => m.connection === "suspended")) {
    return { kind: "suspended", machineName: resolvedName };
  }
  if (machines.some((m) => m.connection === "stopped" || m.wakes)) {
    return { kind: "stopped", machineName: resolvedName, wakes: machines.some((m) => m.wakes) };
  }
  return { kind: "unreachable", machineName: resolvedName, wakes: false };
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
  if (isCalmMachinePhase(phase)) {
    const extracted = extractMachineErrorCode(error);
    if (extracted && MACHINE_TRANSPORT_CODES.has(extracted.code)) return true;
  }
  return false;
}
