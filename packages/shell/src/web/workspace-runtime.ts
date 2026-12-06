import { classOf, FleetError, type Fleet, type Link } from "../../../features/machines/src/model/fleet/index.ts";

export function webMachineCall(link: Link, fleet: Fleet, machine: string, context?: string): Link["call"] {
  return async (...args) => {
    const [, command, , , payload] = args;
    const canWake = fleet.info?.(machine, context)?.wakes === true && fleet.power?.(machine, context) !== "outdated";
    if (command === "send_message" && (payload as { session?: string } | null)?.session && !fleet.canContinue(machine, context) && !canWake)
      throw new FleetError("machine_off", machine);
    // Si el socket offline-mirror ya está abierto, la intención viaja directo a la cola durable del relay
    // (que persiste en SQLite y despierta la VM sin depender de que la pestaña siga abierta).
    if (classOf(command) === "intent" && !link.connected?.()) await fleet.wake(machine, context);
    return link.call(...args);
  };
}
