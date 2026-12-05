export { createCooldown, RETURN_COOLDOWN_MS } from "../../../../ui/src/lib/cooldown.ts";

type MachineLike = { local?: boolean; on?: boolean; features?: readonly string[] };

/**
 * Con el índice de estado ligero (`light_state_v1`) los turnos vivos se reconcilian por eventos. En Web no hay
 * máquina `local`: cuentan las máquinas conectadas.
 */
export function eventDrivenTurns(machines: readonly MachineLike[]): boolean {
  // `list_active_turns` se lee en todas las máquinas conectadas: basta una sin el índice para necesitar el sondeo.
  const relevant = machines.filter((m) => m.local || m.on);
  return relevant.length > 0 && relevant.every((m) => m.features?.includes("light_state_v1") === true);
}

/** El respaldo por sondeo solo corre con la pestaña a la vista. */
export const tabVisible = (doc: Pick<Document, "visibilityState"> | undefined = typeof document === "undefined" ? undefined : document): boolean =>
  doc === undefined || doc.visibilityState === "visible";

/**
 * Una llamada en vuelo y, como mucho, una más al terminar si llegaron otras mientras tanto: una ráfaga de avisos
 * relee una vez y la última petición nunca se pierde. Un fallo no corta la cadena.
 */
export function coalesce(run: () => Promise<unknown> | unknown): () => Promise<void> {
  let current: Promise<void> | null = null;
  let trailing: Promise<void> | null = null;
  const start = (): Promise<void> => {
    const running: Promise<void> = (async () => { try { await run(); } catch { /* lo cuenta quien corre */ } })()
      .finally(() => { if (current === running) current = null; });
    current = running;
    return running;
  };
  return () => {
    if (!current) return start();
    trailing ??= current.then(() => { trailing = null; return current ?? start(); });
    return trailing;
  };
}
