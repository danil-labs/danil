import { t } from "../../../../ui/src/lib/i18n";
import type { Source } from "../../../../ui/src/lib/model";
import { interrumpible } from "../../../../ui/src/lib/queue.ts";
import type { Respuesta } from "../components/Questions";
import type { InputMessage } from "../components/YourMessages";
import { pideClave } from "../model/commandInput";
import { chunkAt, chunkStart } from "../model/threadWindow";
import type { createChatBlocks } from "./chat-blocks";
import type { createChatComposerInput } from "./chat-composer-input";
import type { createChatComposerState } from "./chat-composer-state";
import { ANCHO_DEL_RIEL, DESFASE_DEL_SALTO, ESPERA_DEL_RIEL_MS, mensajeDe, mismoRemitente, type Bloque } from "./chat-model";
import type { ChatProps } from "./chat-props";
import type { createChatThreadWindow } from "./chat-thread-window";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";

/** Lo que el bloque usa del cuerpo de Chat. */
export type ChatTurnStateDeps = { bloques: ReturnType<typeof createChatBlocks>["bloques"]; composerBox: HTMLDivElement | undefined; elContenido: HTMLElement | undefined; hilo: ReturnType<typeof createChatComposerState>["hilo"]; menuOpen: ReturnType<typeof createChatComposerInput>["menuOpen"]; origen: ReturnType<typeof createChatThreadWindow>["origen"]; searchMessages: ReturnType<typeof createChatBlocks>["searchMessages"]; setFirstChunk: ReturnType<typeof createChatThreadWindow>["setFirstChunk"]; shownFrom: ReturnType<typeof createChatThreadWindow>["shownFrom"] };

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatTurnState(props: ChatProps, deps: ChatTurnStateDeps) {
  const { bloques, hilo, menuOpen, origen, searchMessages, setFirstChunk, shownFrom } = deps;
  // Un input por marca, incluido el que llegó de un encargado o de otra tarea.
  let prevBloquesInput: readonly Bloque[] = [];
  const isUserRailBlock = (bloque: Bloque | undefined) => {
    const m = bloque ? mensajeDe(bloque)?.msg : undefined;
    return Boolean(m && m.role === "user" && !m.shell && !m.permission);
  };
  const inputsDelHilo = createMemo<InputMessage[]>(
    (prev) => {
      const lista = bloques();
      if (
        prevBloquesInput.length > 0
        && lista.length === prevBloquesInput.length
        && lista.every((b, idx) => b === prevBloquesInput[idx] || (!isUserRailBlock(b) && !isUserRailBlock(prevBloquesInput[idx])))
      ) {
        prevBloquesInput = lista;
        return prev;
      }
      prevBloquesInput = lista;
      return lista.flatMap((bloque, j) => {
        const m = mensajeDe(bloque)?.msg;
        if (!m || m.role !== "user" || m.shell || m.permission) return [];
        const texto = m.text.trim().replace(/\s+/g, " ")
          || m.attachments?.map((rel) => rel.split("/").pop()).join(", ")
          || (m.meta === "hidden_task" ? t("chat.subagent.hidden_task") : "");
        const sender = m.encargado ? { kind: "agent" as const, name: m.encargado }
          : m.fromTask ? { kind: "task" as const, agent: m.fromTask.provider, model: m.fromTask.model }
          : m.author && m.author.kind !== "person" ? { kind: "agent" as const, name: m.author.kind }
          : undefined;
        return texto ? [{ block: j, text: texto, sender }] : [];
      });
    },
    [],
    // `bloques()` se rehace con cada delta; la lista del riel solo cambia cuando entra un mensaje.
    { equals: (a, b) => a.length === b.length && a.every((m, k) => m.block === b[k].block && m.text === b[k].text && mismoRemitente(m.sender, b[k].sender)) },
  );
  const [cajaDelHilo, setCajaDelHilo] = createSignal<{ ancho: number; alto: number }>({ ancho: 0, alto: 0 });
  const [mensajeVisto, setMensajeVisto] = createSignal(0);
  let elHilo: HTMLElement | undefined;
  const [searchThread, setSearchThread] = createSignal<HTMLElement>();
  const rielVisible = () => inputsDelHilo().length > 0 && cajaDelHilo().ancho >= ANCHO_DEL_RIEL && cajaDelHilo().alto - altoDeLaCaja() >= 48;
  /** El mensaje cuyo turno ocupa el tercio de arriba de lo que se ve; abajo del todo, el último. */
  const medirMensajeVisto = () => {
    const lista = inputsDelHilo();
    if (!elHilo || !lista.length) return;
    if (hilo.alFondo()) return setMensajeVisto(lista.length - 1);
    const hijos = deps.elContenido?.children;
    const montadoDesde = chunkStart(shownFrom(), origen());
    const corte = elHilo.getBoundingClientRect().top + (elHilo.clientHeight - altoDeLaCaja()) / 3;
    for (let k = lista.length - 1; k >= 0; k--) {
      const el = hijos?.[lista[k].block - montadoDesde];
      if (lista[k].block < montadoDesde || (el && el.getBoundingClientRect().top <= corte)) return setMensajeVisto(k);
    }
    setMensajeVisto(0);
  };
  const tomarHilo = (el: HTMLElement) => {
    hilo.contenedor(el);
    elHilo = el;
    setSearchThread(el);
    let espera: ReturnType<typeof setTimeout> | undefined;
    const alScrollear = () => {
      if (hilo.alFondo() && espera === undefined) return;
      clearTimeout(espera);
      espera = setTimeout(medirMensajeVisto, ESPERA_DEL_RIEL_MS);
    };
    el.addEventListener("scroll", alScrollear, { passive: true });
    // `clientWidth` y no la entrada: sin layout —jsdom— no hay ancho, y el riel no tiene dónde ir.
    const ojo = typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(() => setCajaDelHilo({ ancho: el.clientWidth, alto: el.clientHeight }));
    ojo?.observe(el);
    onCleanup(() => {
      clearTimeout(espera);
      el.removeEventListener("scroll", alScrollear);
      ojo?.disconnect();
      if (elHilo === el) { elHilo = undefined; setSearchThread(undefined); }
    });
  };
  /**
   * El efecto corre en el tic en que Solid escribe el hilo: medir ahí obliga a
   * un layout síncrono. Al fondo no hace falta medir; lo demás espera al cuadro.
   */
  let railFrame: number | undefined;
  const measureRailNextFrame = () => {
    if (hilo.alFondo() || typeof requestAnimationFrame === "undefined") return medirMensajeVisto();
    if (railFrame !== undefined) return;
    railFrame = requestAnimationFrame(() => {
      railFrame = undefined;
      medirMensajeVisto();
    });
  };
  onCleanup(() => railFrame !== undefined && cancelAnimationFrame(railFrame));
  createEffect(on([inputsDelHilo, hilo.alFondo], measureRailNextFrame));
  /** Monta el tramo del mensaje si no estaba y lo deja arriba, suelto del fondo. */
  const saltarAlMensaje = (bloque: number) => {
    const tramo = chunkAt(bloque, origen());
    if (tramo < shownFrom()) hilo.anteponer(() => setFirstChunk(tramo));
    hilo.retomar(bloque - chunkStart(shownFrom(), origen()), DESFASE_DEL_SALTO);
    medirMensajeVisto();
  };

  onMount(() => props.onSearchReady?.({ messages: searchMessages, thread: searchThread, jump: saltarAlMensaje, move: (delta) => hilo.escribir((elHilo?.scrollTop ?? 0) + delta, true) }));
  onCleanup(() => props.onSearchReady?.(null));

  const EMPTY_RESPUESTAS = new Map<string, Respuesta[]>();
  const sameRespuestas = (a: Map<string, Respuesta[]>, b: Map<string, Respuesta[]>) => {
    if (a === b) return true;
    if (a.size !== b.size) return false;
    for (const [k, listA] of a) {
      const listB = b.get(k);
      if (!listB || listA.length !== listB.length) return false;
      for (let i = 0; i < listA.length; i++) if (listA[i] !== listB[i]) return false;
    }
    return true;
  };
  const respondido = createMemo(
    () => {
      let m: Map<string, Respuesta[]> | undefined;
      for (const msg of props.msgs) {
        const rs = msg.respuestas;
        if (!rs?.length) continue;
        m ??= new Map();
        for (const r of rs) {
          const prev = m.get(r.turn);
          if (prev) prev.push(r);
          else m.set(r.turn, [r]);
        }
      }
      return m ?? EMPTY_RESPUESTAS;
    },
    EMPTY_RESPUESTAS,
    { equals: sameRespuestas },
  );
  const preguntaPendiente = createMemo(() => {
    for (const msg of props.msgs) {
      if (!msg.turno || !msg.preguntas?.length) continue;
      const answered = respondido().get(msg.turno);
      if (msg.preguntas.some((pregunta) => !answered?.some((respuesta) => respuesta.question === pregunta.id))) {
        return msg;
      }
    }
    return undefined;
  });
  /**
   * El primer mensaje elegible para interrumpir y enviar conserva el orden del resto.
   */
  const interruptibles = () =>
    props.cola.onDetenerYEnviar
      ? props.cola.items.filter((q) => !props.cola.pending?.includes(q.id) && interrumpible(q))
      : [];

  const nombreDelAgente = (id?: string) => {
    const agente = id ?? props.agent;
    return props.agents.find((a) => a.id === agente)?.label ?? agente;
  };
  // La salida de un `!` viaja con lo siguiente que lea el agente.
  const salidaSinLeer = (i: number) =>
    !props.msgs.slice(i + 1).some((m) => m.role === "user" || m.role === "agent" || m.meta === "shell_reply");
  const pieDeTerminal = (i: number) => {
    const respuesta = props.msgs.slice(i + 1).find((m) => m.role === "user" || m.role === "agent" || m.meta === "shell_reply" || m.shell);
    if (respuesta?.meta === "shell_reply") return t("chat.shell.reply", { agent: nombreDelAgente(respuesta.agent) });
    if (!salidaSinLeer(i)) return null;
    if (props.contestandoALaTerminal) return t("chat.shell.reply", { agent: nombreDelAgente() });
    return t("chat.shell.pending", { agent: nombreDelAgente() });
  };
  // Mientras corre un `!`, la caja le escribe a él; Esc la devuelve al agente
  // hasta el siguiente comando. Lo tecleado no pasa por el borrador: puede ser una clave.
  const [soltadoDe, setSoltadoDe] = createSignal<string | null>(null);
  const [entrada, setEntrada] = createSignal("");
  const entradaActiva = () =>
    Boolean(props.onEntradaDeComando && props.terminal?.id && soltadoDe() !== props.terminal.id);
  const entradaOculta = () => entradaActiva() && pideClave(props.terminal?.output ?? "");
  createEffect(on(() => props.terminal?.id, () => setEntrada("")));
  async function teclearAlComando(texto: string) {
    const mandarla = props.onEntradaDeComando;
    if (!mandarla) return;
    const eco = !entradaOculta();
    setEntrada("");
    if (!(await mandarla(texto, eco))) setSoltadoDe(props.terminal?.id ?? null);
  }
  const modoTerminal = createMemo(() => entradaActiva() || props.input.startsWith("!"));
  const modoAlMargen = createMemo(() =>
    Boolean(props.sideCommand) && props.input.toLowerCase().startsWith(`/${props.sideCommand} `),
  );
  const carpetaDeTerminal = () => {
    const conocida = props.terminal?.cwd ?? props.carpetaDeTerminal;
    if (conocida) return conocida;
    for (let i = props.msgs.length - 1; i >= 0; i--) {
      const cwd = props.msgs[i].shell?.cwd;
      if (cwd) return cwd;
    }
    return null;
  };
  function interrumpirConCola() {
    const primero = interruptibles()[0];
    if (primero) void props.cola.onDetenerYEnviar?.(primero.id);
  }

  const [cancelandoPregunta, setCancelandoPregunta] = createSignal(false);
  async function cancelarPregunta(turno: string) {
    if (cancelandoPregunta()) return;
    setCancelandoPregunta(true);
    try {
      await props.onCancelarPregunta(turno);
    } catch {
      // El fallo ya se dijo en el hilo; la pregunta se queda como estaba.
    } finally {
      setCancelandoPregunta(false);
    }
  }

  /**
   * Si hay dónde poner un archivo que se suelte ahora mismo. Es la misma
   * condición que pinta la lista de adjuntos, se escribe mirándola: con
   * una pregunta del agente sin contestar la caja se sustituye por ella,
   * un adjunto entraría sin verse.
   */

  /**
   * Que la cuenta no sirva o que el agente esté trabajando no bloquea:
   * adjuntar es preparar el mensaje, no mandarlo — el motivo por el que
   * no se puede mandar ya se dice al pie de la caja.
   */
  const puedeAdjuntar = () => !preguntaPendiente() || Boolean(props.permission);

  /**
   * La caja de escribir: componente y no nodo guardado, se monta en dos
   * sitios —centrada cuando la conversación está vacía, al pie cuando hay
   * hilo— (SYSTEM.md § Las reglas de Solid, regla 9). Cada montaje crea su
   * propio nodo para no dejar una de las dos ramas vacía.
   */

  /**
   * Las fuentes de la tarea: lo que ya lee y lo que entrará con el próximo
   * mensaje, en una sola fila. Separarlos en dos sitios obligaba a mirar dos
   * veces para saber qué alcanza esta tarea.
   */
  const fuentes = createMemo(() => {
    const vistas = new Map<string, Source>();
    for (const f of [...props.contexto, ...props.material]) {
      if (!vistas.has(f.id)) vistas.set(f.id, f);
    }
    return [...vistas.values()];
  });

  /**
   * Cuánto alto tapa la caja flotante, para dejárselo libre al hilo por
   * abajo. Se mide, no se supone: la caja crece con lo que se escribe y
   * también recibe colas, preguntas o permisos; con un número fijo, la
   * última línea de la conversación quedaba detrás justo cuando más alta
   * era, y sin error.
   */

  /**
   * `ResizeObserver` se pregunta antes de usarlo: jsdom no lo tiene y ahí
   * corre el guarda `mount-frontend`, que evalúa el bundle entero. Sin la guarda,
   * el primer render lanzaría y la app abriría con el esqueleto puesto.
   */
  const [altoDeLaCaja, setAltoDeLaCaja] = createSignal(0);
  const medirCaja = (el: HTMLDivElement) => {
    // Un cero no es una medida, es que todavía no hay layout: el `ref`
    // corre antes de que el elemento tenga caja, la primera lectura es 0
    // y el hueco reservado cae a 12 px hasta que el observador habla. Eso
    // es `scrollHeight` moviéndose ~120 px de golpe.

    // Con la caja montándose cada vez que una ventana toma el mando
    // (`Show` sobre `soloLectura`), eso parpadea al elegir ventana en
    // pantalla partida. Al no escribirlo, el valor anterior se conserva y
    // la geometría del hilo no cambia por activar una ventana.
    const alto = (el: HTMLDivElement) => {
      const medido = el.offsetHeight;
      if (medido > 0) setAltoDeLaCaja(medido);
    };
    // Con observador no se lee aquí: su primera entrega llega tras el layout
    // y antes del pintado, sin forzar uno en el tic del montaje.
    if (typeof ResizeObserver === "undefined") return alto(el);
    const ojo = new ResizeObserver(() => alto(el));
    ojo.observe(el);
    onCleanup(() => {
      ojo.disconnect();
      // Sin caja el hueco es cero: conservar la última medida al
      // desmontarse era lo que dejaba el botón de «Ir al final» flotando
      // en mitad del hilo, en pantalla partida la caja se va cuando la
      // ventana deja de mandar, y el botón se quedaba a la altura donde
      // la caja estaba. El valor se conserva mientras la caja existe —lo
      // que evita el parpadeo del cero previo al layout— y se suelta al desmontarse.
      setAltoDeLaCaja(0);
    });
  };

  const [menuAnchor, setMenuAnchor] = createSignal<DOMRect | null>(null);
  const measureMenu = () => setMenuAnchor(deps.composerBox?.getBoundingClientRect() ?? null);
  createEffect(on(menuOpen, (abierto) => {
    if (!abierto || !deps.composerBox) return;
    measureMenu();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measureMenu);
    observer?.observe(deps.composerBox);
    window.addEventListener("resize", measureMenu);
    onCleanup(() => {
      observer?.disconnect();
      window.removeEventListener("resize", measureMenu);
    });
  }));
  return { altoDeLaCaja, cajaDelHilo, cancelarPregunta, carpetaDeTerminal, entrada, entradaActiva, entradaOculta, fuentes, inputsDelHilo, interrumpirConCola, interruptibles, medirCaja, mensajeVisto, menuAnchor, modoAlMargen, modoTerminal, pieDeTerminal, preguntaPendiente, puedeAdjuntar, respondido, rielVisible, saltarAlMensaje, setEntrada, setSoltadoDe, teclearAlComando, tomarHilo };
}
