import { getOwner, onCleanup } from "solid-js";
import { displayWorkspaceContext } from "../../../../session/src/workspace-context.ts";
import { createContextViews } from "../../../../session/src/workspace-view-scope.ts";
import { createThreadsCore } from "./threads-store-core.ts";
import { createOfflineThreads, type OfflineOptions } from "./threads-offline.ts";

const contexts = new WeakMap<object, string | null>();

export type ThreadsStoreDeps = Parameters<typeof createThreadsCore>[0] & OfflineOptions;

export function createThreadsStore(deps: ThreadsStoreDeps) {
  const offline = createOfflineThreads(deps);
  if (getOwner()) onCleanup(offline.dispose);
  return createContextViews(() => {
    const context = displayWorkspaceContext();
    const core = createThreadsCore({ ...deps, route: (id) => {
      const options = deps.route(id);
      return context ? { ...options, headers: { ...options?.headers, "x-danil-context": context } } : options;
    } });
    return { ...core, ...offline.view(core, context,
      (session) => !contexts.has(session) || contexts.get(session) === context,
      (session) => { contexts.set(session, context); }) };
  });
}
