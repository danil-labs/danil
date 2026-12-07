import assert from "node:assert/strict";
import test from "node:test";

const { descendientes: descendants, taskTree } = await import("../../../../packages/features/projects/src/model/taskTree.ts");

const { canFinishTask, effectiveTaskGit, UNKNOWN_GIT } = await import("../../../../packages/features/projects/src/queries/taskGit.ts");
const _merged = {
  ...UNKNOWN_GIT,
  kind: "branch" as const,
  branch: "feat/example",
  head: "merged-commit",
  pull_known: true,
  pull: { number: 7, state: "merged" as const, head_sha: "merged-commit" },
};

test("si el padre kn ya guardó, la hija se puede finalizar aunque su copia esté limpia o en borrador", () => {
  const parent = { id: "parent", parent: null };
  const native = { id: "native", parent: "parent", subagent: "native-id" };
  const sessions = [parent, native];
  const saved = { ...UNKNOWN_GIT, kind: "kn" as const, kn: "saved" as const };
  const clean = { ...UNKNOWN_GIT, kind: "kn" as const, kn: "clean" as const };
  const draft = { ...UNKNOWN_GIT, kind: "kn" as const, kn: "draft" as const };
  const inherited = { parent: saved, native: clean };
  assert.equal(effectiveTaskGit(native, inherited, sessions).kn, "saved");
  assert.equal(canFinishTask(native, effectiveTaskGit(native, inherited, sessions), false), true);
  const dirty = { parent: saved, native: draft };
  assert.equal(effectiveTaskGit(native, dirty, sessions).kn, "saved");
  assert.equal(canFinishTask(native, effectiveTaskGit(native, dirty, sessions), false), true);
  const rootDraft = { parent: draft };
  assert.equal(canFinishTask({}, effectiveTaskGit(parent, rootDraft, [parent]), false), false);
});

const { buildTaskTree, withTaskAncestors, taskDescendants } = await import("../../../../packages/ui/src/lib/tasks/tree.ts");

test("ciclos, huérfanas y fijadas aparecen una vez en orden estable", () => {
  const a = { id: "a", parent: "b", pinned: true };
  const b = { id: "b", launched_by: "a" };
  const orphan = { id: "orphan", parent: "missing" };
  const self = { id: "self", parent: "self" };
  const rows = [a, b, orphan, self, a];
  const tree = buildTaskTree(rows);
  assert.deepEqual(tree.map((branch) => branch.tarea.id), ["orphan", "self", "a"]);
  assert.deepEqual(tree.flatMap((branch) => [branch.tarea.id, ...descendants(branch).map((row) => row.id)]), ["orphan", "self", "a", "b"]);
  assert.deepEqual(withTaskAncestors(rows, [b]), [a, b]);
  assert.deepEqual(taskDescendants(rows, [a]), [b]);
  assert.deepEqual(buildTaskTree(rows, tree).map((branch, i) => branch === tree[i]), [true, true, true]);
});

test("wrapper filtra archivadas antes de adjuntar tareas delegadas", () => {
  const root = { id: "root", archived: false };
  const child = { id: "child", launched_by: "root", archived: true };
  const leaf = { id: "leaf", launched_by: "child", archived: true, pinned: true };
  assert.deepEqual(taskTree([root, child, leaf], true), [{ tarea: child, hijas: [{ tarea: leaf, hijas: [] }] }]);
  assert.deepEqual(taskTree([root, child, leaf], false), [{ tarea: root, hijas: [] }]);
  assert.deepEqual(taskTree([root, child, leaf], null), [{ tarea: root, hijas: [{ tarea: child, hijas: [{ tarea: leaf, hijas: [] }] }] }]);
});

test("raíz ausente encuentra su familia compatible sin cruzar scopes", () => {
  const root = { id: "r", workspace: "w1", machine: "m1" };
  const other = { ...root, machine: "m2" };
  const foreign = { ...root, workspace: "w2" };
  const child = { ...root, id: "child", launched_by: "r" };
  const leaf = { ...root, id: "leaf", parent: "child" };
  const otherChild = { ...other, id: "child", parent: "r" };
  const foreignChild = { ...foreign, id: "child", parent: "r" };
  const ambiguous = { id: "ambiguous", parent: "r" };
  const unavailable = { ...root, id: "unavailable", launched_by: "r", launcher_available: false };
  const rows = [other, foreign, child, leaf, otherChild, foreignChild, ambiguous, unavailable];
  assert.deepEqual(taskDescendants(rows, [root]), [child, leaf]);
  assert.deepEqual(taskDescendants(rows.filter((row) => row !== other && row !== foreign), [root, other, foreign]),
    [child, leaf, otherChild, foreignChild]);
  assert.deepEqual(taskDescendants(rows, [{ ...root, machine: "missing" }]), []);
});
