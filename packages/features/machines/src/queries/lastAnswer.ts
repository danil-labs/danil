/**
 * Lo último que contestó cada máquina a las lecturas del composer que el relay
 * no guarda en su copia (`list_surfaces`, `list_providers`, `list_models`;
 * `MIRROR_COMMANDS` de `platform-client/src/machine.ts`). Con la máquina dormida, la caja
 * escribe con eso: no contestar no es no tener agentes, y enviar es lo que la
 * enciende. Se guarda acotado por `(scope, machine, key)` para que dos
 * organizaciones nunca mezclen cuentas.
 */
import { untrack } from "solid-js";
import { currentEdgeSession } from "../../../../platform-client/src/client.ts";
import { errorCode } from "../../../../ui/src/lib/errorCode.ts";
import { isMachineTransportError } from "../../../../ui/src/lib/machine-status.ts";
import { escribirPref, leerPref } from "../../../../session/src/prefs.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";

const KEY = "machines.last_answer";
const MAX_ENTRIES = 64;
/** Apagada, encendiéndose o desconectada de forma normal (`router.ts` / `machine-status.ts`). */
const ASLEEP = new Set(["machine_off", "machine_stopped", "machine_starting", "machine_suspended", "machine_unreachable"]);

export const asleep = (error: unknown) => ASLEEP.has(errorCode(error) ?? "") || isMachineTransportError(error);

export function clearLastAnswers(): void {
  escribirPref(KEY, {});
}

const orgContext = () => untrack(() => activeWorkspaceContext() ?? displayWorkspaceContext()) || currentEdgeSession() || null;

function slotOf(machine: string, key: string, scope?: string | null, ctx?: string | null): string {
  if (ctx) return scope ? `${ctx}\u0000${scope}\u0000${machine}\u0000${key}` : `${ctx}\u0000*\u0000${machine}\u0000${key}`;
  return scope ? `${scope}\u0000${machine}\u0000${key}` : `${machine}\u0000${key}`;
}

/** Lee la última respuesta recordada para `(org/context, scope, machine, key)` sin salir a la red. */
export function peekLastAnswer<T>(machine: string | null, key: string, scope?: string | null): T | undefined {
  if (!machine || machine === "local") return undefined;
  const store = leerPref<Record<string, unknown>>(KEY, {});
  const ctx = orgContext();
  const scoped = store[slotOf(machine, key, scope, ctx)];
  if (scoped !== undefined) return scoped as T;
  return undefined;
}

/**
 * Llama a `call` y guarda su respuesta para `(org/context, scope, machine)`. Si la máquina
 * duerme, contesta con la última guardada; sin ninguna, lanza el mismo fallo.
 */
export async function withLastAnswer<T>(
  machine: string | null,
  key: string,
  call: () => Promise<T>,
  scope?: string | null,
): Promise<T> {
  if (!machine || machine === "local") return call();
  const ctx = orgContext();
  const slot = slotOf(machine, key, scope, ctx);
  try {
    const value = await call();
    const current = leerPref<Record<string, unknown>>(KEY, {});
    const next: Record<string, unknown> = { ...current };
    // Mover al final para recorte LRU acotado por `MAX_ENTRIES`.
    delete next[slot];
    next[slot] = value;
    // En la web, al recargar con VM detenida `workspaceActivo()` puede ser aún `null` mientras el
    // contexto de organización (`ctx`) ya existe; guardar también bajo `(ctx, *, machine, key)`
    // hidrata esa misma organización sin cruzar jamás entre organizaciones distintas.
    if (ctx && scope) {
      const orgSlot = slotOf(machine, key, null, ctx);
      delete next[orgSlot];
      next[orgSlot] = value;
    }
    const keys = Object.keys(next);
    if (keys.length > MAX_ENTRIES) {
      for (const stale of keys.slice(0, keys.length - MAX_ENTRIES)) delete next[stale];
    }
    escribirPref(KEY, next);
    return value;
  } catch (error) {
    const saved = asleep(error) ? leerPref<Record<string, unknown>>(KEY, {})[slot] : undefined;
    if (saved === undefined) throw error;
    return saved as T;
  }
}
