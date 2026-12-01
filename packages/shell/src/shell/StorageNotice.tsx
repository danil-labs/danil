import { Show, createEffect, createMemo, createSignal } from "solid-js";
import { Toast } from "../../../ui/src/Toast";
import { type StorageLevel, keepDismissed } from "../../../ui/src/lib/disk-space";
import { storageAlerts } from "../../../features/machines/src/queries/storage-alerts";
import { storageNoticeText, worstStorageOn } from "./storage-notices";

/**
 * «Tu máquina se está quedando sin espacio» (`storage_status` = `warn`, plan
 * «disco lleno» E4) en la pila de avisos, con la máquina debajo. Se cierra, y
 * vuelve si la máquina cambia de nivel y regresa a `warn`. `critical` y `full`
 * no van aquí: no se cierran y en la pila taparían el compositor; los dicen el
 * compositor, la tarea y el riel (`storage-notices.ts`). Sin el campo, nada.
 */
export default function AvisoDeDisco() {
  /** `máquina → nivel` cerrado por la persona; se olvida al cambiar el nivel. */
  const [cerrados, setCerrados] = createSignal<Readonly<Record<string, StorageLevel>>>({});
  createEffect(() => {
    const alerts = storageAlerts();
    setCerrados((c) => keepDismissed(c, alerts));
  });
  const aviso = createMemo(() => {
    const peor = worstStorageOn();
    return peor && peor.notice.level === "warn" && cerrados()[peor.machine] !== "warn" ? peor : null;
  });
  return (
    <Show when={aviso()}>
      {(a) => (
        <Toast data-storage-toast={a().notice.level} onDismiss={() => setCerrados((c) => ({ ...c, [a().machine]: "warn" }))}>
          <p class="m-0 break-words text-xs font-medium text-neutral-950">{storageNoticeText(a().notice)}</p>
          <p class="m-0 text-xs text-neutral-500">{a().name}</p>
        </Toast>
      )}
    </Show>
  );
}
