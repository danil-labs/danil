export type ComposerLayoutInput = {
  /** Number of messages currently in the thread. */
  messageCount: number;
  /** Conversation id: "" for a blank new-task draft, provisional or real id once started. */
  conversation: string;
  /** Pre-created task with zero turns that has not started and is not loading. */
  unstarted: boolean;
  /** A turn, send, or shell command is starting or running in this conversation. */
  busy: boolean;
  /** Active turn is stopping. */
  stopping: boolean;
  /** Persisted transcript is currently loading. */
  loading: boolean;
  /** Any observed turn activity is present in this conversation. */
  hasActivity: boolean;
  /** A live shell command card is attached to this conversation. */
  hasTerminal: boolean;
  /** Waiting for the target machine to wake or connect for a send. */
  hasMachineWait: boolean;
  /** A queued handoff is pending on this conversation. */
  hasHandoff: boolean;
};

export type ComposerLayout = {
  /** Thread has no messages and no send, turn, command, or load in flight. */
  empty: boolean;
  /** Composer sits centered in the empty-task state (blank draft or unstarted task). */
  centered: boolean;
  /** Project/folder picker row is rendered under the composer. */
  showProjectPicker: boolean;
};

/**
 * Single owner for whether the composer is empty, centered, and showing the
 * folder picker. Any in-flight send/turn/load or started conversation hides
 * the folder picker and anchors the composer at the bottom in one step.
 */
export function computeComposerLayout(input: ComposerLayoutInput): ComposerLayout {
  const inFlight =
    input.busy
    || input.stopping
    || input.loading
    || input.hasActivity
    || input.hasTerminal
    || input.hasMachineWait
    || input.hasHandoff;
  const empty = input.messageCount === 0 && !inFlight;
  const centered = empty && (input.conversation === "" || input.unstarted);
  return { empty, centered, showProjectPicker: centered };
}

export function supportsNativeFieldSizing(): boolean {
  return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");
}

export type ComposerHeightElement = {
  value: string;
  style: { height: string };
  readonly scrollHeight: number;
};

/**
 * Ajusta el alto del textarea evitando `height = "auto"` al teclear hacia adelante;
 * solo reinicia el alto si el texto pudo encoger (borrado, reemplazo o cambio de ancho)
 * y siempre restaura la altura medida tras reiniciarla.
 */
export function createComposerHeightController(maxHeightPx = 180) {
  let ultimoAlto = 0;
  let ultimoValor = "";
  let ultimoAncho = -1;
  return {
    reset() {
      ultimoAlto = 0;
      ultimoValor = "";
      ultimoAncho = -1;
    },
    adjust(el: ComposerHeightElement | undefined, ancho: number, forzarEncoger = false) {
      if (!el) return;
      const valor = el.value;
      if (!valor) {
        if (el.style.height !== "") el.style.height = "";
        ultimoAlto = 0;
        ultimoValor = "";
        return;
      }
      const puedeEncoger = forzarEncoger || ancho !== ultimoAncho || !valor.startsWith(ultimoValor);
      ultimoValor = valor;
      ultimoAncho = ancho;
      if (!puedeEncoger && ultimoAlto > 0 && ultimoAlto >= maxHeightPx) {
        return;
      }
      if (!puedeEncoger && ultimoAlto > 0 && !valor.includes("\n") && ancho > 0 && valor.length * 10 < ancho) {
        return;
      }
      const reinicioAlto = puedeEncoger && el.style.height !== "";
      if (reinicioAlto) el.style.height = "auto";
      const medido = el.scrollHeight;
      if (medido > 0 && (reinicioAlto || medido !== ultimoAlto)) {
        ultimoAlto = medido;
        el.style.height = `${medido}px`;
      }
    },
  };
}
