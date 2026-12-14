import assert from "node:assert/strict";
import test from "node:test";
import { accountReturn } from "../../../../packages/shell/src/shell/account-return-state.ts";
import { accountReturnTarget } from "../../../../packages/shell/src/shell/account-return-target.ts";
import type { SessionFamily } from "../../../../packages/shell/src/shell/session-context-types.ts";
import { type ContextGroup, type ContextInvoke, createSessionContexts, type SessionStatus } from "../../../../packages/shell/src/shell/session-contexts.ts";

const ctx = (context_id: string, org: string, org_name: string) => ({ context_id, org, org_name, plan: "paid" });
const ana = (family: string, contexts: SessionFamily["contexts"]): SessionFamily => ({ family, email: "Ana@example.com", contexts });
const before: SessionStatus = { state: "connected", sessions: [ana("f1", [ctx("c1", "org_a", "Acme")])] };

/** Inicia sesión con «Agregar otro workspace» y devuelve lo que el riel ve al volver. */
async function addWith(after: SessionStatus) {
  accountReturn.clear();
  let status = before;
  const invoke: ContextInvoke = async <T>(command: string) => {
    if (command === "danil_sign_in") { status = after; return after as T; }
    return structuredClone(status) as T;
  };
  const sessions = createSessionContexts(invoke, () => {});
  await sessions.refresh();
  await sessions.addAccount();
  const groups = (sessions.groups() ?? []).map((g: ContextGroup) => ({ ...g, available: [{ id: `w-${g.org}` }], added: new Set([`w-${g.org}`]) }));
  const state = accountReturn.state();
  return { target: accountReturnTarget(groups, state?.before ?? [], state?.known), result: accountReturn.take(groups) };
}

test("same account and same organization: the renewed context reads as already connected, not as added", async () => {
  const { result, target } = await addWith({ state: "connected", sessions: [ana("f1", []), ana("f2", [ctx("c2", "org_a", "Acme")])] });
  assert.deepEqual(result, { ids: [], organizations: [], already: true });
  assert.equal(target, null);
  assert.equal(accountReturn.state(), null);
});

test("no new organization: an empty session of the same person says already connected instead of staying silent", async () => {
  const { result } = await addWith({ state: "connected", sessions: [ana("f1", [ctx("c1", "org_a", "Acme")]), { ...ana("f2", []), email: "ana@example.com " }] });
  assert.deepEqual(result, { ids: [], organizations: [], already: true });
});

test("a new account without organizations is not reported as already connected", async () => {
  const { result } = await addWith({ state: "connected", sessions: [ana("f1", [ctx("c1", "org_a", "Acme")]), { family: "f2", email: "beto@example.com", contexts: [] }] });
  assert.equal(result, null);
});

test("mixed login: the notice and the opened workspace name only the organizations that were not there", async () => {
  const { result, target } = await addWith({ state: "connected", sessions: [ana("f1", []), ana("f2", [ctx("c2", "org_a", "Acme"), ctx("c3", "org_b", "Beta")])] });
  assert.deepEqual(result, { ids: ["w-org_b"], organizations: ["Beta"] });
  assert.deepEqual(target, { id: "w-org_b", context: "c3" });
});

test("another person in an organization already in the rail is still a new account", async () => {
  const { result } = await addWith({ state: "connected", sessions: [ana("f1", [ctx("c1", "org_a", "Acme")]), { family: "f2", email: "beto@example.com", contexts: [ctx("c2", "org_a", "Acme")] }] });
  assert.deepEqual(result, { ids: ["w-org_a"], organizations: ["Acme"] });
});
