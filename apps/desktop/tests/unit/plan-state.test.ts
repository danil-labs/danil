/**
 * PR-4 (P1-7, P2-2, P2-3): a plan that did not arrive is `unknown`, never Free; the gates stay fail-closed;
 * the window's organization list never turns a missing plan into `""`; and the plan cache never crosses
 * organizations under the empty key when there is no context.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { classifyPlanState, isPaidPlanKey } from "../../../../packages/host/src/platform.ts";
import { clearPlanAccessCache, peekPlanAccess, readPlanAccess } from "../../../../packages/platform-client/src/organization-access.ts";
import { freeOnlyGroups } from "../../../../packages/shell/src/shell/session-rail-view.ts";

test("classifyPlanState tells unknown, free and paid apart", () => {
  assert.equal(classifyPlanState(null), "unknown");
  assert.equal(classifyPlanState(undefined), "unknown");
  assert.equal(classifyPlanState(""), "unknown");
  assert.equal(classifyPlanState("   "), "unknown");
  assert.equal(classifyPlanState("free"), "free");
  assert.equal(classifyPlanState(" Free "), "free");
  assert.equal(classifyPlanState("pro"), "paid");
  assert.equal(classifyPlanState("team"), "paid");
  assert.equal(classifyPlanState("enterprise"), "paid");
  assert.equal(classifyPlanState("plan_nuevo"), "paid", "a new server plan counts as paid without a rebuild (regla 10)");
});

test("the paid gate is fail-closed: unknown never opens it, and unknown is not counted as Free", () => {
  assert.equal(isPaidPlanKey(null), false);
  assert.equal(isPaidPlanKey(""), false);
  assert.equal(isPaidPlanKey("free"), false);
  assert.equal(isPaidPlanKey("team"), true);
  assert.equal(freeOnlyGroups([{ plan: null }]), false, "without the plan nobody is labeled Free-only");
  assert.equal(freeOnlyGroups([{ plan: "" }]), false);
  assert.equal(freeOnlyGroups([{ plan: "free" }, { plan: null }]), false);
  assert.equal(freeOnlyGroups([{ plan: "free" }]), true);
});

test("the window's organization list omits a plan that did not come instead of writing an empty one", async () => {
  const { windowActiveContext } = await import("../../../../packages/session/src/window-active-context.ts");
  const status = {
    version: 1,
    primary: "ses_a",
    default_context: "ctx_personal",
    sessions: [{
      session_id: "ses_a", sub: "user_a", email: "a@example.com",
      contexts: [
        { context_id: "ctx_personal", org: "org_personal", org_name: "Personal", plan: "free", personal: true },
        { context_id: "ctx_team", org: "org_team", org_name: "Team", role: "owner" },
      ],
    }],
  };
  const active = windowActiveContext({ last: () => status } as never);
  const state = active.organizations(async () => {}).state() as { items: { id: string; plan?: string | null; type?: string }[] };
  const team = state.items.find((item) => item.id === "org_team");
  assert.ok(team);
  assert.notEqual(team.plan, "", "a missing plan is never the empty string");
  assert.equal(classifyPlanState(team.plan), "unknown");
  assert.equal(team.type, undefined, "a non-personal organization is not typed personal");
  const personal = state.items.find((item) => item.id === "org_personal");
  assert.equal(personal?.plan, "free");
  assert.equal(personal?.type, "personal");
});

const answer = (org: string, plan: string) => ({ status: 200, body: { organization_id: org, plan_key: plan, state: "active", payer: { is_you: true } } });

test("a read without context (Desk) is never cached under the empty key: another organization's plan does not leak", async () => {
  clearPlanAccessCache();
  let serving = answer("org_personal", "free");
  let calls = 0;
  const send = (async () => { calls++; return serving; }) as never;
  const now = () => 1_000;
  const first = await readPlanAccess(null, null, { send, now });
  assert.equal(first?.organization_id, "org_personal");
  assert.equal(peekPlanAccess(null, null, now), undefined, "nothing is kept without a context");
  // The Desk session switches to the Team organization: the next read must not answer with the personal Free plan.
  serving = answer("org_team", "team");
  const second = await readPlanAccess(null, "org_team", { send, now });
  assert.equal(second?.organization_id, "org_team");
  assert.equal(second?.plan_key, "team");
  assert.equal(calls, 2, "the second read went to the network");
  // A context read still caches under its own key and does not serve the null key.
  await readPlanAccess("ctx_team", "org_team", { send, now });
  assert.equal(peekPlanAccess("ctx_team", "org_team", now)?.plan_key, "team");
  assert.equal(peekPlanAccess(null, "org_team", now), undefined);
  serving = answer("org_personal", "free");
  assert.equal((await readPlanAccess(null, null, { send, now }))?.organization_id, "org_personal", "the null key never reuses ctx_team's plan");
  clearPlanAccessCache();
});
