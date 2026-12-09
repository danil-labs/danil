const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
let lastTypingAt = Number.NEGATIVE_INFINITY;

/** Registra actividad reciente de tecleo en el composer para priorizar input sobre pintura de fondo. */
export function markTypingActivity(at = nowMs()): void {
  lastTypingAt = at;
}

export function msSinceTyping(at = nowMs()): number {
  return at - lastTypingAt;
}

export function isTypingActive(windowMs = 180, at = nowMs()): boolean {
  return at - lastTypingAt < windowMs;
}

export function resetTypingActivity(): void {
  lastTypingAt = Number.NEGATIVE_INFINITY;
}
