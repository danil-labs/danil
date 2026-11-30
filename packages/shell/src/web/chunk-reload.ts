/**
 * A chunk the edge does not serve: right after a deploy the new page can ask for one that is not
 * there yet (2026-11-30: `/assets/phrases-*.js` for about a minute), and an old tab can ask for one
 * a later deploy removed.
 *
 * While the web boots nothing is on screen to lose, so the page reloads by itself once. A
 * `sessionStorage` marker keeps that to one reload per window, and a boot that gets through clears
 * it, so the next deploy heals the same way. After the boot this page never reloads by itself: a
 * later failure goes to the update notice or to whoever asked for the chunk, so a chunk that keeps
 * failing cannot loop. Only chunks count: a module that arrived and threw is not fixed by a reload.
 *
 * Web only: the entry (`apps/desktop/src/web/bootstrap.ts`) installs it before its first chunk.
 * Desk serves its chunks from disk and does not load this module.
 */

/** Kept from the former `stale-reload.ts`: a tab open across this deploy still counts its reload. */
export const CHUNK_RELOAD_KEY = "terminus.web.reloaded-at";
/** A failure this soon after the automatic reload is the same outage: the page shows its error. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

/** How Chrome, Firefox and Safari say a module did not arrive, and how Vite says a chunk's stylesheet did not. */
const CHUNK_FAILURE = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

type Marker = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Page = { store: () => Marker; now: () => number; reload: () => void };

/** A chunk that did not arrive, as opposed to a module that arrived and threw. */
export function isChunkLoadError(error: unknown) {
  const message = typeof error === "string" ? error : (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" && CHUNK_FAILURE.test(message);
}

/** The guard of one page load; the tab's `sessionStorage` carries the marker to the next one. */
export function chunkReloadGuard(page: Page) {
  let reloading = false;
  let booted = false;
  let stale: (() => boolean) | undefined;
  return {
    /** Whether the failure was handled: if so the import settles quietly, otherwise it rejects into the page. */
    chunkFailed(error: unknown): boolean {
      if (!isChunkLoadError(error)) return false;
      if (reloading) return true;
      if (booted) return stale?.() ?? false;
      try {
        const store = page.store();
        const now = page.now();
        if (now - Number(store.getItem(CHUNK_RELOAD_KEY) ?? Number.NEGATIVE_INFINITY) < CHUNK_RELOAD_WINDOW_MS) return false;
        store.setItem(CHUNK_RELOAD_KEY, String(now));
      } catch {
        // Without a marker nothing would stop a loop: the page shows its error instead.
        return false;
      }
      reloading = true;
      page.reload();
      return true;
    },
    /** The app or the billing page is up. `onStale` takes a later failure (the update notice) and says whether it did. */
    bootSucceeded(onStale?: () => boolean) {
      if (reloading) return;
      booted = true;
      stale = onStale;
      try {
        page.store().removeItem(CHUNK_RELOAD_KEY);
      } catch {
        // Without storage there is no marker to clear.
      }
    },
    reloading: () => reloading,
  };
}

let current: ReturnType<typeof chunkReloadGuard> | undefined;

/** Vite announces every chunk it could not load with `vite:preloadError`; preventing it settles the import. */
export function watchChunkErrors(page: Window) {
  const guard = chunkReloadGuard({ store: () => page.sessionStorage, now: () => Date.now(), reload: () => page.location.reload() });
  current = guard;
  page.addEventListener("vite:preloadError", event => {
    if (guard.chunkFailed((event as Event & { payload?: unknown }).payload)) event.preventDefault();
  });
}

/** The boot got through: clears the marker and, from now on, a gone chunk goes to `onStale` instead of a reload. */
export const chunkBootSucceeded = (onStale?: () => boolean) => current?.bootSucceeded(onStale);

/** The page is already reloading for a chunk: whoever asked for it keeps the loading frame instead of an error. */
export const chunkReloadPending = () => current?.reloading() ?? false;
