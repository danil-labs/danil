import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { delimiterFor } from "../../../../ui/src/lib/csv";
import { type VisorProps, type Disposicion, recordarDisposicion, disposicionRecordada, esMarkdown, esHtml, PAUSA_DE_LA_PREVIA } from "./file-viewer-model";
import { type EstadoDelVisor } from "./file-viewer-state";

export function createDisposicionDelVisor(props: VisorProps, deps: EstadoDelVisor) {
  const {
    deCodigo, esTexto, borrador, textoActual,
  } = deps;
  const conPrevia = () =>
    esTexto() && (esMarkdown(props.ruta) || esHtml(props.ruta) || delimiterFor(props.ruta) !== null);
  // The diff covers the code side, so a tab opened for its changes starts there whatever layout is remembered.
  const [elegida, setElegida] = createSignal<Disposicion | null>(props.enCambios ? "codigo" : null);
  const disposicion = (): Disposicion => {
    if (!conPrevia()) return "codigo";
    return elegida() ?? (deCodigo() === false ? "previa" : disposicionRecordada());
  };
  const ladoCodigo = () => disposicion() !== "previa";
  const ladoPrevia = () => disposicion() !== "codigo";
  function fijar(d: Disposicion) {
    setElegida(d);
  }
  function elegir(d: Disposicion) {
    fijar(d);
    // Lo que se elige en una carpeta documental no cambia cómo abren los archivos de código.
    if (deCodigo() !== false) recordarDisposicion(d);
  }

  /** La vista previa sigue al texto escrito, con una pausa: cada cambio recarga el marco entero. */
  const [textoDeLaPrevia, setTextoDeLaPrevia] = createSignal("");
  createEffect(
    on(textoActual, (texto) => {
      if (borrador() === null) return void setTextoDeLaPrevia(texto);
      const espera = setTimeout(() => setTextoDeLaPrevia(texto), PAUSA_DE_LA_PREVIA);
      onCleanup(() => clearTimeout(espera));
    }),
  );

  return {
    conPrevia, disposicion, ladoCodigo, ladoPrevia, fijar, elegir, textoDeLaPrevia,
  };
}

export type DisposicionDelVisor = ReturnType<typeof createDisposicionDelVisor>;
