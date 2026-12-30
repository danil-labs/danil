import ArrowDown from "lucide-solid/icons/arrow-down";
import FileText from "lucide-solid/icons/file-text";
import { Show } from "solid-js";
import { type PendingEdit } from "../../../../ui/src/lib/taskMentions";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { FileMachine } from "../../../../ui/src/fileMachine";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { Pressable } from "../../../../ui/src/Pressable";
import { type ChatProps } from "./chat-props";
import { createChatComposerBuffer } from "./chat-composer-buffer";
import { createChatComposerState } from "./chat-composer-state";
import { createChatComposerInput } from "./chat-composer-input";
import { createChatAttachments } from "./chat-attachments";
import { createChatBlocks } from "./chat-blocks";
import { createChatThreadWindow } from "./chat-thread-window";
import { createChatTurnState } from "./chat-turn-state";
import { createChatComposerPrompts } from "./chat-composer-prompts";
import { createChatComposerField } from "./chat-composer-field";
import { createChatComposer } from "./chat-composer";
import { createChatUserRow } from "./chat-user-row";
import { createChatThreadRow } from "./chat-thread-row";
import { createChatViewParts } from "./chat-view-parts";


export default function Chat(props: ChatProps) {
  let ancla: HTMLSpanElement | undefined;
  let campo: HTMLTextAreaElement | undefined;
  let reclamaElFoco = false;
  let mirror: HTMLDivElement | undefined;
  let entradaArchivo: HTMLInputElement | undefined;
  let pendingCaret: number | null = null;
  let pendingEdit: PendingEdit | undefined;
  const { actual, ajustarAlto, attachmentFailure, bloqueoDeSuperficie, cambiarModo, centrada, commandNames, copiado, copiando, dirigido, dismissed, efforts, elegido, esElVivo, escribible, esperaVisible, faltaUnanime, fieldSpans, forkeando, hasHighlight, hilo, listo, margenDelHilo, mostrarProyecto, opciones, pick, preguntaPlegada, preguntasPlegadas, presentation, razonamientos, respuestaRapida, saludo, setAttachmentFailure, setCaret, setCopiado, setCopiando, setDismissed, setForkeando, setPick, setPlegadaEn, setPreguntasPlegadas, reservarCajas, reservarGrande, cajasVisibles, cancelarCaja, ordenesOcultas, setRazonamientos, setSoltando, setTrabajos, skillNames, slashGroups, soltando, tomarCampo, trabajos, trigger, vacia, visualBudget } = createChatComposerState(props, { get campo() { return campo; }, set campo(v) { campo = v; }, get preguntaPendiente() { return preguntaPendiente; }, get reclamaElFoco() { return reclamaElFoco; }, set reclamaElFoco(v) { reclamaElFoco = v; } });
  const composerBuffer = createChatComposerBuffer({ input: () => props.input, conversation: () => props.conversacion, draftKey: () => props.draftKey, getElement: () => campo, onInput: (value, inputType, edit) => props.onInput(value, inputType, edit), onFlushDraft: (key, value) => props.onFlushDraft?.(key, value) });

  const { habilitada, insertSuggestion, mensajesNuevos, menuOpen, picked, suggestions, suggestionsTruncated } = createChatComposerInput(props, { dismissed, hilo, pick, setCaret, slashGroups, trigger, vacia, get bloqueDeLectura() { return bloqueDeLectura; }, get campo() { return campo; }, set campo(v) { campo = v; }, get origen() { return origen; }, get pendingCaret() { return pendingCaret; }, set pendingCaret(v) { pendingCaret = v; }, get reclamaElFoco() { return reclamaElFoco; }, set reclamaElFoco(v) { reclamaElFoco = v; }, get setFirstChunk() { return setFirstChunk; }, get shownFrom() { return shownFrom; } });

  const { abrirFork, copiarMensaje, elegirArchivos, forkAgentChoice, forkDesde, forkTurn, mandar, pegar, setForkAgentChoice, setForkTurn, ultimoEscrito } = createChatAttachments(props, { composerBuffer, copiando, forkeando, hilo, listo, setAttachmentFailure, setCopiado, setCopiando, setForkeando, reservarCajas, reservarGrande, setSoltando, get ancla() { return ancla; }, set ancla(v) { ancla = v; }, get entrada() { return entrada; }, get entradaActiva() { return entradaActiva; }, get puedeAdjuntar() { return puedeAdjuntar; }, get teclearAlComando() { return teclearAlComando; } });
  const { activityBlocked, bloqueDeLectura, bloques, claveFila, clavesDelHilo, handoffStarting, isCurrentActivity, searchMessages } = createChatBlocks(props, { razonamientos, setRazonamientos, setTrabajos, trabajos });
  const { chunks, origen, pedirAntiguos, setFirstChunk, shownFrom, volverAReciente, watchOlder } = createChatThreadWindow(props, { bloqueDeLectura, bloques, clavesDelHilo, hilo });

  let elContenido: HTMLElement | undefined;
  let composerBox: HTMLDivElement | undefined;
  const { altoDeLaCaja, cajaDelHilo, cancelarPregunta, carpetaDeTerminal, entrada, entradaActiva, entradaOculta, inputsDelHilo, interrumpirConCola, interruptibles, medirCaja, mensajeVisto, menuAnchor, modoAlMargen, modoTerminal, pieDeTerminal, preguntaPendiente, puedeAdjuntar, respondido, rielVisible, saltarAlMensaje, setEntrada, setSoltadoDe, teclearAlComando, tomarHilo } = createChatTurnState(props, { bloques, hilo, menuOpen, origen, searchMessages, setFirstChunk, shownFrom, get composerBox() { return composerBox; }, set composerBox(v) { composerBox = v; }, get elContenido() { return elContenido; }, set elContenido(v) { elContenido = v; } });

  const { MenuDeSugerencias, PermisoDeLaCaja, PreguntaDeLaCaja } = createChatComposerPrompts(props, { cancelarPregunta, insertSuggestion, menuAnchor, menuOpen, picked, preguntaPendiente, preguntaPlegada, setPlegadaEn, suggestions, suggestionsTruncated, trigger });

  const { CampoDeLaCaja } = createChatComposerField(props, { ajustarAlto, cambiarModo, composerBuffer, dirigido, entrada, entradaActiva, entradaOculta, escribible, fieldSpans, habilitada, hasHighlight, insertSuggestion, interrumpirConCola, interruptibles, mandar, menuOpen, modoTerminal, pegar, picked, setCaret, setDismissed, setEntrada, setPick, setSoltadoDe, suggestions, teclearAlComando, tomarCampo, get mirror() { return mirror; }, set mirror(v) { mirror = v; }, get pendingCaret() { return pendingCaret; }, set pendingCaret(v) { pendingCaret = v; }, get pendingEdit() { return pendingEdit; }, set pendingEdit(v) { pendingEdit = v; } });

  const { Caja } = createChatComposer(props, { CampoDeLaCaja, MenuDeSugerencias, PermisoDeLaCaja, PreguntaDeLaCaja, actual, attachmentFailure, bloqueoDeSuperficie, cambiarModo, carpetaDeTerminal, composerBuffer, efforts, elegido, elegirArchivos, entradaActiva, faltaUnanime, listo, mandar, modoAlMargen, modoTerminal, mostrarProyecto, opciones, preguntaPendiente, preguntaPlegada, presentation, setSoltadoDe, cajasVisibles, cancelarCaja, ordenesOcultas, get campo() { return campo; }, set campo(v) { campo = v; }, get composerBox() { return composerBox; }, set composerBox(v) { composerBox = v; }, get entradaArchivo() { return entradaArchivo; }, set entradaArchivo(v) { entradaArchivo = v; } });

  const { filaDeUsuario } = createChatUserRow(props, { claveFila, commandNames, copiado, copiando, copiarMensaje, presentation, skillNames });

  const { filaDelHilo } = createChatThreadRow(props, { abrirFork, activityBlocked, bloques, copiado, copiando, copiarMensaje, esElVivo, filaDeUsuario, forkeando, handoffStarting, isCurrentActivity, opciones, origen, pieDeTerminal, preguntasPlegadas, respondido, respuestaRapida, setPreguntasPlegadas, setTrabajos, shownFrom, trabajos, ultimoEscrito, visualBudget, volverAReciente });

  const { CabeceraDelEncargado, CapaDeLaCaja, DialogoDeContinuacion, HiloConScroll } = createChatViewParts(props, { Caja, altoDeLaCaja, bloques, cajaDelHilo, centrada, chunks, filaDelHilo, forkAgentChoice, forkDesde, forkTurn, forkeando, hilo, inputsDelHilo, margenDelHilo, medirCaja, mensajeVisto, mostrarProyecto, origen, preguntaPendiente, presentation, rielVisible, saltarAlMensaje, saludo, setForkAgentChoice, setForkTurn, tomarHilo, watchOlder, get elContenido() { return elContenido; }, set elContenido(v) { elContenido = v; } });

  return (
    <FileMachine.Provider value={() => props.machine}>
      <DialogoDeContinuacion />
      {/* Mide la caja de la conversación: el padre es su ventana del reparto. */}
      <span ref={ancla} class="hidden" aria-hidden="true" />
      {/* El velo cubre solo esta conversación, la que recibe al soltar. Va fijo con
          la medida de su caja: el padre no siempre es `relative`. Sin
          `pointer-events`: un nodo capturando el puntero estorbaría al `leave`. */}
      <Show when={!props.soloLectura && soltando()}>
        {(caja) => (
        <div
          class="pointer-events-none fixed z-50 grid place-items-center rounded-md bg-black/40 p-6"
          style={{ left: `${caja().left}px`, top: `${caja().top}px`, width: `${caja().width}px`, height: `${caja().height}px` }}
          aria-hidden="true"
        >
          <div class="flex items-center gap-2 rounded-lg border-2 border-dashed border-primary bg-surface px-4 py-3 shadow-lg">
            <FileText size={16} class="shrink-0 text-primary" />
            <span class="text-sm font-medium">{t("chat.drop.hint")}</span>
          </div>
        </div>
        )}
      </Show>

    {/* El composer vive fuera del estado de carga del hilo para que nunca se
        desmonte ni parpadee al abrir una tarea o adoptar una nueva. */}
    <div class="relative flex min-h-0 flex-1 flex-col">
    <Show
      when={!props.cargando || props.msgs.length > 0 || Boolean(props.activities?.length)}
      fallback={
        <div
          class={cn("min-h-0 flex-1 overflow-hidden", margenDelHilo)}
          style={{ "padding-bottom": `${altoDeLaCaja() + 12}px` }}
        >
          {/* El armazón está siempre —es lo que reserva el sitio de la caja y
              del final del hilo—; lo que espera al umbral son las barras. */}
          <div
            class={cn(
              "mx-auto flex h-full w-full flex-col justify-end gap-6",
              "max-w-[740px]",
            )}
          >
            <Show when={esperaVisible()}>
              <Skeleton live class="ml-auto h-9 w-[40%] rounded-lg" />
              <Skeleton filas={4} class="h-4 rounded-sm" />
              <Skeleton class="ml-auto h-9 w-[28%] rounded-lg" />
              <Skeleton filas={2} class="h-4 rounded-sm" />
            </Show>
          </div>
        </div>
      }
    >
      <Show when={props.masRecientes}><Pressable class="shrink-0 py-2 text-xs text-primary underline" onClick={volverAReciente}>{t("chat.history.latest")}</Pressable></Show>
      {props.coordinator}
      <CabeceraDelEncargado />
      <HiloConScroll />

      <Show when={props.estadoAntiguos === "loading" || props.estadoAntiguos === "failed"}>
        <div class="absolute top-2 left-1/2 z-30 -translate-x-1/2 rounded-full border border-border bg-surface-raised px-3 py-1 text-xs shadow-sm" role={props.estadoAntiguos === "failed" ? "alert" : "status"}>
          <Show when={props.estadoAntiguos === "failed"} fallback={t("chat.history.older_loading")}>
            {t("chat.history.older_failed")}{" "}
            <Pressable class="text-primary underline" onClick={() => void pedirAntiguos()}>{t("chat.history.older_retry")}</Pressable>
          </Show>
        </div>
      </Show>

      {/* El botón solo existe mientras haga falta —si el final ya se ve,
          no hay nada que ofrecer—; `alFondo` cubre también «estás cerca»
          para no parpadear a los veinte píxeles. Un control único cambia
          de rótulo en vez de dos que se turnarían el sitio, y ese rótulo
          es el nombre accesible: sin `aria-label` aparte no hay dos textos
          que revisar. Lo que no es respuesta no cuenta: «0 nuevos» mentiría. */}
      <Show when={!hilo.alFondo()}>
        {(() => {
          const rotulo = () =>
            mensajesNuevos() > 0
              ? t("chat.thread.new_messages", { count: mensajesNuevos() })
              : t("chat.thread.to_bottom");
          return (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => hilo.bajar()}
              title={rotulo()}
              // Pegado justo sobre el borde superior de la caja (que ya trae `pt-3`
              // dentro de `altoDeLaCaja`) para no flotar sobre el texto o las sugerencias.
              style={{ bottom: `${Math.max(4, altoDeLaCaja() - 4)}px` }}
              class="absolute left-1/2 z-30 -translate-x-1/2 rounded-full border border-border-strong bg-surface-raised pr-2.5 pl-3 shadow-md"
            >
              <span class="whitespace-nowrap">{rotulo()}</span>
              <ArrowDown size={14} aria-hidden="true" class="shrink-0" />
            </Button>
          );
        })()}
      </Show>
    </Show>

      {/* La caja flota sobre el hilo, no debajo: el hueco
          medido desde arriba es lo que mantiene legible la última línea,
          no un hueco supuesto ni un degradado. La capa ocupa la celda
          entera para contener preguntas altas, pero solo su caja recibe
          puntero. Una pregunta pendiente no desaparece con otra ventana
          activa: la propia tarjeta activa su ventana al interactuar. */}
      <CapaDeLaCaja />
    </div>
    </FileMachine.Provider>
  );
}
