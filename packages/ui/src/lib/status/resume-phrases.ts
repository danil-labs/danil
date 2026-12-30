/**
 * Frases canónicas de fallos permanentes de reanudación (única fuente compartida entre
 * `resolve.ts`, `words.ts` y `words-en.ts` sin arrastrar el diccionario completo al bundle web).
 */
export const RESUME_FAILURE_PHRASES = {
  es: {
    "chat.resume.missing":
      "Esta tarea no tiene un identificador de sesión recuperable. Usa «Continuar en nueva tarea» para adjuntar el chat a otra sesión.",
    "chat.resume.home_changed":
      "La cuenta elegida usa otro almacén de sesiones. Vuelve a la cuenta anterior o usa «Continuar en nueva tarea».",
  },
  en: {
    "chat.resume.missing":
      "This task has no recoverable session identifier. Use “Continue in a new task” to attach the chat to another session.",
    "chat.resume.home_changed":
      "The selected account uses a different session store. Switch back to the previous account or use “Continue in a new task”.",
  },
} as const;
