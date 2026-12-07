import assert from "node:assert/strict";
import test from "node:test";
import * as s from "../src/schema.ts";
import { billingV2 } from "../src/treasury.ts";
import { platformSession } from "../../session/src/platform-session.ts";
import { webWorkspacePicker } from "../../session/src/workspace-picker.ts";

test("string checks enforce minLength, startsWith, regex and url", () => {
  const id = s.string({ minLength: 1 });
  assert.equal(id.parse("a"), "a");
  assert.throws(() => id.parse(""), s.SchemaError);
  assert.throws(() => id.parse(123), s.SchemaError);

  const user = s.string({ startsWith: "user_" });
  assert.equal(user.parse("user_42"), "user_42");
  assert.throws(() => user.parse("org_42"), s.SchemaError);

  const numeric = s.string({ regex: /^[1-9]\d*$/ });
  assert.equal(numeric.parse("9007199254740993"), "9007199254740993");
  for (const bad of ["0", "01", "-1", "1a", ""]) assert.throws(() => numeric.parse(bad), s.SchemaError);

  const url = s.string({ url: true });
  assert.equal(url.parse("https://checkout.stripe.com/c/pay/cs_1"), "https://checkout.stripe.com/c/pay/cs_1");
  for (const bad of ["", "not-a-url", "/relative/path"]) assert.throws(() => url.parse(bad), s.SchemaError);
});

test("number checks enforce finite, integer and nonnegative boundaries", () => {
  const intNonneg = s.number({ int: true, nonnegative: true });
  assert.equal(intNonneg.parse(0), 0);
  assert.equal(intNonneg.parse(42), 42);
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "0", null]) {
    assert.throws(() => intNonneg.parse(bad), s.SchemaError);
  }

  const floatNonneg = s.number({ nonnegative: true });
  assert.equal(floatNonneg.parse(0), 0);
  assert.equal(floatNonneg.parse(2.5), 2.5);
  for (const bad of [-0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => floatNonneg.parse(bad), s.SchemaError);
  }
});

test("object strips unknown keys, preserves optional key presence and enforces never", () => {
  const schema = s.object({
    id: s.string(),
    opt: s.optional(s.string()),
    forbidden: s.optional(s.never()),
  });

  const minimal = schema.parse({ id: "ok", extra: 123 });
  assert.deepEqual(minimal, { id: "ok" });
  assert.equal("extra" in minimal, false);
  assert.equal("opt" in minimal, false);
  assert.equal("forbidden" in minimal, false);

  const explicitUndef = schema.parse({ id: "ok", opt: undefined });
  assert.equal("opt" in explicitUndef, true);
  assert.equal(explicitUndef.opt, undefined);

  assert.throws(() => schema.parse({ id: "ok", forbidden: "org_1" }), s.SchemaError);
  assert.throws(() => schema.parse(null), s.SchemaError);
  assert.throws(() => schema.parse([]), s.SchemaError);
});

test("record, array, union, enumOf, literal and catchFallback preserve error paths and fallbacks", () => {
  const rec = s.record(s.unknown());
  assert.deepEqual(rec.parse({ a: 1, b: "x" }), { a: 1, b: "x" });
  assert.throws(() => rec.parse([]), s.SchemaError);
  assert.throws(() => rec.parse(null), s.SchemaError);

  const withFallback = s.object({
    seats: s.catchFallback(s.optional(s.number({ int: true, nonnegative: true })), undefined),
    credits: s.catchFallback(s.nullish(s.object({ currency: s.literal("MXN") })), null),
  });
  assert.deepEqual(withFallback.parse({}), {});
  assert.deepEqual(withFallback.parse({ seats: -5, credits: { currency: "USD" } }), { seats: undefined, credits: null });

  const u = s.union(s.literal("active"), s.enumOf(["pending", "paid"]));
  assert.equal(u.parse("active"), "active");
  assert.equal(u.parse("paid"), "paid");
  assert.throws(() => u.parse("unknown"), (err: unknown) => err instanceof s.SchemaError && err.name === "SchemaError");

  const list = s.array(s.object({ id: s.string({ minLength: 1 }) }));
  assert.throws(() => list.parse([{ id: "ok" }, { id: "" }]), (err: unknown) => err instanceof s.SchemaError && err.path === "[1].id");
});

test("pre-login platform schemas reject malformed responses and tolerate malformed additive fields", async () => {
  const session = (body: unknown) =>
    platformSession({ origin: "https://api.danil.ai", timeoutMs: 1000 }, async () => Response.json(body));

  await assert.rejects(session({ id: "not_user", name: "Ana", workspace: null, organizations: [] }).me(), s.SchemaError);
  await assert.rejects(session({ id: "user_1", name: "Ana", workspace: "01", organizations: [] }).me(), s.SchemaError);
  await assert.rejects(session({ id: "user_1", name: "Ana", workspace: null, organizations: [], active_organization_id: "" }).me(), s.SchemaError);
  await assert.rejects(session({ items: [{ id: "0", org: "org_1", name: "W", role: "owner" }], next_cursor: null }).workspaces(), s.SchemaError);
  await assert.rejects(session({ items: [], next_cursor: "" }).workspaces(), s.SchemaError);

  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } as Storage;
  const pickerWith = (body: unknown) => webWorkspacePicker({
    call: async () => Response.json(body),
    mutation: async () => new Response(null, { status: 204 }),
  }, { store: storage });

  await assert.rejects(pickerWith({ version: 2, items: [] }).catalog(), s.SchemaError);
  await assert.rejects(pickerWith({
    version: 1,
    items: [{ session_id: "s1", sub: "user_1", contexts: [{ context_id: "c1", org: "org_1", workspaces: [], catalog_state: "bogus" }] }],
  }).catalog(), s.SchemaError);

  // Additive fields (`plan`, `role`, `personal`, `status`) with unexpected types fall back without crashing catalog.
  const tolerant = await pickerWith({
    version: 1,
    items: [{
      session_id: "s1",
      sub: "user_1",
      contexts: [{ context_id: "c1", org: "org_1", workspaces: [], plan: 99, role: [], personal: "yes", status: {} }],
    }],
  }).catalog();
  assert.equal(tolerant.organizations.length, 1);
  assert.equal(tolerant.organizations[0]?.plan, null);
  assert.equal(tolerant.organizations[0]?.role, null);
  assert.equal(tolerant.organizations[0]?.personal, undefined);
  assert.equal(tolerant.organizations[0]?.status, null);

  // Treasury catalog tolerates malformed display-only fields (`seats_included`, `included_credits`, `resource_spec`) via catchFallback.
  const api = billingV2({
    call: async () => Response.json({
      catalog_version: 4,
      plans: [{
        plan_key: "pro",
        sellable: true,
        price: { currency: "MXN", amount_micro: "1000000" },
        seats_included: -3,
        included_credits: { currency: "USD", amount_micro: "100" },
        resource_spec: { ram_mib: -512 },
      }],
      credit_packs: [],
    }),
    mutation: async () => { throw new Error("unexpected mutation"); },
  }, "org_1");
  const cat = await api.catalog();
  assert.equal(cat.plans[0]?.seats_included, undefined);
  assert.equal(cat.plans[0]?.included_credits, null);
  assert.deepEqual(cat.plans[0]?.resource_spec, { ram_mib: undefined });
});
