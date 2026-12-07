/**
 * Remote children and task deletion do not depend on whether the window knows the machine's features: the same
 * rows give the same tree and flat list with a full, empty or missing feature list, and deletion with unknown
 * features asks the engine for the preview instead of refusing.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { remoteScopeOf } from "../../../../packages/features/machines/src/model/remote-scope.ts";
import { lifecycleSupport, previewOrUnsupported } from "../../../../packages/features/projects/src/queries/delete-support.ts";
import { buildTaskTree, flattenTasks, withRemoteLaunchers } from "../../../../packages/ui/src/lib/tasks/index.ts";

const MAC = "mch_mac";
const VM = "mch_vm";
const rows = [
  { id: "coord", created_at: 4 },
  { id: `${VM}~hija`, created_at: 3, machine: VM, remote_parent: { machine: MAC, workspace: "w", task: "coord", request_id: "r1" } },
  { id: "suelta", created_at: 2, remote_parent: { machine: "cmp_gone", workspace: "w", task: "x", request_id: "r2" } },
  { id: "normal", created_at: 1 },
];

// The window's machine list (`machine_list`), as `remoteChildScope` reads it.
function readWith(features: string[] | undefined) {
  const machine = (id: string, local: boolean) => ({ id, local, active: local, on: true, hosts: true, ...(features ? { features } : {}) });
  const machines = [machine(MAC, true), machine(VM, false)];
  const out: (typeof rows[number] & { remote_orphan?: boolean })[] = withRemoteLaunchers(rows, remoteScopeOf(() => machines));
  const tree = (branches: ReturnType<typeof buildTaskTree<(typeof out)[number]>>): unknown =>
    branches.map((b) => [b.tarea.id, b.tarea.remote_orphan === true, tree(b.hijas)]);
  return { flat: flattenTasks({ p: out }).map((t) => [t.row.id, t.row.remote_orphan === true]), tree: tree(buildTaskTree(out)) };
}

test("the same rows group the same with full, empty and missing machine features", () => {
  const full = readWith(["remote_child_v1", "task_lifecycle_v1"]);
  assert.deepEqual(full.flat, [["coord", false], ["suelta", true], ["normal", false]], "the orphan is in the main list, marked");
  assert.deepEqual(full.tree, [["coord", false, [[`${VM}~hija`, false, []]]], ["suelta", true, []], ["normal", false, []]], "the live child hangs from its coordinator");
  assert.deepEqual(readWith([]), full);
  assert.deepEqual(readWith(undefined), full);
});

test("deletion with unknown features asks the engine for the preview", async () => {
  assert.equal(lifecycleSupport(undefined), "unknown");
  assert.equal(lifecycleSupport([]), "unknown");
  assert.equal(lifecycleSupport(["remote_child_v1"]), "no");
  assert.equal(lifecycleSupport(["task_lifecycle_v1"]), "yes");
  let asked = 0;
  const preview = async () => (asked++, { members: [] });
  assert.deepEqual(await previewOrUnsupported({ support: "unknown" }, preview), { members: [] });
  assert.equal(asked, 1, "unknown features do not block");
  assert.equal(await previewOrUnsupported({ support: "no" }, preview), "unsupported");
  assert.equal(asked, 1, "a known list without task_lifecycle_v1 does not ask");
  assert.equal(await previewOrUnsupported({ support: "unknown" }, async () => { throw { code: "command" }; }), "unsupported", "the engine does not know the command");
  await assert.rejects(previewOrUnsupported({ support: "unknown" }, async () => { throw { code: "operation_failed" }; }), { code: "operation_failed" });
});
