/**
 * Reproduction (production bug, «Algo falló: unknown_machine: mch_…»): a person with three
 * organizations; the active one (`default_context` of the session set) is `p`. A task lives on the
 * staff VM `m_x` of organization `x`, where the person is also a member. The web lists only the active
 * organization's machines (ADR 2026-12-06), so the fleet has no member for (`m_x`, `x`) and the send
 * of a concrete task fails with `unknown_machine` before anything reaches the machine.
 *
 * These tests state the rule from Coordination: loading only the active organization must not break
 * opening or using a concrete task. They fail today on purpose.
 *
 *   node --test apps/desktop/tests/unit/web-task-other-org-machine.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { Fleet, type Link } from "../../../../packages/features/machines/src/model/fleet/index.ts";
import { createContextRelayPool } from "../../../../packages/features/machines/src/queries/context-relay-pool.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import type { Machine } from "../../../../packages/platform-client/src/machines.ts";
import { type ContextRow, windowContext } from "../../../../packages/session/src/window-context.ts";

const machine = (id: string, org: string) => ({ machine_id: id, organization_id: org, name: id, state: "running", connection: "connected" }) as unknown as Machine;
const ORGS = [["p", "org_p"], ["x", "org_x"], ["y", "org_y"]] as const;

/** `window.tsx` in miniature: the session set, the inventory of the viewed organization, the pool and the router. */
function web() {
  const status = { state: "connected", sessions: [{ family: "s", sub: "u", email: null, contexts: ORGS.map(([context_id, org]) => ({ context_id, org, org_name: org, plan: "pro" })) }] };
  const groups = () => status.sessions.flatMap((f) => f.contexts.map((c) => ({ context: c.context_id, org: c.org, name: c.org_name, plan: c.plan })));
  const listed: string[] = [];
  const replies: Record<string, Machine[]> = { p: [machine("m_p", "org_p")], x: [machine("m_x", "org_x")], y: [machine("m_y", "org_y")] };
  const sent: { machine: string; context: string | undefined; command: string }[] = [];
  let viewing = "p";
  const onlyActive = (context?: string) => !!context && context === viewing;
  const pool = createContextRelayPool(undefined, undefined, onlyActive);
  const fleet = new Fleet({ self: null, storage: null, connect: (info) => pool.link(info.id, (): Link => ({
    state: () => "online", start() {}, close() {}, subscribe() {}, onState: () => () => {}, onEvents: () => () => {},
    async call(_id, command) {
      sent.push({ machine: info.id, context: info.context, command });
      return { value: command === "send_message" ? "turn-1" : [], cached: null };
    },
  }), {}, info.context) });
  const scope = windowContext({ sessions: { handle: async () => status }, groups, fallback: () => viewing, active: () => viewing,
    factory: (context) => ({ list: async () => { listed.push(context); return { kind: "ok", value: replies[context] }; } }) as never, fleet: () => fleet, revision: () => {} });
  /** What `update()` in `window.tsx` does with each round: the fleet takes the inventory rows. */
  const refresh = async () => {
    const inventory = await scope.inventory();
    const rows: ContextRow[] = inventory?.answer.kind === "ok" ? inventory.rows : [];
    fleet.setMachines(rows.map(({ machine: m, group }) => ({ id: m.machine_id, name: m.machine_id, wakes: true, kind: "organization", organizationId: m.organization_id ?? null, context: group.context })));
  };
  const router = createRouter({ self: null, native: null, fleet, contextInfo: (context) => scope.routing(context), deliver: () => {} });
  return { fleet, router, refresh, listed, sent, view: (context: string) => { viewing = context; pool.sync(); } };
}

const taskOptions = (context: string, machine: string, workspace: string) => ({ headers: { "x-danil-context": context, "x-terminus-machine": machine, "x-terminus-workspace": workspace } });
const codeOf = (error: unknown) => (error as { detail?: unknown; code?: unknown })?.detail ?? (error as { code?: unknown })?.code;

test("boot reads only the active organization (requests gate precondition, green today)", async () => {
  const { fleet, refresh, listed } = web();
  await refresh();
  assert.deepEqual(listed, ["p"], "inactive organizations get zero requests at boot");
  assert.equal(fleet.has("m_p", "p"), true);
  assert.equal(fleet.has("m_x", "x"), false, "the staff VM of org x is not a fleet member");
});

test("BUG: sending in a task whose machine belongs to a non-active organization of the person fails with unknown_machine", async () => {
  const { router, refresh, sent } = web();
  await refresh();
  // The task carries its own organization and machine (captured task options keep their context, see
  // context-router.test.ts «captured task options retain their context after the active organization changes»).
  const send = router.handle("send_message", { project: "", session: "s1", prompt: "hola" }, taskOptions("x", "m_x", "w_x"));
  const outcome = await send.then(() => null, (error: unknown) => codeOf(error));
  assert.notEqual(outcome, "unknown_machine", "a concrete task on a machine of one of the person's organizations must not fail with unknown_machine");
  assert.deepEqual(sent.filter((s) => s.command === "send_message"), [{ machine: "m_x", context: "x", command: "send_message" }], "the message reaches the task's own machine through its own organization's context");
});

test("BUG: opening the task's organization and sending before its inventory lands fails with unknown_machine", async () => {
  const { router, refresh, sent, view, listed } = web();
  await refresh();
  // The window switches to the task's organization (window-session posts identity/organizations/select);
  // the send leaves before `refresh()` has read the new organization's machines.
  view("x");
  const outcome = await router.handle("send_message", { project: "", session: "s1", prompt: "hola" }, taskOptions("x", "m_x", "w_x")).then(() => null, (error: unknown) => codeOf(error));
  assert.notEqual(outcome, "unknown_machine", "the send waits for (or triggers) one targeted read of the task's organization instead of failing");
  assert.ok(listed.filter((c) => c === "x").length <= 1, "at most one targeted read of the task's organization, and only on miss");
  assert.equal(sent.filter((s) => s.command === "send_message" && s.machine === "m_x").length, 1);
});
