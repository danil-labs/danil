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
  const freeOrg = {
    context_id: "ctx_personal",
    org: "org_personal",
    admission_required: false,
    plan: "free",
    catalog_state: "empty" as const,
    workspace_count: 0,
  };
  const okFreeCatalog = { status: "ok" as const, organizations: [freeOrg] };

  // Solo org personal Free confirmada vacía en catálogo 200 -> true.
  assert.equal(freeWithoutWorkspaces([free], okFreeCatalog), true);
  assert.equal(freeWithoutWorkspaces([{ ...free, empty_reason: "no_workspace_access" as const }], okFreeCatalog), true);

  // Org personal Free vacía + org de equipo pendiente de admisión -> false.
  assert.equal(
    freeWithoutWorkspaces([free], {
      status: "ok",
      organizations: [
        freeOrg,
        { context_id: null, org: "org_team", admission_required: true, plan: "team", catalog_state: "unavailable", workspace_count: 0 },
      ],
    }),
    false,
  );
  assert.equal(
    freeWithoutWorkspaces([free], {
      status: "ok",
      organizations: [
        freeOrg,
        { context_id: null, org: "org_pending_free", admission_required: true, plan: "free", catalog_state: "empty", workspace_count: 0 },
      ],
    }),
    false,
  );

  // Org personal Free vacía + org con plan de pago (team / pro / enterprise) -> false.
  for (const paidPlan of ["team", "pro", "enterprise"]) {
    assert.equal(
      freeWithoutWorkspaces([free], {
        status: "ok",
        organizations: [
          freeOrg,
          { context_id: "ctx_paid", org: "org_paid", admission_required: false, plan: paidPlan, catalog_state: "empty", workspace_count: 0 },
        ],
      }),
      false,
    );
    assert.equal(freeWithoutWorkspaces([free, { ...free, plan: paidPlan }], okFreeCatalog), false);
  }

  // Org en catalog_state unavailable, con plan null o con workspaces disponibles -> false.
  assert.equal(
    freeWithoutWorkspaces([free], { status: "ok", organizations: [{ ...freeOrg, catalog_state: "unavailable" }] }),
    false,
  );
  assert.equal(
    freeWithoutWorkspaces([free], { status: "ok", organizations: [{ ...freeOrg, plan: null }] }),
    false,
  );
  assert.equal(
    freeWithoutWorkspaces([free], { status: "ok", organizations: [{ ...freeOrg, catalog_state: "listed", workspace_count: 1 }] }),
    false,
  );
  assert.equal(freeWithoutWorkspaces([{ ...free, plan: null }], okFreeCatalog), false);
  assert.equal(freeWithoutWorkspaces([{ ...free, available: null }], okFreeCatalog), false);

  // Catálogo sin 200 (ausente, pending, 404/501 unsupported, error o vacío) -> false.
  assert.equal(freeWithoutWorkspaces([free], null), false);
  assert.equal(freeWithoutWorkspaces([free], { status: "pending", organizations: [] }), false);
  assert.equal(freeWithoutWorkspaces([free], { status: "unsupported", organizations: [] }), false);
  assert.equal(freeWithoutWorkspaces([free], { status: "error", organizations: [freeOrg] }), false);
  assert.equal(freeWithoutWorkspaces([free], { status: "ok", organizations: [] }), false);

  // Grupos sin asentar, con workspace local, sesión vencida o vacíos -> false.
  assert.equal(freeWithoutWorkspaces([{ ...free, settled: false }], okFreeCatalog), false);
  assert.equal(freeWithoutWorkspaces([{ ...free, free: { id: "w1", name: "Personal" } }], okFreeCatalog), false);
  assert.equal(freeWithoutWorkspaces([{ ...free, empty_reason: "session_expired" as const }], okFreeCatalog), false);
  assert.equal(freeWithoutWorkspaces([], okFreeCatalog), false);
});
