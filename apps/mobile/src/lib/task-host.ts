/**
 * Qué `Host` usa una tarea de Móvil (`hostOf(id, workspace)` de `machines.tsx`), sin React: se prueba en Node.
 * Nunca devuelve el enlace de otra organización (SEC-3): `hosts` solo trae las de la organización activa, y la
 * máquina de una tarea de otra organización solo se alcanza por su fijación con el contexto con que se resolvió.
 */
import type { Host } from "./hosts";

export type TaskHostInput = {
  /** Las de la organización activa (y el bridge). */
  hosts: readonly Host[];
  /** El contexto de esa lista (`plane.scope`). */
  listedContext: string | undefined;
  /** `true`/`false`: el workspace está o no en el directorio de la activa; `null`: aún no se sabe. */
  ofActive: (workspace: string) => boolean | null;
  /** El contexto con que se resolvió la máquina de esa tarea, si se resolvió. */
  resolved: (id: string, workspace: string) => string | undefined;
  /** El `Host` fijado de otra organización, mientras siga fijado. */
  pinnedHost: (id: string, context: string) => Host | undefined;
};

export function taskHostOf(input: TaskHostInput, id: string, workspace?: string): Host | undefined {
  const listed = () => input.hosts.find((h) => h.id === id);
  if (!workspace) return listed();
  const context = input.resolved(id, workspace);
  // Resuelta con el contexto de la lista (workspace fuera del directorio, p. ej. recién creado): es la de la lista.
  if (context !== undefined) return context === input.listedContext ? listed() : input.pinnedHost(id, context);
  return input.ofActive(workspace) === true ? listed() : undefined;
}
