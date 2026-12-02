import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { windowContext } from "../../../../packages/session/src/window-context.ts";
import { watchInboxAgents } from "../../../../packages/shell/src/shell/inbox-agents-feed.ts";

type Reply = { kind: string; status?: number | null; code?: string; value?: unknown[] };

/** Un conjunto con dos organizaciones; cada `GET /v1/machines` contesta lo que diga `replies[context]`. */
function scope(replies: Record<string, () => Reply>) {
  const calls: string[] = [];
  let groups = [
    { context: "ctx_A", org: "org_A", name: "A" },
    { context: "ctx_B", org: "org_B", name: "B" },
  ];
  const ctx = windowContext({
    factory: (context: string) => ({ list: async () => { calls.push(context); return replies[context]() as never; } }),
    sessions: { handle: async () => ({ state: "connected", sessions: [] }) } as never,
    groups: () => groups as never,
    fallback: () => null,
    active: () => "ctx_A",
    fleet: () => ({ pruneContexts: () => {} }),
    revision: () => 0,
  });
  return { ctx, calls, setGroups: (next: typeof groups) => { groups = next; } };
}

const ok = (): Reply => ({ kind: "ok", value: [] });

for (const refusal of [
  { kind: "error", status: 403, code: "workspace_selection_required" },
  { kind: "error", status: 403, code: "workspace_forbidden" },
  { kind: "error", status: 403, code: "organization_access_denied" },
  { kind: "license" },
] as Reply[]) {
  test(`inventory: ${refusal.kind} ${refusal.code ?? ""} is not asked again on periodic rounds, only with force or a new set`, async () => {
    const s = scope({ ctx_A: () => refusal, ctx_B: ok });
    await s.ctx.inventory();
    assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"], "the first round asks every context, so a definitive answer invalidates the fleet");
    s.calls.length = 0;
    const again = await s.ctx.inventory();
    assert.deepEqual(s.calls, ["ctx_B"], "the refused context is reused, not asked");
    assert.equal(again?.answer.kind, "ok", "the other organization still lists");
    assert.equal(s.ctx.allSuppressed(), false);
    s.calls.length = 0;
    await s.ctx.inventory(undefined, { force: true });
    assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"], "«Reintentar» asks again");
    s.calls.length = 0;
    s.setGroups([{ context: "ctx_B", org: "org_B", name: "B" }]);
    await s.ctx.inventory();
    s.setGroups([{ context: "ctx_A", org: "org_A", name: "A" }, { context: "ctx_B", org: "org_B", name: "B" }]);
    s.calls.length = 0;
    await s.ctx.inventory();
    assert.ok(s.calls.includes("ctx_A"), "a context that left the set and came back is asked again");
  });
}

test("inventory: a context that answers ok after force leaves suppression; transient failures are never suppressed", async () => {
  let a: () => Reply = () => ({ kind: "license" });
  const s = scope({ ctx_A: () => a(), ctx_B: () => ({ kind: "error", status: 503 }) });
  await s.ctx.inventory();
  s.calls.length = 0;
  const held = await s.ctx.inventory();
  assert.deepEqual(s.calls, ["ctx_B"], "503 is asked every round");
  assert.equal(held?.answer.kind, "license");
  a = ok;
  await s.ctx.inventory(undefined, { force: true });
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"]);
});

test("inventory: allSuppressed when every context holds a definitive refusal; clearSuppressed asks one again", async () => {
  const refused = (): Reply => ({ kind: "error", status: 403, code: "workspace_selection_required" });
  const s = scope({ ctx_A: refused, ctx_B: refused });
  await s.ctx.inventory();
  assert.equal(s.ctx.allSuppressed(), true);
  s.ctx.clearSuppressed("ctx_B");
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls, ["ctx_B"]);
});

test("inventory: another 403 (organization_selection_required, no code) is asked every round", async () => {
  const s = scope({ ctx_A: () => ({ kind: "error", status: 403, code: "organization_selection_required" }), ctx_B: () => ({ kind: "error", status: 403 }) });
  await s.ctx.inventory();
  s.calls.length = 0;
  await s.ctx.inventory();
  assert.deepEqual(s.calls.sort(), ["ctx_A", "ctx_B"]);
});

const tick = () => new Promise((r) => setTimeout(r, 0));

test("inbox agents: no request without organization or workspace, one per (org, workspace), and unrelated changes do not refetch", async () => {
  const asked: (string | null | undefined)[] = [];
  const [context, setContext] = createSignal<{ orgId: string | null; workspaceId: string | null }>({ orgId: null, workspaceId: null });
  const [refresh, setRefresh] = createSignal(0);
  const [tenSeconds, setTenSeconds] = createSignal(0);
  let agents!: () => { id: string }[];
  const dispose = createRoot((d) => {
    agents = watchInboxAgents(() => { void tenSeconds(); return { ...context() }; }, refresh, async ({ workspaceId }) => { asked.push(workspaceId); return [{ id: `a-${workspaceId}` }]; });
    return d;
  });
  await tick();
  assert.deepEqual(asked, [], "without a workspace nothing is asked (the edge would answer 403)");
  assert.deepEqual(agents(), []);
  setContext({ orgId: "org_A", workspaceId: null });
  await tick();
  assert.deepEqual(asked, []);
  setContext({ orgId: "org_A", workspaceId: "11" });
  await tick();
  assert.deepEqual(asked, ["11"]);
  assert.deepEqual(agents(), [{ id: "a-11" }]);
  // El reloj de 10 s del motor y otras señales del riel recalculan el contexto sin cambiarlo.
  for (let i = 0; i < 3; i++) setTenSeconds((n) => n + 1);
  setContext({ orgId: "org_A", workspaceId: "11" });
  await tick();
  assert.deepEqual(asked, ["11"], "the same (org, workspace) is not asked again");
  setRefresh((n) => n + 1);
  await tick();
  assert.deepEqual(asked, ["11", "11"], "danil:inbox-agents-changed asks again");
  setContext({ orgId: "org_B", workspaceId: null });
  await tick();
  assert.deepEqual(asked, ["11", "11"]);
  assert.deepEqual(agents(), [], "leaving the workspace empties the list");
  dispose();
});
