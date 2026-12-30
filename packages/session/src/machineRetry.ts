import { machineAction } from "../../host/src/machine-action.ts";
import { isMachineReachable } from "../../ui/src/lib/status/index.ts";

/**
 * Una lectura que pidió la persona (abrir una lista) y que su máquina dormida no contestó. La primera vez se pide
 * encenderla y, cuando la ventana avisa que volvió (`harness:service-resync`), se lee otra vez sin cerrar nada.
 * `load` avisa con `missed` de cada fallo; los que no son de una máquina dormida no se reintentan.
 */
export function createMachineRetry(load: () => Promise<unknown>) {
  let signals = 0;
  let waiting = false;
  let running = false;
  let asked = false;
  let stopped = false;
  async function run(): Promise<void> {
    if (running) return;
    running = true;
    let seen: number;
    do {
      seen = signals;
      waiting = false;
      try { await load(); } catch { /* `load` pinta sus fallos. */ }
      // Volvió mientras se leía: el fallo es de antes de que encendiera.
    } while (!stopped && waiting && seen !== signals);
    running = false;
  }
  const back = () => {
    signals++;
    if (waiting && !stopped) void run();
  };
  window.addEventListener("harness:service-resync", back);
  return {
    run,
    missed(error: unknown) {
      if (stopped || isMachineReachable(error)) return;
      waiting = true;
      if (asked) return;
      asked = true;
      machineAction();
    },
    stop() {
      stopped = true;
      window.removeEventListener("harness:service-resync", back);
    },
  };
}
