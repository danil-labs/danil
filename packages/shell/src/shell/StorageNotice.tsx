import { Show, createMemo, createSignal } from "solid-js";
import { Toast } from "../../../ui/src/Toast";
import { storageNotice, worstStorage } from "../../../ui/src/lib/disk-space";
import { peso } from "../../../ui/src/lib/format";
import { t } from "../../../ui/src/lib/i18n";
import { storageAlerts } from "../../../ui/src/lib/storage-alerts";
import { fleetMachines, machineName } from "./storage-model";

/**
 * «Tu máquina se está quedando sin espacio»: el peor nivel de disco entre las
 * máquinas encendidas (`storage.level`, plan «disco lleno» E4), en la pila de
 * avisos. `warn` se cierra hasta que cambie el nivel; `critical` y `full` se
 * quedan mientras dure. Sin el campo (un motor anterior) no se pinta nada.
 */
export default function AvisoDeDisco() {
  /** `máquina:nivel` que la persona cerró en esta sesión. */
  const [cerrados, setCerrados] = createSignal<readonly string[]>([]);
  const aviso = createMemo(() => {
    const peor = worstStorage(fleetMachines().filter((m) => m.on).map((m) => ({ m, alert: storageAlerts()[m.id] })));
    const notice = peor && storageNotice(peor.alert);
    if (!peor || !notice || cerrados().includes(`${peor.m.id}:${notice.level}`)) return null;
    return { ...notice, id: peor.m.id, name: machineName(peor.m.id, peor.m.local) };
  });
  return (
    <Show when={aviso()}>
      {(a) => (
        <Toast
          data-storage-notice={a().level}
          tone={a().level === "warn" ? "status" : "error"}
          onDismiss={a().dismissible ? () => setCerrados((c) => [...c, `${a().id}:${a().level}`]) : undefined}
        >
          <p class="m-0 break-words text-xs font-medium text-neutral-950">
            {t(a().key, a().usage ? { used: peso(a().usage!.used), quota: peso(a().usage!.quota) } : undefined)}
          </p>
          <p class="m-0 text-xs text-neutral-500">{a().name}</p>
        </Toast>
      )}
    </Show>
  );
}
