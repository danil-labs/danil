import { createContext, useContext } from "solid-js";

export type FileMachineOptions = { headers: Record<string, string> };

/**
 * La máquina de la tarea cuyo chat se pinta; `undefined` es la de la ventana.
 * Una ruta del mensaje es de su disco, y una orden con solo `path` iría al
 * motor de la ventana: la máquina sale solo de esta cabecera (`router.ts`).
 */
export const FileMachine = createContext<() => string | undefined>(() => undefined);

/** Las opciones de `invoke` para leer un archivo que nombra el chat, en su máquina. */
export function useFileMachine(): () => FileMachineOptions | undefined {
  const machine = useContext(FileMachine);
  return () => {
    const id = machine();
    return id ? { headers: { "x-terminus-machine": id } } : undefined;
  };
}

/**
 * Los bytes enteros de un archivo que nombra el chat, si está en un árbol de
 * su tarea (`tree_read_part`); `null` si no. Lo da la celda de la tarea, que
 * sabe su proyecto y su sesión; fuera de una tarea no hay lector.
 */
export type FileBytesReader = (path: string) => Promise<{ bytes: Uint8Array; mime: string } | null>;
export const FileBytesSource = createContext<FileBytesReader | undefined>(undefined);
