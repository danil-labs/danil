import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  localWelcomeSeen,
  needsWelcomeSync,
  PERSONAL_AUDIENCE,
  type SessionPlan,
  UNKNOWN_AUDIENCE,
  placeCard,
  rememberWelcomeSeen,
  serverSeen,
  shouldShowWelcome,
  stepCopy,
  stepExamples,
  tourAudience,
  tourSteps,
  welcomeSeenKey,
} from "../../../../packages/features/onboarding/src/model/welcome-tour.ts";
import { hasBusinessChannels, parsePlanAccess } from "../../../../packages/platform-client/src/organization-access.ts";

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

test("la marca local es por persona", () => {
  const values = new Map<string, string>();
  const store = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
  rememberWelcomeSeen(store, "user_a", "2026-11-30T00:00:00Z");
  assert.equal(localWelcomeSeen(store, "user_a"), true);
  assert.equal(localWelcomeSeen(store, "user_b"), false);
  assert.equal(welcomeSeenKey("user_a"), "danil.onboarding.welcome_seen:user_a");
});

const plan = (body: Record<string, unknown>) => parsePlanAccess({ organization_id: "org_1", state: "active", payer: { is_you: true }, ...body });
const audienceOf = (body: Record<string, unknown> | null) => {
  const access = body ? plan(body) : null;
  return tourAudience(access, hasBusinessChannels(access));
};

test("el paso de canales solo sale en Business (Team con edición Business) y Enterprise", () => {
  const withChannels = (body: Record<string, unknown> | null) => tourSteps(audienceOf(body)).includes("channels");
  assert.equal(withChannels({ plan_key: "team", edition: "business" }), true);
  assert.equal(withChannels({ plan_key: "enterprise", edition: null }), true);
  assert.equal(withChannels({ plan_key: "team", edition: null }), false);
  assert.equal(withChannels({ plan_key: "team" }), false);
  assert.equal(withChannels({ plan_key: "pro", edition: "business" }), false);
  assert.equal(withChannels({ plan_key: "free" }), false);
  assert.equal(withChannels(null), false);
});

test("sin la lectura de cobro vale el plan de la sesión, y nunca se afirma una cuenta personal", () => {
  const from = (session: SessionPlan | null) => tourAudience(null, false, session);
  assert.deepEqual(from(null), UNKNOWN_AUDIENCE);
  assert.deepEqual(from({ plan: null }), UNKNOWN_AUDIENCE);
  assert.deepEqual(from({ plan: "team" }), { tier: "team", member: true });
  assert.deepEqual(from({ plan: "enterprise" }), { tier: "business", member: true });
  assert.equal(tourSteps(from({ plan: "enterprise" })).includes("channels"), true);
  assert.deepEqual(from({ plan: "pro", personal: true }), PERSONAL_AUDIENCE);
  assert.equal(stepCopy("projects", from({ plan: "team" })).title, "onboarding.welcome.projects.member.title");
  assert.equal(stepCopy("projects", UNKNOWN_AUDIENCE).title, "onboarding.welcome.projects.title");
  // Con la lectura de cobro, la sesión no opina.
  assert.deepEqual(tourAudience(plan({ plan_key: "pro" }), false, { plan: "team" }), PERSONAL_AUDIENCE);
  // Lo que recibe un miembro: plan y edición, sin quién paga.
  assert.deepEqual(audienceOf({ plan_key: "team", edition: "business", payer: undefined }), { tier: "business", member: true });
});

test("los pasos y textos cambian con el plan y el rol, y se saltan los que no están en pantalla", () => {
  const owner = audienceOf({ plan_key: "team", edition: "business" });
  const member = audienceOf({ plan_key: "team", edition: "business", payer: { is_you: false } });
  const pro = audienceOf({ plan_key: "pro" });
  assert.deepEqual(owner, { tier: "business", member: false });
  assert.deepEqual(member, { tier: "business", member: true });
  assert.deepEqual(pro, { tier: "personal", member: false });
  // Sin `payer` no se presume que sea quien paga.
  assert.equal(audienceOf({ plan_key: "team", payer: null }).member, true);
  assert.equal(stepCopy("projects", owner).title, "onboarding.welcome.projects.team.title");
  assert.equal(stepCopy("projects", member).title, "onboarding.welcome.projects.member.title");
  assert.equal(stepCopy("projects", pro).title, "onboarding.welcome.projects.title");
  assert.equal(stepCopy("agents", owner).title, "onboarding.welcome.agents.business.title");
  assert.equal(stepCopy("agents", audienceOf({ plan_key: "team" })).title, "onboarding.welcome.agents.title");
  assert.equal(stepCopy("credits", pro).title, "onboarding.welcome.credits.title");
  assert.equal(stepCopy("credits", member).title, "onboarding.welcome.credits.team.title");
  assert.deepEqual(tourSteps(owner, (step) => step !== "credits"), ["projects", "inbox", "agents", "channels", "composer"]);
  assert.deepEqual(tourSteps(pro, () => false), []);
});

test("los ejemplos se pueden probar: el composer recibe un pedido según el plan y el saldo abre la barra real", () => {
  const prompts = (body: Record<string, unknown>) => stepExamples("composer", audienceOf(body)).map((e) => e.kind === "prompt" && e.text);
  assert.deepEqual(prompts({ plan_key: "pro" }), ["onboarding.welcome.prompt.summary.text", "onboarding.welcome.prompt.deck.text"]);
  assert.deepEqual(prompts({ plan_key: "team" }), ["onboarding.welcome.prompt.weekly.text"]);
  assert.deepEqual(prompts({ plan_key: "team", edition: "business" }), ["onboarding.welcome.prompt.quote.text", "onboarding.welcome.prompt.replies.text"]);
  assert.deepEqual(stepExamples("credits", PERSONAL_AUDIENCE), [{ label: "onboarding.welcome.example.credits", kind: "open", target: '[data-provider-usage="danil"]' }]);
  assert.deepEqual(stepExamples("agents", PERSONAL_AUDIENCE), [{ label: "onboarding.welcome.example.agents", kind: "expand", section: "agents" }]);
});

test("la tarjeta queda junto a la pieza y dentro de la ventana; en pantallas angostas va abajo", () => {
  const viewport = { width: 1280, height: 800 };
  const card = { width: 336, height: 240 };
  // Riel izquierdo: a la derecha.
  assert.deepEqual(placeCard({ top: 200, left: 8, width: 240, height: 36 }, viewport, card), { top: 200, left: 260, side: "right" });
  // Composer ancho abajo: encima.
  assert.deepEqual(placeCard({ top: 640, left: 300, width: 860, height: 120 }, viewport, card), { top: 388, left: 300, side: "top" });
  // Sin pieza: centrada.
  assert.deepEqual(placeCard(null, viewport, card), { top: 280, left: 472, side: "center" });
  // Nunca se sale por abajo.
  const low = placeCard({ top: 760, left: 8, width: 240, height: 30 }, viewport, card);
  assert.ok(low.top + card.height <= viewport.height - 12);
  // Móvil: abajo, a lo ancho.
  assert.deepEqual(placeCard({ top: 100, left: 0, width: 300, height: 40 }, { width: 390, height: 800 }, { width: 366, height: 240 }), { top: 548, left: 12, side: "center" });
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
