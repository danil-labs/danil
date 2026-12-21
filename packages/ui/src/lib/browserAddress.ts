/**
 * What the Browser's address bar does with what the person typed, as Chrome does: an address is
 * opened, anything else is searched with the chosen search engine (Settings › General, Google by
 * default). Pure: no network, no storage.
 */
export type SearchEngine = "google" | "duckduckgo" | "bing";

export const SEARCH_ENGINES: readonly SearchEngine[] = ["google", "duckduckgo", "bing"];

/** Preference key (`session/src/prefs.ts`) of the chosen search engine. */
export const SEARCH_ENGINE_PREF = "browser.search_engine";

export const DEFAULT_HOME = "https://danil.ai";

const SEARCH_URL: Record<SearchEngine, string> = {
  google: "https://www.google.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  bing: "https://www.bing.com/search?q=",
};

export const isSearchEngine = (value: unknown): value is SearchEngine =>
  typeof value === "string" && (SEARCH_ENGINES as readonly string[]).includes(value);

export function searchUrl(engine: SearchEngine, query: string): string {
  return SEARCH_URL[isSearchEngine(engine) ? engine : "google"] + encodeURIComponent(query);
}

const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
// localhost or an IPv4 address, then optional :port and path/query/fragment.
const LOCAL_RE = /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#]\S*)?$/i;
// name.domain with a TLD of 2+ letters, optional :port and path/query/fragment, no spaces.
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i;

/**
 * The URL to open for what was typed:
 * - empty → `https://danil.ai`;
 * - with a scheme (`something://`) → as is;
 * - `localhost`, an IP (optional port and path) → `http://…`;
 * - `name.domain` without spaces (TLD of 2+ letters) → `https://…`;
 * - anything else → a search with `engine`.
 */
export function resolveAddress(raw: string, engine: SearchEngine = "google"): string {
  const typed = raw.trim();
  if (!typed) return DEFAULT_HOME;
  if (SCHEME_RE.test(typed)) return typed;
  if (!/\s/.test(typed)) {
    if (LOCAL_RE.test(typed)) return `http://${typed}`;
    if (DOMAIN_RE.test(typed)) return `https://${typed}`;
  }
  return searchUrl(engine, typed);
}
