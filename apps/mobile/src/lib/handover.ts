/**
 * Cambiar el CLI (Claude, Codex, OpenCode) dentro de una tarea normal
 * (`provider_handoff_v1`). El motor es la autoridad: aquí solo se combina lo
 * que anuncia (`service_features`, `can_hand_over`, `hand_over_blocked`) y se
 * ordena el envío para que el consentimiento vaya antes del mensaje.
 */
import { canHandOver, PROVIDER_HANDOFF_FEATURE, type OpenedSession } from "@danil/protocol";

/** `allowed` y, si no, la clave del catálogo que explica el rechazo. */
export type HandoverGate = { allowed: boolean; reason: string | null };

/**
 * Si la tarea puede cambiar de CLI ahora. Solo bloquea un «no» que consta: el
 * de la máquina, el del motor o un turno en marcha. Un motor anterior, que no
 * anuncia la feature o contesta sin `can_hand_over`, es un «no»; que la
 * máquina aún no haya dicho nada, o que la tarea no se haya leído, no lo es:
 * al enviar contesta su motor. `remote` es una tarea con `remote_parent` (v1
 * las bloquea).
 */
export function handoverGate(input: {
  /** `null`: todavía no se leyó. */
  session: Pick<OpenedSession, "can_hand_over" | "hand_over_blocked"> | null | undefined;
  /** La sesión es una copia guardada: que no lo diga no es la respuesta del motor. */
  copied?: boolean;
  running: boolean;
  /** Lo que anuncia su máquina; `null`, todavía no se sabe (`Host.announced`). */
  features: readonly string[] | null | undefined;
  remote: boolean;
}): HandoverGate {
  const { session } = input;
  if (input.features && !input.features.includes(PROVIDER_HANDOFF_FEATURE)) return { allowed: false, reason: "chat.handover.unsupported" };
  if (input.remote) return { allowed: false, reason: "chat.handover.unsupported" };
  if (session?.hand_over_blocked) return { allowed: false, reason: session.hand_over_blocked };
  const unsaid = !session || (input.copied && session.can_hand_over === undefined);
  if (!unsaid && !canHandOver(session)) return { allowed: false, reason: "chat.handover.unsupported" };
  // `can_hand_over` no mira el turno vivo: ese rechazo solo aplica si lo demás permite.
  if (input.running) return { allowed: false, reason: "chat.handover.busy" };
  return { allowed: true, reason: null };
}

/** El traspaso confirmado y todavía no aplicado, atado a su tarea y a su CLI de origen (`null`: aún no se ha leído). */
export type PendingHandover = { to: string; from: string | null; task: string };

/**
 * El pendiente sigue vivo solo en su tarea y mientras la tarea siga en el CLI
 * desde el que se confirmó. `to` es que ya se aplicó; otro `from` es un cambio
 * de otro cliente. `current === null` es una lectura que todavía no llegó; si
 * se confirmó sin conocer el origen, lo fija la primera que llegue.
 */
export function livePending(pending: PendingHandover | null, task: string, current: string | null): PendingHandover | null {
  if (!pending || pending.task !== task) return null;
  if (current === null) return pending;
  if (pending.from === null) return current === pending.to ? null : { ...pending, from: current };
  return current === pending.from ? pending : null;
}

/**
 * El envío de un mensaje con traspaso confirmado: primero el consentimiento
 * (`set_session_provider`) y después el mensaje. Si el consentimiento falla,
 * el mensaje no sale. Un `!` no escribe la intención, y sin cambio de CLI no
 * se toca el motor. Sin saber con qué CLI sigue la tarea se pide igual: pedir
 * el que ya tiene no cambia nada. `onConsent` corre en cuanto el consentimiento quedó escrito,
 * aunque el turno falle después: el pendiente ya no es una promesa para el
 * próximo envío.
 */
export async function sendWithHandover<T>(input: {
  shell: boolean;
  /** El CLI confirmado en la hoja de modelo, si lo hay. */
  pending: string | null;
  /** El CLI con que sigue la tarea ahora (`session.provider`); `null`, no se sabe. */
  from: string | null;
  /** El CLI con que saldría este mensaje. */
  to: string;
  consent: (provider: string) => Promise<unknown>;
  onConsent?: () => void;
  send: () => Promise<T>;
}): Promise<T> {
  const changes = !input.shell && Boolean(input.pending) && input.pending === input.to && input.to !== input.from;
  if (changes) {
    await input.consent(input.to);
    input.onConsent?.();
  }
  return input.send();
}
