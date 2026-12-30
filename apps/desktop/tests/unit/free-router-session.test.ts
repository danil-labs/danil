/** El Free router de plataforma de la ventana: anfitrión, ámbito de la organización activa, aceptar lo que se vio y logout. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { freeModelPolicyAvailable, type FreeModelPolicy } from "../../src/lib/free-model-policy.ts";
import { routerOfferState } from "../../../../packages/ui/src/lib/tasks/index.ts";
import { sendWithFreeRouterRetry } from "../../../../packages/features/chat/src/queries/free-router-send.ts";
import { activatePlatform, isPlatformPolicy, needsPlatform, setFreeRouterHost, signOutPlatform, syncPlatformFreeRouter, withdrawPlatform } from "../../../../packages/features/settings/src/queries/free-router-session.ts";

const POLICY = { workspace_id: "q3ce37ff", version: 3, providers: ["kilo", "vercel", "reflection"], lines: [], acceptance_ref: "", enabled: false, terms: [], accepted: false, authority: "platform" } as FreeModelPolicy;
const LIST = { active_workspace_id: "42", items: [{ id: "42", org: "org_A1", name: "Activa", role: "owner" }] };
const BASE = "/v1/workspaces/42/free-router";

function host(opts: { consent?: boolean; offered?: boolean; version?: number; identity?: boolean } = {}) {
  const sent: string[] = [];
  const engine: string[] = [];
  setFreeRouterHost({
    edge: async (method, path) => {
      sent.push(`${method} ${path.replace(BASE, "…")}`);
      if (method === "GET") return { status: 200, body: { offered: opts.offered ?? true, policy: { version: opts.version ?? 3, policy_id: "p", providers: ["kilo", "vercel", "reflection"] }, consent: { accepted: opts.consent ?? false, revision: 1 } } };
      if (path.endsWith("/consent")) return { status: 200, body: { accepted: method === "PUT", revision: 2 } };
      if (path.endsWith("/challenge")) return { status: 200, body: { nonce: "central-nonce", expires_at: "x" } };
      if (path.endsWith("/grant")) return { status: 200, body: { grant: "jws", expires_at: new Date(Date.now() + 120_000).toISOString() } };
      if (path.includes("/bindings/")) return { status: 204 };
      return { status: 200, body: { assignment_id: "fra_1", binding_id: "frb_1" } };
    },
    identity: async () => (opts.identity === false ? null : { sub: "user_A", list: LIST }),
    engine: () => async (command, args) => {
      engine.push(`${command}${"sub" in args ? "" : ":null"}`);
      if (command === "prove_free_router_binding") return { jwk: {}, sig: "s" };
      if (command === "free_router_binding") return { jkt: "j", nonce: "local-nonce-0001" };
      if (command === "list_workspaces") return { workspaces: [{ id: "q3ce37ff", name: "a" }, { id: "w2", name: "b" }], active: "q3ce37ff" };
      if (command === "release_free_router_owner") return { released: [{ workspace: "q3ce37ff", platformAccount: "42", bindings: ["frb_1"] }] };
      return {};
    },
    policy: async () => POLICY,
  });
  return { sent, engine };
}

test("only a policy the engine marks as platform, or its platform_required refusal, takes the platform path", () => {
  assert.equal(isPlatformPolicy(POLICY), true);
  assert.equal(isPlatformPolicy({ ...POLICY, authority: undefined } as FreeModelPolicy), false);
  assert.equal(isPlatformPolicy({ ...POLICY, authority: "local" } as FreeModelPolicy), false);
  assert.equal(freeModelPolicyAvailable(POLICY), true);
  assert.equal(freeModelPolicyAvailable({ ...POLICY, authority: undefined, enabled: false }), false);
  assert.equal(freeModelPolicyAvailable({ ...POLICY, authority: "local", enabled: false }), false);
  assert.equal(freeModelPolicyAvailable({ ...POLICY, authority: undefined, enabled: true }), true);
  assert.equal(freeModelPolicyAvailable(null), false);
  assert.equal(needsPlatform("free_router.platform_required"), true);
  assert.equal(needsPlatform({ detail: "free_router.platform_required" }), true);
  assert.equal(needsPlatform({ code: "settings.accounts.free.unavailable" }), false);
});

test("an already accepted consent is not sent again, and another policy version is not accepted", async () => {
  const { sent } = host({ consent: true });
  await activatePlatform(POLICY);
  assert.equal(sent.includes("PUT …/consent"), false);
  const other = host({ version: 4 });
  await assert.rejects(activatePlatform(POLICY), (e: { code?: string }) => e.code === "policy_changed");
  assert.deepEqual(other.sent, ["GET …"]);
  const unoffered = host({ offered: false });
  await assert.rejects(activatePlatform(POLICY), (e: { code?: string }) => e.code === "not_offered");
  assert.deepEqual(unoffered.sent, ["GET …"]);
});

test("withdrawing deletes the consent, then clears; signing out closes the union and deletes the binding", async () => {
  const { sent, engine } = host();
  await activatePlatform(POLICY);
  await withdrawPlatform(POLICY);
  assert.ok(sent.indexOf("DELETE …/consent") > 0);
  assert.equal(engine.at(-1), "clear_free_router_grant:null");
  const again = host();
  await activatePlatform(POLICY);
  await signOutPlatform(async () => {});
  assert.ok(again.engine.includes("release_free_router_owner"));
  assert.ok(again.sent.includes("DELETE …/engine-workspaces/q3ce37ff/bindings/frb_1"));
  assert.equal(again.sent.includes("DELETE …/consent"), false);
});

test("syncPlatformFreeRouter reports unconsented, not_offered and unavailable without linking or granting", async () => {
  const unconsented = host({ consent: false, offered: true });
  assert.equal(await syncPlatformFreeRouter(POLICY), "unconsented");
  assert.deepEqual(unconsented.sent, ["GET …"]);
  assert.deepEqual(unconsented.engine, []);

  const mismatch = host({ consent: true, offered: true, version: 4 });
  assert.equal(await syncPlatformFreeRouter(POLICY), "unconsented");
  assert.deepEqual(mismatch.engine, []);

  const notOffered = host({ consent: true, offered: false });
  assert.equal(await syncPlatformFreeRouter(POLICY), "not_offered");
  assert.deepEqual(notOffered.engine, []);

  const noIdentity = host({ identity: false });
  assert.equal(await syncPlatformFreeRouter(POLICY), "unavailable");
  assert.deepEqual(noIdentity.sent, []);

  setFreeRouterHost(null);
  assert.equal(await syncPlatformFreeRouter(POLICY), "unavailable");
});

test("model picker routerOfferState shows activate/ready for offered platform policy and unavailable when not_offered", () => {
  assert.equal(routerOfferState({ enabled: freeModelPolicyAvailable(POLICY), accepted: false }, null), "activate");
  assert.equal(routerOfferState({ enabled: freeModelPolicyAvailable(POLICY), accepted: true }, true), "ready");
  assert.equal(routerOfferState({ enabled: false, accepted: false }, null), "unavailable");
  assert.equal(routerOfferState({ enabled: false, accepted: true }, true), "unavailable");
});

test("sendWithFreeRouterRetry rehydrates once on free_router.platform_required and fails closed when unconsented", async () => {
  let attempts = 0;
  let asked = 0;
  const preparing: boolean[] = [];
  const result = await sendWithFreeRouterRetry(
    "danil-free/reflection/beam-free",
    async () => {
      asked++;
      return "accepted";
    },
    async () => {
      attempts++;
      if (attempts === 1) throw { detail: "free_router.platform_required" };
      return "session_1";
    },
    (waiting) => preparing.push(waiting),
  );
  assert.equal(result, "session_1");
  assert.equal(attempts, 2);
  assert.equal(asked, 1);
  assert.deepEqual(preparing, [true, false]);

  let unconsentedAttempts = 0;
  await assert.rejects(
    sendWithFreeRouterRetry(
      "danil-free/reflection/beam-free",
      async () => "unconsented",
      async () => {
        unconsentedAttempts++;
        throw { detail: "free_router.platform_required" };
      },
    ),
    (e: { detail?: string }) => e.detail === "free_router.platform_required",
  );
  assert.equal(unconsentedAttempts, 1);

  let nonFreeHydrations = 0;
  await assert.rejects(
    sendWithFreeRouterRetry(
      "claude-sonnet-4",
      async () => {
        nonFreeHydrations++;
        return "accepted";
      },
      async () => {
        throw { detail: "free_router.platform_required" };
      },
    ),
  );
  assert.equal(nonFreeHydrations, 0);
});
