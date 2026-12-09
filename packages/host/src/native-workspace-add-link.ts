import { invoke } from "@tauri-apps/api/core";

import { parseWorkspaceAddLink, type WorkspaceAddLink } from "../../session/src/workspace-add-link.ts";

export function openNativeExternal(target: string) {
  return invoke("open_external", { target });
}

export async function watchWorkspaceAddLinks(accept: (link: WorkspaceAddLink) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  let last: string | undefined;
  const receive = (urls: string[] | null) => {
    for (const raw of urls ?? []) {
      if (raw === last) continue;
      let url: URL;
      try { url = new URL(raw); } catch { continue; }
      if (url.protocol !== "danil:" || url.host !== "workspaces" || url.pathname !== "/add" || url.username || url.password) continue;
      const link = parseWorkspaceAddLink(url.searchParams);
      if (!link) continue;
      last = raw;
      accept(link);
    }
  };
  const stop = await listen<string[]>("deep-link://new-url", (event) => { last = undefined; receive(event.payload); });
  void invoke<string[] | null>("plugin:deep-link|get_current").then(receive).catch(() => {});
  return stop;
}
