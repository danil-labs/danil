import { createEffect, createMemo, on } from "solid-js";
import type { MaquinasDeAjustes } from "../model/machines-port";
import {
  resolveSettingsMachinePhase,
  type SettingsMachinePhase,
} from "../model/settings-machine-state";

/** Señal reactiva de la fase de máquina para un panel de Configuración. */
export function useSettingsMachinePhase(maquinas: () => MaquinasDeAjustes | undefined): () => SettingsMachinePhase {
  return createMemo<SettingsMachinePhase>(() => {
    const port = maquinas();
    if (!port) return { kind: "ready" };
    return resolveSettingsMachinePhase({
      availability: port.availability?.(),
      machines: port.machines(),
      machineName: port.machineName,
    });
  });
}

/**
 * Recarga un panel de Configuración en cuanto la máquina pasa a `ready`
 * (desde `stopped`, `starting`, `suspended`, `unreachable` o `no_machines`),
 * y también cuando pasa de `no_machines` a `stopped`/`unreachable` para leer copias en caché.
 */
export function onMachineReady(maquinas: () => MaquinasDeAjustes | undefined, reload: () => void): void {
  const phase = useSettingsMachinePhase(maquinas);
  createEffect(
    on(
      () => phase().kind,
      (kind, prev) => {
        if (!prev || prev === kind) return;
        if (kind === "ready") {
          reload();
          return;
        }
        if (prev === "no_machines" && (kind === "stopped" || kind === "unreachable")) {
          reload();
        }
      },
      { defer: true },
    ),
  );
}

/**
 * Garantiza que la máquina esté encendida antes de ejecutar una acción de Configuración que
 * requiere el motor (ej. «Agregar cuenta»). Reutiliza el flujo E4 (`maquinas.wake`) sin fallar.
 */
export async function ensureMachineReady(maquinas: MaquinasDeAjustes | undefined): Promise<void> {
  if (!maquinas) return;
  const phase = resolveSettingsMachinePhase({
    availability: maquinas.availability?.(),
    machines: maquinas.machines(),
    machineName: maquinas.machineName,
  });
  if (phase.kind === "ready") return;
  if ((phase.kind === "stopped" && phase.wakes) || phase.kind === "starting") {
    await maquinas.wake?.();
  }
}
