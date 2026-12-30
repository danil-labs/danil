import { t } from "../../../../ui/src/lib/i18n";
import { base64De, copyText, imagenPegada } from "../../../../host/src/clipboard";
import { dragDropInPoints, loadCurrentWebview, loadCurrentWindow } from "../../../../host/src/native";
import { capabilities } from "../../../../host/src/platform";
import { sendInterceptor } from "../../../../host/src/send-guard";
import { asFailure, prosaDe } from "../../../../ui/src/Failure";
import type { createChatComposerBuffer } from "./chat-composer-buffer";
import type { createChatComposerState } from "./chat-composer-state";
import { pareceImagen, type FormaDeCaja } from "../model/attachmentSlots";
import { archivosDelNavegador } from "./chat-model";
import type { ChatProps } from "./chat-props";
import { createMemo, createSignal, onCleanup, onMount, type Accessor } from "solid-js";

/** Lo que el bloque usa del cuerpo de Chat. */
export type ChatAttachmentsDeps = { ancla: HTMLSpanElement | undefined; composerBuffer: ReturnType<typeof createChatComposerBuffer>; copiando: ReturnType<typeof createChatComposerState>["copiando"]; entrada: Accessor<string>; entradaActiva: () => boolean; forkeando: ReturnType<typeof createChatComposerState>["forkeando"]; hilo: ReturnType<typeof createChatComposerState>["hilo"]; listo: ReturnType<typeof createChatComposerState>["listo"]; puedeAdjuntar: () => boolean; setAttachmentFailure: ReturnType<typeof createChatComposerState>["setAttachmentFailure"]; setCopiado: ReturnType<typeof createChatComposerState>["setCopiado"]; setCopiando: ReturnType<typeof createChatComposerState>["setCopiando"]; setForkeando: ReturnType<typeof createChatComposerState>["setForkeando"]; reservarCajas: ReturnType<typeof createChatComposerState>["reservarCajas"]; reservarGrande: ReturnType<typeof createChatComposerState>["reservarGrande"]; setSoltando: ReturnType<typeof createChatComposerState>["setSoltando"]; teclearAlComando: (texto: string) => Promise<void> };

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatAttachments(props: ChatProps, deps: ChatAttachmentsDeps) {
  const { composerBuffer, copiando, forkeando, hilo, listo, setAttachmentFailure, setCopiado, setCopiando, setForkeando, reservarCajas, reservarGrande, setSoltando } = deps;
  const entrada: ChatAttachmentsDeps["entrada"] = (...a) => deps.entrada(...a);
  const entradaActiva: ChatAttachmentsDeps["entradaActiva"] = (...a) => deps.entradaActiva(...a);
  const puedeAdjuntar: ChatAttachmentsDeps["puedeAdjuntar"] = (...a) => deps.puedeAdjuntar(...a);
  const teclearAlComando: ChatAttachmentsDeps["teclearAlComando"] = (...a) => deps.teclearAlComando(...a);
  /**
   * Soltar archivos en la ventana los adjunta al mensaje. Tiene que ser el
   * evento nativo de Tauri: el `drop` de HTML5 entrega un `File` sin ruta
   * en disco, y sin ruta no hay nada que copiar a la carpeta de trabajo.
   * El de Tauri trae rutas absolutas.
   */

  /**
   * La zona de soltar es la ventana entera, y no es comodidad: es lo
   * único que se puede hacer bien. El evento trae una posición que no
   * significa lo mismo en cada plataforma: macOS manda puntos lógicos
   * (`wry/src/wkwebview/drag_drop.rs`), Windows manda píxeles físicos
   * (`wry/src/webview2/drag_drop.rs`).
   */

  /**
   * Tauri las emite tal cual (`manager/webview.rs`), tipadas como
   * `PhysicalPosition` en las dos. Dividir por `devicePixelRatio` para
   * acotar el drop a la caja parte las coordenadas por dos en un Mac
   * Retina: el punto cae lejos de la caja y soltar no adjunta nada.
   */

  /**
   * Si vuelve a hacer falta saber dónde se soltó, se resuelve preguntando
   * al backend por el `scale_factor` de la ventana, no con
   * `devicePixelRatio`, sabiendo que en macOS no hay que dividir. Lo
   * comprueba `scripts/guards/drop.mjs`.
   */
  onMount(() => {
    if (!capabilities().nativeWindow) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    // Con la pantalla partida cada conversación es su propia zona: el archivo va a la
    // que está bajo el puntero. macOS manda puntos y el resto píxeles físicos.
    const enPuntos = dragDropInPoints();
    let escala = 1;
    void Promise.all([loadCurrentWindow(), loadCurrentWebview()])
      .then(([win, webview]) => {
        if (disposed) return;
        const medirEscala = () =>
          void win
            .scaleFactor()
            .then((f) => {
              escala = f;
            })
            .catch(() => {});
        medirEscala();
        const bajoElPuntero = (pos: { x: number; y: number }) => {
          const caja = deps.ancla?.parentElement?.getBoundingClientRect();
          if (!caja) return null;
          // Sin maquetación no hay cajas que medir: la conversación montada recibe, como antes.
          if (document.documentElement.clientWidth === 0) return caja;
          // Con maquetación, una caja vacía es una conversación escondida.
          if (caja.width === 0 || caja.height === 0) return null;
          const f = enPuntos ? 1 : escala;
          const x = pos.x / f;
          const y = pos.y / f;
          return x >= caja.left && x <= caja.right && y >= caja.top && y <= caja.bottom ? caja : null;
        };
        return webview.onDragDropEvent((e) => {
          // La suscripción dura lo mismo que el componente. `puedeAdjuntar()` se
          // lee al recibir cada evento para no conservar el valor que tenía al
          // montar. El acceso sigue siendo reactivo sin volver a suscribirse cuando
          // cambia la señal.
          if (disposed) return;
          if (props.soloLectura || !puedeAdjuntar()) {
            setSoltando(null);
            return;
          }
          if (e.payload.type === "enter") medirEscala();
          if (e.payload.type === "enter" || e.payload.type === "over") {
            setSoltando(bajoElPuntero(e.payload.position));
            return;
          }
          if (e.payload.type === "drop") {
            const aqui = bajoElPuntero(e.payload.position);
            setSoltando(null);
            if (aqui) agregar(e.payload.paths);
            return;
          }
          setSoltando(null);
        });
      })
      .then((off) => {
        if (disposed) off?.();
        else unlisten = off;
      })
      .catch(() => {});

    onCleanup(() => {
      disposed = true;
      unlisten?.();
    });
  });

  // Precargado en web para que `elegirArchivos` abra el selector de forma síncrona
  // dentro del gesto táctil (iOS/iPadOS Safari bloquea `input.click()` tras un `await`).
  let navegadorMod: typeof import("../model/browserFiles") | null = null;

  // En el navegador no hay rutas: el `drop` de HTML5 trae el `File` y se sube.
  onMount(() => {
    const zona = deps.ancla?.parentElement;
    if (!capabilities().browserFiles || !zona) return;
    const quitar = archivosDelNavegador().then((m) => {
      navegadorMod = m;
      return enNavegador(m).escuchar(zona);
    });
    onCleanup(() => void quitar.then((f) => f()));
  });

  function descartar(ordenes: number[]) {
    if (!ordenes.length) return;
    const mal = new Set(ordenes);
    props.onAdjuntos(props.adjuntos.filter((_, i) => !mal.has(i)));
  }

  const formaDe = (ruta: string): FormaDeCaja => (pareceImagen(ruta) ? "imagen" : "archivo");

  async function agregar(rutas: string[], contar = true): Promise<boolean> {
    const nuevas = rutas.filter((p) => !props.adjuntos.includes(p));
    // Un pegado ya reservó su caja: contarlo otra vez pintaría dos skeletons.
    const reserva = contar && nuevas.length ? reservarCajas(nuevas.map(formaDe), props.adjuntos.length) : null;
    setAttachmentFailure(null);
    const conversation = props.conversacion;
    let ok = false;
    try {
      await props.onAgregarAdjuntos(nuevas);
      ok = true;
      if (reserva && conversation === props.conversacion) descartar(reserva.ordenesCanceladas());
    } catch (e) {
      if (conversation === props.conversacion) setAttachmentFailure(asFailure(e));
    } finally {
      if (reserva) reserva.cerrar(ok ? reserva.ordenesCanceladas().length : nuevas.length);
    }
    return ok;
  }

  async function pegar(e: ClipboardEvent) {
    if (props.soloLectura || !puedeAdjuntar()) return;
    const img = imagenPegada(e.clipboardData);
    if (!img) return;
    e.preventDefault();
    const conversation = props.conversacion;
    setAttachmentFailure(null);
    // La caja cuadrada entra en el mismo gesto, antes de leer los bytes.
    const reserva = reservarCajas(["imagen"], props.adjuntos.length);
    let ok = false;
    try {
      const datos = await base64De(img);
      const ruta = await props.onSavePastedAttachment(img.type, datos);
      ok = await agregar([ruta], false);
      if (ok && conversation === props.conversacion) descartar(reserva.ordenesCanceladas());
    } catch (err) {
      if (conversation === props.conversacion) setAttachmentFailure(asFailure(err));
    } finally {
      reserva.cerrar(ok ? reserva.ordenesCanceladas().length : 1);
    }
  }

  /** En la web: el archivo viaja como bytes y el motor lo guarda en su máquina (`browserFiles.ts`). */
  const enNavegador = (m: typeof import("../model/browserFiles")) => m.adjuntador({
    puede: () => !props.soloLectura && puedeAdjuntar(),
    documentos: props.acceptsDocumentAttachments,
    grandes: () => props.supportsLargeUpload?.() === true,
    marcar: setSoltando,
    conversacion: () => props.conversacion,
    pegar: props.onSavePastedAttachment,
    uploadLargeAttachment: props.onUploadLargeAttachment,
    agregar,
    fallo: setAttachmentFailure,
    reservar: (formas) => reservarCajas(formas, props.adjuntos.length),
    reservarGrande,
    descartar,
  });


  async function copiarMensaje(clave: string, texto: string) {
    if (copiando()) return;
    setCopiando(clave);
    try {
      await copyText(texto);
      setCopiado(clave);
      setTimeout(() => setCopiado((actual) => (actual === clave ? null : actual)), 1500);
    } catch (e) {
      props.onError(prosaDe(e));
    } finally {
      setCopiando(null);
    }
  }

  const [forkTurn, setForkTurn] = createSignal<string | null>(null);
  // "" es sin agente: el `<select>` nativo no guarda `null`.
  const [forkAgentChoice, setForkAgentChoice] = createSignal("");

  function abrirFork(turno: string) {
    const propio = props.forkAgent ?? "";
    // Un agente que ya no está en la carpeta no se puede elegir: arranca sin.
    setForkAgentChoice(propio && (props.forkAgents ?? []).includes(propio) ? propio : "");
    setForkTurn(turno);
  }

  async function forkDesde(mode: "full" | "focused") {
    const turno = forkTurn();
    if (!turno) return;
    const hacer = props.onForkDesde;
    if (!hacer || forkeando()) return;
    setForkeando(turno);
    try {
      await hacer(turno, mode, forkAgentChoice() || null);
      setForkTurn(null);
    } catch (e) {
      setForkTurn(null);
      props.onError(prosaDe(e));
    } finally {
      setForkeando(null);
    }
  }

  async function elegirArchivos() {
    if (capabilities().browserFiles) {
      if (navegadorMod) {
        enNavegador(navegadorMod).elegir();
        return;
      }
      const m = await archivosDelNavegador();
      navegadorMod = m;
      enNavegador(m).elegir();
      return;
    }
    const { open } = await import("@tauri-apps/plugin-dialog");
    const elegidos = await open({
      multiple: true,
      title: t("chat.attachments.dialog_title"),
    });
    if (elegidos) agregar(Array.isArray(elegidos) ? elegidos : [elegidos]);
  }

  // Los adjuntos los suelta quien manda, a la vez que el texto, y los devuelve
  // al borrador de esa tarea si el envío falla: sin eso, un archivo por encima
  // del tope obliga a volver a buscarlo en el disco.
  async function mandar() {
    if (entradaActiva()) {
      void teclearAlComando(`${entrada()}\r`);
      return;
    }
    composerBuffer.flush();
    if (!props.input.trim() && props.adjuntos.length === 0) return;
    // Free en la web sin plan: el envío reabre los planes y el borrador se queda intacto (F3).
    const interceptado = sendInterceptor();
    if (interceptado) return interceptado();
    if (!listo()) return;
    // Mandar es volver al final, se estuviera donde se estuviera: lo que se
    // acaba de escribir va abajo, y quedarse leyendo arriba mientras aparece
    // fuera de la vista es la conversación diciendo que no se envió nada.
    hilo.bajar();
    await props.onSend(props.adjuntos);
  }

  /**
   * Los eventos de sistema consecutivos —`usó`, `aviso`, `fin`, `gasto`—
   * forman una línea de tiempo: una fila por acto, entre turno y turno.
   * Sueltos eran una tira de renglones grises; como filas son "qué hizo
   * el agente para responder esto", que es lo que se quiere leer.
   */

  /** Dónde está el último mensaje escrito: lo que `onReintentar` vuelve a mandar. */
  const ultimoEscrito = createMemo(() => {
    for (let i = props.msgs.length - 1; i >= 0; i--) if (props.msgs[i].role === "user") return i;
    return -1;
  });
  return { abrirFork, copiarMensaje, elegirArchivos, forkAgentChoice, forkDesde, forkTurn, mandar, pegar, setForkAgentChoice, setForkTurn, ultimoEscrito };
}
