/**
 * A chunk the edge does not serve: right after a deploy the new page can ask for one that is not
 * there yet (2026-11-30: `/assets/phrases-*.js` for about a minute), and an old tab can ask for one
 * a later deploy removed.
 *
 * While the web boots nothing is on screen to lose, so the page reloads by itself once and the import
 * settles quietly. Once the app is up the import is **never** settled quietly: Vite resolves a
 * prevented import to `undefined`, and whoever asked for it broke on that (2026-12-08: «Cannot
 * destructure property 'sendWithHandover'» on sending, empty rail sections). The import rejects
 * with its own error, and a moment later, once whoever asked put its work back (a send returns its
 * text to the box), the page reloads by itself if nothing is in flight (`holdReload`), after saving
 * what the savers keep (`keepBeforeReload`: the composer's drafts). Otherwise the update notice says
 * it, and the failure reads «Hay una versión nueva de Danil. Recarga la página.».
 *
 * It never loops, because three rules bound it:
 * - **Per load:** a load reloads at most once, and a load that declined never reloads by itself
 *   again, however long its in-page retries run.
 * - **Per deploy:** the `sessionStorage` marker records when and which deploy (the entry's URL)
 *   reloaded. That deploy does not reload again, and another one waits out the window.
 * - **After the boot:** a boot that gets through clears the marker of a boot reload, so the next
 *   deploy heals the same way. The marker of a reload after the boot stays while the same deploy
 *   loads again (a cached page), so that deploy reloads by itself once, not on every failure.
 *
 * Only chunks count: a module that arrived and threw is not fixed by a reload.
 *
 * Web only: the entry (`apps/desktop/src/web/bootstrap.ts`) installs it before its first chunk.
 * Desk serves its chunks from disk and does not load this module.
 */
import { readCompatStorage, removeCompatStorage, writeCompatStorage } from "../../../ui/src/lib/legacyCompat.ts";
import { isChunkLoadError, registerChunkReloadHook, reloadHeld, saveBeforeReload } from "../../../ui/src/lib/new-version.ts";

export { isChunkLoadError };

/** Marca por pestaña para limitar la recarga automática de chunks tras un despliegue (lectura dual 90 d). */
export const CHUNK_RELOAD_KEY = "danil.web.reloaded-at";
/** A failure this soon after the automatic reload is the same outage: the page shows its error. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;
/** After the boot, how long whoever asked for the chunk has to put its work back before the page reloads. */
export const CHUNK_SETTLE_MS = 150;
/** Ends the marker of a reload after the boot: the boot of the same deploy keeps it. */
const AFTER_BOOT = "#after-boot";

type Marker = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/**
 * `build` names the deploy of this load: the URL of its entry, whose name changes with every deploy.
 * `later` runs after the import settled, `held` says something in flight forbids a reload, `save` keeps what the savers keep.
 */
type Page = {
  store: () => Marker;
  now: () => number;
  reload: () => void;
  build: string;
  later?: (run: () => void, ms: number) => void;
  held?: () => boolean;
  save?: () => void;
};

/** The deploy a marker (`<time> <build>[#after-boot]`, or only the time from the former handler) names. */
function markedBuild(marker: string) {
  const [, ...rest] = marker.split(" ");
  const build = rest.join(" ");
  return build.endsWith(AFTER_BOOT) ? build.slice(0, -AFTER_BOOT.length) : build;
}

/** Whether a marker forbids another reload. */
function spent(marker: string | null, now: number, build: string) {
  if (marker === null) return false;
  return markedBuild(marker) === build || now - Number(marker.split(" ")[0]) < CHUNK_RELOAD_WINDOW_MS;
}

/** The guard of one page load; the tab's `sessionStorage` carries the marker to the next one. */
export function chunkReloadGuard(page: Page) {
  let reloading = false;
  let declined = false;
  let booted = false;
  let waiting = false;
  let stale: (() => boolean) | undefined;
  /** Writes the marker if this deploy may still reload by itself; false when it may not. */
  const mark = (suffix = "") => {
    if (declined) return false;
    try {
      const store = page.store();
      const now = page.now();
      if (spent(readCompatStorage(store, CHUNK_RELOAD_KEY), now, page.build)) {
        declined = true;
        return false;
      }
      writeCompatStorage(store, CHUNK_RELOAD_KEY, `${now} ${page.build}${suffix}`);
      return true;
    } catch {
      // Without a marker nothing would stop a loop: the page shows its error instead.
      declined = true;
      return false;
    }
  };
  /** After the boot: reload once the import settled, or say it with the update notice. */
  const afterBoot = () => {
    if (reloading || waiting) return;
    waiting = true;
    (page.later ?? ((run, ms) => void setTimeout(run, ms)))(() => {
      waiting = false;
      if (reloading) return;
      if (page.held?.() || !mark(AFTER_BOOT)) {
        stale?.();
        return;
      }
      reloading = true;
      page.save?.();
      page.reload();
    }, CHUNK_SETTLE_MS);
  };
  return {
    /** Whether the failure was handled: if so the import settles quietly, otherwise it rejects into the page. */
    chunkFailed(error: unknown): boolean {
      if (!isChunkLoadError(error)) return false;
      // Up and running: the import always rejects, whatever happens next.
      if (booted) {
        afterBoot();
        return false;
      }
      if (reloading) return true;
      // Sticky: the in-page retries of a load that showed its error must not reload once the window passes.
      if (!mark()) return false;
      reloading = true;
      page.reload();
      return true;
    },
    /** The app or the billing page is up. `onStale` takes a later failure that does not reload (the update notice). */
    bootSucceeded(onStale?: () => boolean) {
      if (reloading) return;
      booted = true;
      stale = onStale;
      try {
        const store = page.store();
        const marker = readCompatStorage(store, CHUNK_RELOAD_KEY);
        // The same deploy loaded again after reloading by itself once the app was up: it does not do it again.
        if (marker !== null && !(marker.endsWith(AFTER_BOOT) && markedBuild(marker) === page.build)) removeCompatStorage(store, CHUNK_RELOAD_KEY);
      } catch {
        // Without storage there is no marker to clear.
      }
    },
    reloading: () => reloading,
  };
}

let current: ReturnType<typeof chunkReloadGuard> | undefined;

/**
 * Vite announces every chunk it could not load with `vite:preloadError`; preventing it settles the import
 * (to `undefined`), so only the boot prevents it.
 * `entry` is the entry's `import.meta.url`: without its query it names this deploy.
 */
export function watchChunkErrors(page: Window, entry: string) {
  const guard = chunkReloadGuard({
    store: () => page.sessionStorage,
    now: () => Date.now(),
    reload: () => page.location.reload(),
    build: entry.replace(/[?#].*$/, ""),
    later: (run, ms) => void page.setTimeout(run, ms),
    held: reloadHeld,
    save: saveBeforeReload,
  });
  current = guard;
  registerChunkReloadHook({
    notifyFailed: (error) => {
      guard.chunkFailed(error);
    },
    reloading: () => guard.reloading(),
  });
  page.addEventListener("vite:preloadError", event => {
    if (guard.chunkFailed((event as Event & { payload?: unknown }).payload)) event.preventDefault();
  });
}

/** The boot got through: clears the marker and, from now on, a gone chunk rejects its import and reloads once or goes to `onStale`. */
export const chunkBootSucceeded = (onStale?: () => boolean) => current?.bootSucceeded(onStale);

/** The page is already reloading for a chunk: whoever asked for it keeps the loading frame instead of an error. */
export const chunkReloadPending = () => current?.reloading() ?? false;
