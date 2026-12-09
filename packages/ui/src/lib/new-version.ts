/**
 * A newer deploy of the web under a tab that is already open: the chunks this tab names are gone.
 *
 * Whoever holds work a reload would lose says so here, and whoever keeps work across a reload saves
 * it here, so the page can reload by itself (`packages/shell/src/web/chunk-reload.ts`) or by hand
 * (the update notice, «Recargar» on a failure) without losing it.
 *
 * Imports nothing: the web entry loads it before its first chunk, and `node --test` loads it as is.
 */

/** How Chrome, Firefox and Safari say a module did not arrive, and how Vite says a chunk's stylesheet did not. */
const CHUNK_FAILURE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

/** A chunk that did not arrive, as opposed to a module that arrived and threw. */
export function isChunkLoadError(error: unknown) {
  const message = typeof error === "string" ? error : (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" && CHUNK_FAILURE.test(message);
}

const savers = new Set<() => void>();
let holds = 0;

/** Work a reload would lose is in flight (an upload, a send): the page does not reload by itself until the returned function runs. */
export function holdReload() {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
  };
}

/** Whether something in flight forbids reloading by itself right now. */
export const reloadHeld = () => holds > 0;

/** `save` keeps its work across a reload (the composer's drafts); the returned function unregisters it. */
export function keepBeforeReload(save: () => void) {
  savers.add(save);
  return () => void savers.delete(save);
}

/** Runs every saver; one that throws does not stop the others. */
export function saveBeforeReload() {
  for (const save of savers) {
    try {
      save();
    } catch {
      // Without storage that draft is not kept; the others still are.
    }
  }
}

/** Reload by hand toward the new version, keeping what the savers keep. */
export function reloadForNewVersion() {
  saveBeforeReload();
  globalThis.location?.reload();
}

type ChunkReloadHook = {
  notifyFailed: (error: unknown) => void;
  reloading: () => boolean;
};

let chunkReloadHook: ChunkReloadHook | null = null;

/** Registra el guard de recarga de chunks de la web sin que `ui` importe `shell`. */
export function registerChunkReloadHook(hook: ChunkReloadHook | null) {
  chunkReloadHook = hook;
}

/** Avisa al guard de recarga si un componente atrapó un chunk obsoleto en su frontera. */
export function notifyChunkFailure(error: unknown) {
  if (isChunkLoadError(error)) chunkReloadHook?.notifyFailed(error);
}

/** `true` si la página ya inició una recarga automática por chunk obsoleto. */
export function isChunkReloading(): boolean {
  return chunkReloadHook?.reloading() ?? false;
}
