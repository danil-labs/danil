import { Show } from "solid-js";
import { getComputerUseStore } from "../../../session/src/computer-use";
import { Toast } from "../../../ui/src/Toast";
import { formatCuaErrorToast } from "./cua-error-toast";

/** El fallo del control de la computadora. Se carga aparte: solo existe en la ventana de escritorio. */
export default function AvisoDeComputadora() {
  const store = getComputerUseStore();
  return (
    <Show when={store.error()}>
      {(cuaError) => (
        <Toast data-cua-error-toast="" tone="error" onDismiss={() => store.clearError()}>
          <p class="m-0 break-words text-xs text-error-strong">{formatCuaErrorToast(store.errorCode(), cuaError())}</p>
        </Toast>
      )}
    </Show>
  );
}
