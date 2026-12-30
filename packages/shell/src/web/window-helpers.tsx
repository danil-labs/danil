import { render } from "solid-js/web";
import type { JSX } from "solid-js";
import type { MachineStates } from "../../../features/machines/src/model/SyncNote";
import { deleteGithubAccountCache } from "../../../features/settings/src/model/github-account-cache";
import type { Capabilities } from "../../../host/src/platform";
import type { EdgeTransport } from "../../../platform-client/src/edge";
import { webEdgeGithubAccount } from "../../../session/src/github-account";
import { UpdateNotice } from "../../../session/src/UpdateNotice";
import { noticeStaleChunk } from "../../../session/src/update-state";
import { chunkBootSucceeded, chunkReloadPending, isChunkLoadError } from "./chunk-reload";
import { pageUnavailable } from "./page-unavailable";

export function createWebGithubAccount(options: {
  origin?: string;
  transport?: EdgeTransport;
  current: () => { sub: string; org: string } | null;
}) {
  if (!options.origin || !options.transport) return undefined;
  return webEdgeGithubAccount(options.origin, options.transport, () => window.location.href, undefined, {
    scope: () => {
      const cur = options.current();
      return cur ? { personId: cur.sub, organizationId: cur.org } : null;
    },
    onInvalidate: (entry) => deleteGithubAccountCache(entry),
  });
}

export function loadWebMainApp(options: {
  isStopped: () => boolean;
  onLoaded: (loaded: typeof import("../app/main")) => void;
  onAppMounted?: () => void;
  onUnavailable: () => void;
}) {
  void import("../app/main").then(loaded => {
    options.onLoaded(loaded);
    void loaded.whenMounted.then(() => { if (!options.isStopped()) options.onAppMounted?.(); });
    // The app is up: a chunk that fails from now on brings the update notice back, not a reload.
    chunkBootSucceeded(noticeStaleChunk);
    if (options.isStopped()) loaded.disposeWindow();
    else void loaded.mountApp();
  }).catch(error => {
    if (chunkReloadPending()) return;
    if (!isChunkLoadError(error)) return options.onUnavailable();
    // A chunk that did not arrive and did not reload the page: an in-page retry would only ask for it
    // again. «Reintentar» reloads by hand. A window already closed leaves the root to the session.
    const root = document.getElementById("root");
    if (!options.isStopped() && root) pageUnavailable(root);
  });
}

export function mountWebNoticeLayer(options: {
  isStopped: () => boolean;
  machines: Parameters<typeof MachineStates>[0]["machines"];
  missing: () => boolean;
  billingReturned: () => JSX.Element;
  reauth?: Capabilities["webReauth"];
  preparing?: () => boolean;
}): () => void {
  let disposeNotice: (() => void) | undefined;
  let noticeLayer: HTMLElement | undefined;
  void Promise.all([
    import("../../../features/machines/src/model/SyncNote"),
    import("../../../session/src/ReauthNote"),
  ]).then(([{ MachineStates, MachinesUnavailableNote }, { ReauthNote, WorkspaceNote }]) => {
    if (options.isStopped()) return;
    const layer = document.createElement("div");
    noticeLayer = layer;
    document.body.append(layer);
    disposeNotice = render(() => (
      <>
        <MachineStates machines={options.machines} /><MachinesUnavailableNote unavailable={options.missing()} />
        <UpdateNotice />{options.billingReturned()}<ReauthNote reauth={options.reauth} /><WorkspaceNote preparing={options.preparing} />
      </>
    ), layer);
  });
  return () => {
    disposeNotice?.();
    noticeLayer?.remove();
  };
}
