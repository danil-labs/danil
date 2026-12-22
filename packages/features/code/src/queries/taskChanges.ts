import { createMemo, createResource } from "solid-js";
import { machineOf } from "../../../../host/src/machine";
import type { Cambios } from "../components/Changes";
import { alMoverseElArbol } from "./refresh";
import { listTaskTrees, treeChanges } from "./tree-ops";

export type TaskChangedFile = Cambios["files"][number] & { tree: string };

/**
 * What a task changed, every tree together, re-read when the tree moves while `visible`.
 * Shared by the Changes list of the panel and the count its launcher shows. Without a task, nothing.
 */
export function createTaskChanges(project: () => string, session: () => string, visible: () => boolean) {
  const key = createMemo(() => (session() ? ([project(), session()] as const) : false), undefined, {
    equals: (a, b) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]),
  });
  const [rows, { refetch }] = createResource(
    key,
    async ([project, session]) => {
      const trees = await listTaskTrees(project, session, machineOf(session));
      const all = await Promise.all(trees.map(async (tree) => {
        const changes = await treeChanges<Cambios>({ project, session, tree: tree.key }, machineOf(session));
        return changes.files.map((file): TaskChangedFile => ({ ...file, tree: tree.key }));
      }));
      return { files: all.flat(), dirtyBefore: trees.reduce((n, tree) => n + (tree.dirty_before ?? 0), 0) };
    },
  );
  alMoverseElArbol(session, visible, () => void refetch(), true);
  return rows;
}
