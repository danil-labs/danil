let sealed = false;

/** Al terminar la sesión la ventana deja de guardar copias; se abre de nuevo al montar una sesión. */
export function sealSessionCopies(value: boolean) { sealed = value; }
export const sessionCopiesSealed = () => sealed;

/** Guarda una copia de la sesión en el equipo. Tras el cierre no escribe: una respuesta tardía la haría volver. */
export function writeSessionCopy(key: string, value: string) {
  if (!sealed) localStorage.setItem(key, value);
}
