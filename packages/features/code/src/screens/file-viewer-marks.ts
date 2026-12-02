import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { nombreDeLenguaje } from "../model/languages";
import { direccionDePagina } from "../components/PagePreview";
import { type VisorProps, esHtml } from "./file-viewer-model";
import { type EstadoDelVisor } from "./file-viewer-state";
import { type DisposicionDelVisor } from "./file-viewer-layout";

export function createMarcasDelVisor(props: VisorProps, deps: EstadoDelVisor & DisposicionDelVisor) {
  const {
    previa, contenido, hayCambios, disposicion, ladoCodigo, ladoPrevia, fijar,
  } = deps;
  const partida = () => ladoCodigo() && ladoPrevia();

  /** Un `.html` de la tarea se ve servido de su carpeta, y se recarga con cada lectura del disco. */
  const [lecturas, setLecturas] = createSignal(0);
  createEffect(on(contenido, () => setLecturas((n) => n + 1), { defer: true }));
  const pagina = () =>
    esHtml(props.ruta) && !previa() && props.arbol !== "terminus-chat-visuals"
      ? direccionDePagina(props.project, props.session, props.arbol, props.ruta, lecturas())
      : null;

  /** Los cambios se piden al mirarlos y tapan el lado del código; la vista previa sigue a su lado. */
  const [verCambios, setVerCambios] = createSignal(Boolean(props.enCambios));
  const mostrarCambios = () => verCambios() && hayCambios() && !previa();
  function alternarCambios() {
    const ver = !verCambios();
    setVerCambios(ver);
    if (ver && disposicion() === "previa") fijar("codigo");
  }

  const [cursor, setCursor] = createSignal<{ linea: number; columna: number } | null>(null);
  const [lenguaje, setLenguaje] = createSignal<string | null>(null);
  createEffect(
    on(
      () => props.ruta,
      (ruta) => {
        let vivo = true;
        onCleanup(() => {
          vivo = false;
        });
        nombreDeLenguaje(ruta).then(
          (n) => vivo && setLenguaje(n),
          () => vivo && setLenguaje(null),
        );
      },
    ),
  );

  return {
    partida, pagina, verCambios, mostrarCambios, alternarCambios, cursor,
    setCursor, lenguaje,
  };
}

export type MarcasDelVisor = ReturnType<typeof createMarcasDelVisor>;
