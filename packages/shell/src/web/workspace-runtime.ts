import { classOf, FleetError, type Fleet, type Link } from "../../../features/machines/src/model/fleet/index.ts";

export function webMachineCall(link: Link, fleet: Fleet, machine: string, context?: string): Link["call"] {
  return async (...args) => {
    const [, command, , , payload] = args;
    const canWake = fleet.info?.(machine, context)?.wakes === true && fleet.power?.(machine, context) !== "outdated";
    if (command === "send_message" && (payload as { session?: string } | null)?.session && !fleet.canContinue(machine, context) && !canWake)
      throw new FleetError("machine_off", machine);
    // Con el plano de control (`canWake`), una intención hacia una VM apagada o desconectada despierta primero vía
    // `fleet.wake` (`POST /tickets {"wake":true}`), incluso si el socket espejo `allow_offline` ya está conectado.
    if (classOf(command) === "intent" && (!link.connected?.() || (canWake && fleet.power?.(machine, context) !== "on"))) {
      await fleet.wake(machine, context);
    }
    return link.call(...args);
  };
}
