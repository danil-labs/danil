const JSON_LIKE = /^\{|^\[\s*[\]{["\d]|[{[]\s*"|"\s*:\s*["{[\d]|\[object \w+\]/;
const STACK_LIKE = /\.\w+:\d+:\d+|Traceback \(most recent|panicked at/;
const TOKEN = /^[\w.-]+$/;

/** `busy`, `command_failed`, `chat.error.x`: una sola pieza que no es una palabra escrita para alguien. */
const isCode = (text: string) =>
  TOKEN.test(text) && !text.endsWith(".") && (/[_.]\w/.test(text) || text === text.toLowerCase());

/** Quita las envolturas del transporte (`Error:`, `command_failed:`); un campo o un servidor delante se conserva. */
function withoutWrapper(text: string): string {
  for (;;) {
    const at = text.indexOf(":");
    const head = text.slice(0, Math.max(at, 0));
    if (head !== "Error" && !(/^executor_|_(?:failed|error)$/.test(head) && TOKEN.test(head))) return text;
    text = text.slice(at + 1).trim();
  }
}

/**
 * Lo que una persona puede leer de un texto que vino de otro lado, o `null` si es JSON, una pila o un
 * código. Quien pinta usa entonces la frase del catálogo; lo crudo solo sale con «Copiar detalle».
 */
export function plainSentence(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const given = raw.trim();
  if (JSON_LIKE.test(given) || STACK_LIKE.test(given)) return null;
  if (given.split("\n").some((line, i) => i > 0 && line.trimStart().startsWith("at "))) return null;
  const text = withoutWrapper(given.replace(/ ?\(([\w.]+)\)/g, (all, code: string) => (code.includes("_") && isCode(code) && code === code.toLowerCase() ? "" : all)));
  return text && !text.split(": ").every(isCode) ? text : null;
}
