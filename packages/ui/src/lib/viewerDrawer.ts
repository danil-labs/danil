import { batch, createSignal } from "solid-js";

export type SiteViewerEntry = {
  kind: "site";
  id: string;
  url: string;
  browser: boolean;
  project: string;
  session: string;
};

export type ScreenViewerEntry = {
  kind: "screen";
  id: string;
  machine: string;
  title: string;
};

export type ViewerEntry = SiteViewerEntry | ScreenViewerEntry;

export const siteViewerId = (session: string, url: string) =>
  `site:${session}:${url}`;

export const screenViewerId = (machine: string) =>
  `screen:${machine}`;

/** Side drawer state for embedded sites, browsers, and remote machine screens. */
export function createViewerDrawer() {
  let browserSeq = 0;
  const [items, setItems] = createSignal<ViewerEntry[]>([]);
  const [activeId, setActiveId] = createSignal<string | null>(null);
  const [expanded, setExpandedRaw] = createSignal(false);

  const activeItem = (): ViewerEntry | null => {
    const id = activeId();
    return id ? (items().find((item) => item.id === id) ?? null) : null;
  };

  const open = () => items().length > 0;

  const setExpanded = (next: boolean) => {
    setExpandedRaw(next && items().length > 0);
  };

  const openSite = (site: { url: string; project: string; session: string; browser?: boolean }) => {
    const id = site.browser ? `browser:${++browserSeq}` : siteViewerId(site.session, site.url);
    batch(() => {
      const existing = items().find((item) => item.id === id);
      if (!existing) {
        setItems((list) => [
          ...list,
          {
            kind: "site",
            id,
            url: site.url,
            browser: Boolean(site.browser),
            project: site.project,
            session: site.session,
          },
        ]);
      }
      setActiveId(id);
    });
    return id;
  };

  const openBrowser = (url = "") =>
    openSite({ url, project: "", session: "", browser: true });

  const openScreen = (machine: string, title: string) => {
    const id = screenViewerId(machine);
    batch(() => {
      const existing = items().find((item) => item.id === id);
      if (existing) {
        if (existing.kind === "screen" && existing.title !== title) {
          setItems((list) =>
            list.map((item) => (item.id === id && item.kind === "screen" ? { ...item, title } : item)),
          );
        }
      } else {
        setItems((list) => [...list, { kind: "screen", id, machine, title }]);
      }
      setActiveId(id);
    });
    return id;
  };

  const activate = (id: string) => {
    if (items().some((item) => item.id === id)) setActiveId(id);
  };

  const navigate = (id: string, url: string) => {
    setItems((list) =>
      list.map((item) => (item.id === id && item.kind === "site" ? { ...item, url } : item)),
    );
  };

  const close = (id: string) => {
    const list = items();
    const index = list.findIndex((item) => item.id === id);
    if (index < 0) return;
    const remaining = list.filter((item) => item.id !== id);
    batch(() => {
      setItems(remaining);
      if (activeId() === id) {
        const next = remaining[index] ?? remaining[index - 1] ?? remaining.at(-1) ?? null;
        setActiveId(next?.id ?? null);
      }
      if (remaining.length === 0) setExpandedRaw(false);
    });
  };

  const closeSession = (session: string) => {
    const list = items();
    const remaining = list.filter((item) => !(item.kind === "site" && !item.browser && item.session === session));
    if (remaining.length === list.length) return;
    batch(() => {
      setItems(remaining);
      if (activeId() && !remaining.some((item) => item.id === activeId())) {
        setActiveId(remaining.at(-1)?.id ?? null);
      }
      if (remaining.length === 0) setExpandedRaw(false);
    });
  };

  const reset = () => {
    batch(() => {
      setItems([]);
      setActiveId(null);
      setExpandedRaw(false);
    });
  };

  return {
    items,
    activeId,
    activeItem,
    open,
    expanded,
    setExpanded,
    openSite,
    openBrowser,
    openScreen,
    activate,
    navigate,
    close,
    closeSession,
    reset,
  };
}

export type ViewerDrawerStore = ReturnType<typeof createViewerDrawer>;
