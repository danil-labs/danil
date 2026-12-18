import assert from "node:assert/strict";
import test from "node:test";
import { type ContextInvoke, createSessionContexts, type SessionStatus } from "../../../../packages/shell/src/shell/session-contexts.ts";
import { accountReturn } from "../../../../packages/shell/src/shell/account-return-state.ts";
import { keptFields, offlineGroups, rememberGroups } from "../../../../packages/shell/src/shell/rail-known-groups.ts";
import type { SessionRailGroup } from "../../../../packages/shell/src/shell/session-groups.ts";
import { sessionVisible } from "../../../../packages/shell/src/shell/session-rail-view.ts";

const PERSON = "user_01M62PSERXKWJ3JQ8Q1A24J6C7";
const ORG = "org_01M62PT11XGX8R8J883NZVYHR6";
const context = (id: string, org: string) => ({ context_id: id, org, org_name: "Danil", plan: "paid" });
const expired: SessionStatus = {
  state: "connected",
  sessions: [
    { family: "gone", email: "a@example.com", sub: PERSON, expired: true, contexts: [context("ctx_gone", ORG)] },
    { family: "live", email: "b@example.com", contexts: [context("ctx_live", "org_live")] },
  ],
};

function rail(over: Partial<SessionRailGroup> & Pick<SessionRailGroup, "context_id" | "org">): SessionRailGroup {
  return { org_name: "Danil", plan: null, family: "gone", email: "a@example.com", available: null, added: null, person: PERSON, ...over } as SessionRailGroup;
}

test("an expired family keeps its organizations in the session set, marked expired with the person from the engine", async () => {
  const invoke: ContextInvoke = async <T>() => expired as T;
  const sessions = createSessionContexts(invoke, () => {});
  await sessions.refresh();
  const groups = sessions.groups()!;
  assert.deepEqual(groups.map((g) => g.context_id), ["ctx_gone", "ctx_live"]);
  assert.equal(groups[0].expired, true);
  assert.equal(groups[0].sub, PERSON);
  assert.equal(groups[1].expired, undefined);
  assert.equal(sessions.emptyReason("ctx_gone"), "session_expired");
  assert.equal(sessions.emptyReason("ctx_live"), null);
});

test("the rail paints an expired family offline with its last tiles, and never overwrites what it remembered", () => {
  const known = rememberGroups({}, [rail({ context_id: "ctx_old", org: ORG, available: [{ id: "w1", name: "One" }, { id: "w2", name: "Two" }], added: new Set(["w1"]) })]);
  // Sin `/me` (la sesión venció) no hay persona del registro: la da el motor.
  const fields = keptFields(known, { org: ORG, expired: true, sub: PERSON }, null);
  assert.equal(fields.offline, true);
  assert.equal(fields.person, PERSON);
  const group = rail({ context_id: "ctx_gone", org: ORG, expired: true, sub: PERSON, empty_reason: "session_expired", ...fields });
  assert.deepEqual(sessionVisible(null, [group]).map((w) => w.id), ["w1"]);
  assert.equal(rememberGroups(known, [group]), known);
  assert.deepEqual(offlineGroups(known, [group]), [], "no second offline copy of the same organization");
  assert.deepEqual(keptFields(known, { org: ORG }, null), {}, "a live group without a person yet keeps nothing");
  assert.equal(keptFields(known, { org: ORG }, PERSON).offline, undefined);
});

test("reconnecting an expired family counts its organizations as new, not as already connected", async () => {
  let current: SessionStatus = expired;
  const invoke: ContextInvoke = async <T>(command: string) => {
    if (command === "danil_sign_in") {
      current = { state: "connected", sessions: [{ family: "again", email: "a@example.com", contexts: [context("ctx_again", ORG)] }, expired.sessions![1]] };
      return {} as T;
    }
    return current as T;
  };
  const sessions = createSessionContexts(invoke, () => {});
  await sessions.refresh();
  accountReturn.clear();
  await sessions.addAccount();
  const state = accountReturn.state()!;
  assert.deepEqual(state.before, ["ctx_live"]);
  assert.ok(!state.known.some((key) => key.endsWith(`\n${ORG}`)));
  const result = accountReturn.take([
    { context_id: "ctx_again", org: ORG, org_name: "Danil", email: "a@example.com", available: [], added: new Set() },
    { context_id: "ctx_live", org: "org_live", org_name: "Danil", email: "b@example.com", available: [], added: new Set() },
  ]);
  assert.deepEqual(result, { ids: [], organizations: ["Danil"] });
});
