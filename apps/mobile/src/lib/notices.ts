import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { NO_NOTICES, type NoticeState, type NoticeWatch, watchNotices } from "../../../../packages/platform-client/src/notifications.ts";
import { useAccount } from "./account";
import { messagingEdgeOrigin } from "./messagingFrame";
import { useWorkspaces } from "./workspaces";

const DEPS = { origin: messagingEdgeOrigin({ EXPO_PUBLIC_DANIL_EDGE_ORIGIN: process.env.EXPO_PUBLIC_DANIL_EDGE_ORIGIN }) };

type Shared = { state: NoticeState; watch: NoticeWatch; heard: Set<() => void> };
/** Una sola lectura por workspace aunque la campana y la lista estén montadas a la vez. */
const shared = new Map<string, Shared>();

function listen(orgId: string, workspaceId: string, heard: () => void): () => void {
  const key = `${orgId}|${workspaceId}`;
  let entry = shared.get(key);
  if (!entry) {
    const next: Shared = { state: NO_NOTICES, heard: new Set(), watch: { refresh() {}, stop() {} } };
    next.watch = watchNotices({ scope: { orgId, workspaceId }, deps: DEPS, onState: (state) => { next.state = state; for (const fn of next.heard) fn(); } });
    shared.set(key, next);
    entry = next;
  }
  const mine = entry;
  mine.heard.add(heard);
  return () => {
    mine.heard.delete(heard);
    if (mine.heard.size) return;
    mine.watch.stop();
    if (shared.get(key) === mine) shared.delete(key);
  };
}

/** Lo que espera a alguien en el workspace abierto, igual que la campana de la computadora. `list: null` = no hay campana. */
export function useNotices(): NoticeState & { orgId: string | null; workspaceId: string | null; workspaceName: string | null; refresh: () => void } {
  const account = useAccount();
  const { current, accountId: workspaceId } = useWorkspaces();
  const organizations = account.organizations?.state.kind === "ready" ? account.organizations.state : null;
  const orgId = organizations?.active ?? null;
  const key = Platform.OS === "web" && orgId && workspaceId ? `${orgId}|${workspaceId}` : null;
  const subscribe = useCallback((heard: () => void) => (key && orgId && workspaceId ? listen(orgId, workspaceId, heard) : () => {}), [key, orgId, workspaceId]);
  const state = useSyncExternalStore(subscribe, () => (key ? shared.get(key)?.state : undefined) ?? NO_NOTICES, () => NO_NOTICES);
  const refresh = useCallback(() => { if (key) shared.get(key)?.watch.refresh(); }, [key]);
  return useMemo(() => ({ ...state, orgId, workspaceId, workspaceName: current?.name ?? null, refresh }), [state, orgId, workspaceId, current?.name, refresh]);
}
