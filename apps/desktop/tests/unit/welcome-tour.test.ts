import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  localWelcomeSeen,
  needsWelcomeSync,
  rememberWelcomeSeen,
  serverSeen,
  shouldShowWelcome,
  WELCOME_STEPS,
  welcomeSeenKey,
} from "../../../../packages/features/onboarding/src/model/welcome-tour.ts";

test("el servidor manda: con fecha no se muestra, con null o sin campo depende de este navegador", () => {
  assert.equal(serverSeen({ id: "user_1", welcome_seen_at: "2026-11-30T00:00:00Z" }), "2026-11-30T00:00:00Z");
  assert.equal(serverSeen({ id: "user_1", welcome_seen_at: null }), null);
  assert.equal(serverSeen({ id: "user_1" }), undefined);
  assert.equal(serverSeen({ id: "user_1", welcome_seen_at: 3 }), undefined);
  assert.equal(shouldShowWelcome("2026-11-30T00:00:00Z", false), false);
  assert.equal(shouldShowWelcome(null, false), true);
  assert.equal(shouldShowWelcome(undefined, false), true);
  assert.equal(shouldShowWelcome(null, true), false);
});

test("lo visto solo aquí se vuelve a mandar al servidor (regla 10)", () => {
  assert.equal(needsWelcomeSync(undefined, true), true);
  assert.equal(needsWelcomeSync(null, true), true);
  assert.equal(needsWelcomeSync("2026-11-30T00:00:00Z", true), false);
  assert.equal(needsWelcomeSync(null, false), false);
});

test("la marca local es por persona, y tres o cuatro pasos", () => {
  const values = new Map<string, string>();
  const store = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
  rememberWelcomeSeen(store, "user_a", "2026-11-30T00:00:00Z");
  assert.equal(localWelcomeSeen(store, "user_a"), true);
  assert.equal(localWelcomeSeen(store, "user_b"), false);
  assert.equal(welcomeSeenKey("user_a"), "danil.onboarding.welcome_seen:user_a");
  assert.ok(WELCOME_STEPS.length >= 3 && WELCOME_STEPS.length <= 4);
});

test("la web solo-Free sin workspaces ofrece Desk, no crear", async () => {
  const { freeWithoutWorkspaces } = await import("../../../../packages/shell/src/shell/session-rail-view.ts");
  const free = { plan: "free", free: undefined, available: [], settled: true, empty_reason: null };
  assert.equal(freeWithoutWorkspaces([free]), true);
  assert.equal(freeWithoutWorkspaces([{ ...free, empty_reason: "no_workspace_access" as const }]), true);
  assert.equal(freeWithoutWorkspaces([{ ...free, settled: false }]), false);
  assert.equal(freeWithoutWorkspaces([{ ...free, free: { id: "w1", name: "Personal" } }]), false);
  assert.equal(freeWithoutWorkspaces([free, { ...free, plan: "team" }]), false);
  assert.equal(freeWithoutWorkspaces([{ ...free, empty_reason: "session_expired" as const }]), false);
  assert.equal(freeWithoutWorkspaces([]), false);
});
