import { isRealWebUrl, searchQueryOf } from "./browserAddress.ts";
import { loopbackPreview, previewLink } from "./chat/links.ts";
import { isPreviewTab, type TaskFilesPanel } from "./taskFiles.ts";
import type { TaskRecent } from "./taskTools.ts";

/** A link of a task the panel can open: a preview of one of its ports, or a web page (`query` when it is a search). */
export type LinkTarget =
  | { kind: "preview"; port: number; path: string; label: string | null; tunnelId: string | null }
  | { kind: "web"; url: string; query: string | null };

/** Only links that really open: `http://localhost:PUERTO/…` or `https://…` in a chat are examples, not links. */
export function linkTarget(raw: string): LinkTarget | null {
  const preview = previewLink(raw);
  if (preview) return { kind: "preview", ...preview };
  if (!isRealWebUrl(raw)) return null;
  const loopback = loopbackPreview(raw);
  if (loopback) return { kind: "preview", ...loopback };
  return { kind: "web", url: raw, query: searchQueryOf(raw) };
}

export const webText = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/** What a link shows: the preview's name (or `:port/path`), what a search looked for, or the page's host and path. */
export const linkText = (target: LinkTarget) =>
  target.kind === "preview" ? target.label ?? `:${target.port}${target.path === "/" ? "" : target.path}` : target.query ?? webText(target.url);

/** Where a browser on the task's machine opens the link. */
export const linkUrl = (target: LinkTarget) =>
  target.kind === "preview" ? `http://localhost:${target.port}${target.path}` : target.url;

/** The links a task's chat mentioned that can be opened, newest first, without repeats. */
export function taskLinks(raws: readonly string[], limit = 5): { raw: string; target: LinkTarget }[] {
  const seen = new Set<string>();
  const out: { raw: string; target: LinkTarget }[] = [];
  for (const raw of raws) {
    const target = linkTarget(raw);
    if (!target || seen.has(raw)) continue;
    seen.add(raw);
    out.push({ raw, target });
  }
  return out.slice(-limit).reverse();
}

/** A suggestion of the address bar; `query` when it is a search (shown as «Buscar: …», not as an address). */
export type AddressSuggestion = { group: "task" | "recent" | "tabs"; label: string; url: string; query?: string | null };

/** What the Browser's address bar suggests while typing: this task's links, recent pages and open tabs. */
export function addressSuggestions(
  typed: string,
  sources: { links: readonly string[]; recent: readonly TaskRecent[]; tabs: readonly { title: string; url: string }[] },
  perGroup = 4,
): AddressSuggestion[] {
  const query = typed.trim().toLowerCase();
  const matches = (item: { label: string; url: string }) =>
    !query || item.label.toLowerCase().includes(query) || item.url.toLowerCase().includes(query);
  const seen = new Set<string>();
  const out: AddressSuggestion[] = [];
  const add = (group: AddressSuggestion["group"], items: { label: string; url: string; query?: string | null }[]) => {
    let taken = 0;
    for (const item of items) {
      if (taken >= perGroup || seen.has(item.url) || !matches(item)) continue;
      seen.add(item.url);
      out.push({ group, ...item });
      taken++;
    }
  };
  add("task", taskLinks(sources.links, 20).map(({ target }) => ({
    label: linkText(target), url: linkUrl(target), query: target.kind === "web" ? target.query : null,
  })));
  add("recent", sources.recent.flatMap((item) => {
    if (item.kind === "preview") return [{ label: item.title, url: `http://localhost:${item.port}${item.path}` }];
    if (item.kind === "web") return [{ label: item.query ?? webText(item.url), url: item.url, query: item.query }];
    return [];
  }));
  add("tabs", sources.tabs.map((tab) => ({ label: tab.title, url: tab.url })));
  return out;
}

/** The address-bar suggestions of a task panel's Browser tab: its chat links, its recent pages and its preview tabs. */
export function panelAddressSuggestions(
  typed: string,
  panel: Pick<TaskFilesPanel, "recent" | "tabs">,
  links: readonly string[],
): AddressSuggestion[] {
  const tabs = panel.tabs.filter(isPreviewTab).map((tab) => ({
    title: tab.title,
    url: tab.externalUrl ?? tab.url ?? `http://localhost:${tab.port}${tab.previewPath}`,
  }));
  return addressSuggestions(typed, { links, recent: panel.recent, tabs });
}
