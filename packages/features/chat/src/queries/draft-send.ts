import { type OpcionDeModelo } from "../../../../ui/src/lib/models";
import { createEffect, createSignal, on, type Accessor } from "solid-js";

export type DraftSendDeps = {
  claveAbierta: () => string;
  sessionId: Accessor<string | null>;
};

export function createDraftSend(deps: DraftSendDeps) {
  const { claveAbierta, sessionId } = deps;
  /** El cambio de CLI con el que se está a punto de mandar el siguiente turno. */
  const [traspasoPendiente, setTraspasoPendiente] = createSignal<
    { clave: string; sesion: string; desde: string; desdeModelo: string | null; opcion: OpcionDeModelo } | null
  >(null);
  // Cambiar de tarea o de borrador cancela la confirmación: lo que se aplique
  // tiene que ser de la tarea que está delante.
  createEffect(on([sessionId, claveAbierta], () => {
    if (traspasoPendiente()) setTraspasoPendiente(null);
  }));

  return { setTraspasoPendiente, traspasoPendiente };
}
