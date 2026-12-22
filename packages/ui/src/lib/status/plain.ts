/** Un código solo: `busy`, `command_failed`, `chat.error.x`. */
const CODE_ALONE = /^(?:[a-z0-9]+(?:[_.-][a-z0-9]+)*|\w+(?:[_.]\w+)+)$/;
/** Códigos con guion bajo delante de otra cosa: un nombre de servidor no lo lleva y se conserva. */
const CODE_PREFIX = /^(?:Error:\s*|(?=[^:\s]*_)[\w.]+:\s*)+/;
const CODE_IN_PARENS = /\s*\((?=[^)\s]*_)[\w.]+\)/g;
const JSON_LIKE = /^\s*(?:\{|\[\s*[\]{["\d])|[{[]\s*"|"\s*:\s*["{[\d]|\[object \w+\]/;
const STACK_LIKE = /(?:^|\n)\s*at\s+\S+|\.\w+:\d+:\d+|Traceback \(most recent|panicked at/;

/**
 * Lo que una persona puede leer de un texto que vino de otro lado, o `null` si es JSON, una pila o un
 * código. Quien pinta usa entonces la frase del catálogo; lo crudo solo sale con «Copiar detalle».
 */
export function plainSentence(raw: unknown): string | null {
  if (typeof raw !== "string" || JSON_LIKE.test(raw) || STACK_LIKE.test(raw)) return null;
  const text = raw.trim().replace(CODE_PREFIX, "").replace(CODE_IN_PARENS, "").trim();
  return text && !CODE_ALONE.test(text) ? text : null;
}
