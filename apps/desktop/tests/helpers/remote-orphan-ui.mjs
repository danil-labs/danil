import assert from "node:assert/strict";
import { boot, sleep } from "./jsdom-app.mjs";
import { responses } from "./push-fixture.mjs";

// The machine list is known (`full`), empty (`empty`, as the web receives it) or missing (`absent`).
const scenario = process.argv[2] ?? "full";
const row = (id, extra = {}) => ({ id, title: `Tarea ${id}`, last_message: "", provider: "codex", model: "gpt-5.6", refs: [], updated_at: 0, turns: 4, parent: null, esperando: false, ...extra });
const remote = (machine, task) => ({ remote_parent: { machine, workspace: "w", task, request_id: `r-${task}` } });
const app = await boot("listo", "remote-orphan", responses({
  machine_list: [{ id: "mch_mac", local: true, active: true, on: true, hosts: true, ...(scenario === "absent" ? {} : { features: scenario === "empty" ? [] : ["remote_child_v1", "task_lifecycle_v1"] }) }],
  list_live_sessions: ({ project }) => (project === "" || project === "p1" ? [
    row("coord"),
    // Its coordinator is on this machine and in the list: it hangs from it.
    row("hija", remote("mch_mac", "coord")),
    // Its coordinator lived on a VM that is no longer in the account.
    row("huerfana", remote("cmp_jru6tc3t2gypu24dq4xikpac4x", "sxj0jkv9")),
  ] : []),
}));
try {
  await sleep(600);
  const doc = app.w.document;
  const listed = (id) => doc.querySelector(`[data-sesion="${id}"]`);
  assert.ok(listed("coord"), "the coordinator is listed");
  assert.ok(listed("huerfana"), "the orphan is in the main list");
  assert.ok(listed("huerfana").querySelector("[data-remote-orphan]"), "the orphan carries its mark");
  assert.match(listed("huerfana").querySelector("[data-remote-orphan]").getAttribute("aria-label"), /coordinador ya no se encuentra/);
  assert.equal(listed("hija"), null, "the live child hangs from its coordinator");
  assert.equal(listed("coord").querySelector("[data-remote-orphan]"), null);
  assert.deepEqual(app.failures, []);
  console.log(`PASS: ${scenario}: the orphan is listed and marked, the live child hangs`);
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
