import type { Msg } from "../screens/Chat.tsx";

// Persisted transcript pieces use `${turn id}:${piece}`.
export function savedActivityTurn(message: Msg) {
  const separator = message.clave?.lastIndexOf(":") ?? -1;
  return separator > 0 ? message.clave!.slice(0, separator) : message.avanceDe || message.turno;
}

const acceptedInput = (message: Msg) => message.role === "user" && !message.permission && !message.respuestas && !message.shell;
const settledAgent = (message: Msg) =>
  message.role === "agent"
  && (message.duration_ms !== undefined || (Boolean(message.turno) && Boolean(message.preguntas?.length) && !message.nativeMessageId));

/** Presentation position only: a captured input never grants ownership of saved responses. */
export class ActivityAnchor {
  private input: Msg | null = null;
  private inputTurnId: string | null = null;
  private hasAcceptedInput = false;
  private outputObserved = false;
  private pinned = false;
  constructor(snapshot: readonly Msg[] | null) {
    if (snapshot) this.reconcile(snapshot, false);
  }
  /** An injected message keeps its row: the engine still names the turn's first input. */
  pinInputTurn(turnId: string | null) {
    this.bindInputTurn(turnId);
    this.pinned = true;
  }
  bindInputTurn(turnId: string | null | undefined): boolean {
    const clean = turnId?.trim() || null;
    if (this.pinned || !clean || this.inputTurnId === clean) return false;
    this.inputTurnId = clean;
    this.hasAcceptedInput = true;
    return true;
  }
  observe(message: Msg, previous?: Msg) {
    // A system line (sources that joined, a notice) is not the turn answering: the message may still be on its way.
    if (!acceptedInput(message)) { if (message.role === "agent" || message.paso || message.meta === "usó") this.outputObserved = true; return; }
    if (this.input === previous || !this.outputObserved) {
      this.input = message;
      this.hasAcceptedInput = true;
    }
  }
  reconcile(snapshot: readonly Msg[], prepend: boolean) {
    if (prepend || this.hasAcceptedInput) return;
    for (let i = snapshot.length - 1; i >= 0; i--) {
      const message = snapshot[i];
      if (acceptedInput(message)) {
        this.input = message;
        return;
      }
      // Never reach back across an already-settled agent turn to steal the previous
      // turn's user prompt as anchor (e.g. an autonomous timer wakeup with no user input).
      if (settledAgent(message)) return;
    }
  }
  inherit(other: ActivityAnchor) {
    if (!this.inputTurnId && other.inputTurnId) {
      this.inputTurnId = other.inputTurnId;
      this.hasAcceptedInput = true;
    }
    if (this.hasAcceptedInput || (this.input && !other.hasAcceptedInput)) return;
    this.input = other.input;
    this.hasAcceptedInput = other.hasAcceptedInput;
    this.outputObserved ||= other.outputObserved;
  }
  position(visible: readonly Msg[]): number {
    if (this.inputTurnId) {
      const boundPos = visible.findIndex(
        (message) => acceptedInput(message) && (message.turno === this.inputTurnId || savedActivityTurn(message) === this.inputTurnId),
      );
      if (boundPos >= 0) return boundPos + 1;
    }
    const input = this.input;
    if (!input) return -1;
    const pos = visible.findIndex(message => acceptedInput(message) && (message === input ||
      Boolean(input.clave && message.clave === input.clave) || Boolean(input.turno && message.turno === input.turno)));
    return pos >= 0 ? pos + 1 : -1;
  }
  before(visible: readonly Msg[]): Msg | undefined {
    const pos = this.position(visible);
    return pos >= 0 ? visible[pos] : undefined;
  }
}
