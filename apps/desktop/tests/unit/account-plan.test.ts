import assert from "node:assert/strict";
import test from "node:test";
import {
  billingHref,
  deskBillingUrl,
  deskPlansUrl,
  isPlanAdminRole,
  planLabelKey,
  reactivateHref,
  resolveAccountGroup,
  resolveAccountPlan,
  resolveAccountPlanState,
  type AccountPlanGroup,
} from "../../../../packages/features/settings/src/model/account-plan.ts";

const group = (overrides: Partial<AccountPlanGroup>): AccountPlanGroup => ({
  context_id: "ctx-1",
  org: "org-1",
  org_name: "Acme",
  plan: "business",
  role: "admin",
  email: "admin@example.com",
  family: "fam-1",
  added: new Set(["ws-1"]),
  available: [{ id: "ws-1", name: "Main" }],
  ...overrides,
});

test("isPlanAdminRole allows only admin and owner (case-insensitive)", () => {
  assert.equal(isPlanAdminRole("owner"), true);
  assert.equal(isPlanAdminRole("admin"), true);
  assert.equal(isPlanAdminRole("  OWNER "), true);
  assert.equal(isPlanAdminRole("Admin"), true);
  assert.equal(isPlanAdminRole("member"), false);
  assert.equal(isPlanAdminRole("guest"), false);
  assert.equal(isPlanAdminRole("viewer"), false);
  assert.equal(isPlanAdminRole(""), false);
  assert.equal(isPlanAdminRole(null), false);
  assert.equal(isPlanAdminRole(undefined), false);
});

test("resolveAccountGroup prefers matching context, then workspace, and never guesses across multiple groups", () => {
  const adminGroup = group({
    context_id: "ctx-admin",
    org: "org-admin",
    org_name: "Admin Org",
    role: "owner",
    plan: "business",
    added: new Set(["ws-admin"]),
    available: [{ id: "ws-admin", name: "Admin WS" }],
  });
  const memberGroup = group({
    context_id: "ctx-member",
    org: "org-member",
    org_name: "Member Org",
    role: "member",
    plan: "pro",
    added: new Set(["ws-member"]),
    available: [{ id: "ws-member", name: "Member WS" }],
  });

  assert.equal(
    resolveAccountGroup([adminGroup, memberGroup], { workspace: "ws-member", context: "ctx-admin" })?.org,
    "org-admin",
  );
  assert.equal(
    resolveAccountGroup([adminGroup, memberGroup], { workspace: "ws-member", context: null })?.org,
    "org-member",
  );
  assert.equal(
    resolveAccountGroup([adminGroup, memberGroup], { workspace: "ws-unknown", context: null }),
    null,
  );
  assert.equal(
    resolveAccountGroup([adminGroup], { workspace: null, context: null })?.org,
    "org-admin",
  );
});

test("resolveAccountPlan unifies rail groups, webGroup, organizations, and webRailCatalog", () => {
  const rail = [
    group({ context_id: "ctx-a", org: "org-a", org_name: "Alpha", plan: null, role: null, added: new Set(["ws-a"]) }),
    group({ context_id: "ctx-b", org: "org-b", org_name: "Beta", plan: "free", role: "member", added: new Set(["ws-b"]) }),
  ];
  const orgs = [
    { id: "org-a", name: "Alpha", plan: "business", role: "owner" },
    { id: "org-b", name: "Beta", plan: "free", role: "member" },
  ];

  assert.deepEqual(
    resolveAccountPlan({ workspace: "ws-a", context: "ctx-a", groups: rail, organizations: orgs }),
    { org: "org-a", orgName: "Alpha", plan: "business", role: "owner", personal: null },
  );
  assert.deepEqual(
    resolveAccountPlan({ workspace: "ws-b", context: "ctx-b", groups: rail, organizations: orgs }),
    { org: "org-b", orgName: "Beta", plan: "free", role: "member", personal: null },
  );
  assert.deepEqual(
    resolveAccountPlan({
      workspace: null,
      groups: [],
      webGroup: { context: "ctx-w", org: "org-w", name: "Web Org", plan: "pro", role: "admin" },
    }),
    { org: "org-w", orgName: "Web Org", plan: "pro", role: "admin", personal: null },
  );
  assert.deepEqual(
    resolveAccountPlan({
      workspace: null,
      groups: null,
      organizations: orgs,
      activeOrganizationId: "org-a",
    }),
    { org: "org-a", orgName: "Alpha", plan: "business", role: "owner", personal: null },
  );
  // Respaldo de catálogo web cuando groups/organizations están vacíos.
  assert.deepEqual(
    resolveAccountPlan({
      workspace: null,
      groups: [],
      catalogOrganizations: [
        {
          context_id: null,
          org: "org-cat",
          org_name: "Catalog Corp",
          plan: null,
          role: "owner",
          status: "blocked",
        },
      ],
    }),
    {
      org: "org-cat",
      orgName: "Catalog Corp",
      plan: null,
      role: "owner",
      personal: null,
      status: "blocked",
    },
  );
});

test("personal comes only from the explicit mark, never from a Free or Pro plan", () => {
  const free = group({ context_id: "ctx-f", org: "org-f", org_name: "F", plan: "free", role: "owner", added: new Set(["ws-f"]) });
  assert.equal(resolveAccountPlan({ workspace: "ws-f", context: "ctx-f", groups: [free] })?.personal, null, "a Free plan alone is not personal");
  assert.equal(resolveAccountPlan({ workspace: "ws-f", context: "ctx-f", groups: [{ ...free, plan: "pro" }] })?.personal, null, "nor is Pro");
  assert.equal(resolveAccountPlan({ workspace: "ws-f", context: "ctx-f", groups: [{ ...free, personal: true }] })?.personal, true);
  assert.equal(resolveAccountPlan({ workspace: "ws-f", context: "ctx-f", groups: [{ ...free, org_type: "personal" }] })?.personal, true);
  assert.equal(resolveAccountPlan({ workspace: "ws-f", context: "ctx-f", groups: [{ ...free, org_type: "organization" }] })?.personal, false, "a Free team is not personal");
  assert.equal(
    resolveAccountPlan({ workspace: null, groups: null, organizations: [{ id: "org-p", plan: "pro", role: "owner", type: "personal" }], activeOrganizationId: "org-p" })?.personal,
    true,
  );
  assert.equal(resolveAccountPlan({ workspace: null, webGroup: { org: "org-w", plan: "free", personal: false } })?.personal, false);
});

test("resolveAccountPlanState hides billing when signed out or confirmed non-admin member", () => {
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: false,
      workspace: null,
      groups: [],
    }),
    { kind: "hidden" },
  );

  // Miembro confirmado en plan pagado, Free o inactivo: siempre oculto.
  for (const plan of ["business", "free", null, "canceled"]) {
    assert.deepEqual(
      resolveAccountPlanState({
        signedIn: true,
        workspace: "ws-1",
        context: "ctx-1",
        groups: [group({ plan, role: "member" })],
      }),
      { kind: "hidden" },
      `member must stay hidden for plan=${String(plan)}`,
    );
  }

  // Plan pagado activo sin rol admin confirmado: oculto (no mostrar activar ni administrar).
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      workspace: "ws-1",
      context: "ctx-1",
      groups: [group({ plan: "business", role: null })],
    }),
    { kind: "hidden" },
  );
});

test("resolveAccountPlanState returns manage for confirmed active paid plans with admin/owner role", () => {
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: false,
      workspace: "ws-1",
      context: "ctx-1",
      groups: [group({ org: "org_acme", org_name: "Acme", plan: "team", role: "owner", personal: false })],
    }),
    {
      kind: "manage",
      org: "org_acme",
      orgName: "Acme",
      plan: "team",
      personal: false,
      href: billingHref(),
    },
  );

  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: true,
      webOrigin: "https://app.danil.ai",
      workspace: "ws-1",
      context: "ctx-1",
      groups: [group({ org: "org_p", org_name: "Personal", plan: "pro", role: "admin", personal: true })],
    }),
    {
      kind: "manage",
      org: "org_p",
      orgName: "Personal",
      plan: "pro",
      personal: true,
      href: deskBillingUrl("org_p", "https://app.danil.ai"),
    },
  );
});

test("resolveAccountPlanState returns activate with reactivateHref for inactive/unsubscribed orgs", () => {
  for (const plan of [null, "", "none", "inactive", "canceled", "past_due"]) {
    assert.deepEqual(
      resolveAccountPlanState({
        signedIn: true,
        nativeWindow: false,
        workspace: null,
        context: "ctx-1",
        groups: [group({ org: "org_acme", org_name: "Acme", plan, role: "owner", available: [] })],
      }),
      {
        kind: "activate",
        org: "org_acme",
        orgName: "Acme",
        reason: "inactive",
        cta: "activate_plan",
        personal: false,
        href: reactivateHref("org_acme"),
      },
      `inactive plan=${String(plan)} should activate_plan`,
    );
  }

  // Organización bloqueada/suspendida aunque tenga plan previo guardado.
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: true,
      webOrigin: "https://app.danil.ai",
      workspace: null,
      groups: [],
      organizations: [{ id: "org_acme", name: "Acme", plan: "pro", role: "owner", status: "blocked" }],
      activeOrganizationId: "org_acme",
    }),
    {
      kind: "activate",
      org: "org_acme",
      orgName: "Acme",
      reason: "inactive",
      cta: "activate_plan",
      personal: false,
      href: reactivateHref("org_acme", undefined, "https://app.danil.ai"),
    },
  );
});

test("resolveAccountPlanState returns activate with view_plans for Free and signed-in empty-groups accounts", () => {
  // Plan Free (preserva personal: true para «Crear nueva organización»).
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: false,
      workspace: null,
      context: "ctx-free",
      groups: [group({ context_id: "ctx-free", org: "org_free", org_name: "Cuenta de Ana", plan: "free", role: "owner", personal: true, available: [] })],
    }),
    {
      kind: "activate",
      org: "org_free",
      orgName: "Cuenta de Ana",
      reason: "free",
      cta: "view_plans",
      personal: true,
      href: billingHref(),
    },
  );

  // Caso cuenta sin organizaciones: sesión iniciada en Web con groups vacío y sin organizaciones activas.
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: false,
      workspace: null,
      groups: [],
      organizations: [],
      catalogOrganizations: [],
    }),
    {
      kind: "activate",
      org: null,
      orgName: null,
      reason: "inactive",
      cta: "view_plans",
      personal: false,
      href: billingHref(),
    },
  );

  // En Desk sin organización pagada usa deskPlansUrl.
  assert.deepEqual(
    resolveAccountPlanState({
      signedIn: true,
      nativeWindow: true,
      webOrigin: "https://app.danil.ai",
      workspace: null,
      groups: [],
    }),
    {
      kind: "activate",
      org: null,
      orgName: null,
      reason: "inactive",
      cta: "view_plans",
      personal: false,
      href: deskPlansUrl("https://app.danil.ai"),
    },
  );
});

test("deskBillingUrl, deskPlansUrl and planLabelKey produce expected URLs and translation keys", () => {
  assert.equal(
    deskBillingUrl("org_123"),
    "https://app.danil.ai/billing?org=org_123&return=desk",
  );
  assert.equal(
    deskBillingUrl("org_123", "https://beta.danil.ai"),
    "https://beta.danil.ai/billing?org=org_123&return=desk",
  );
  assert.equal(
    deskPlansUrl("https://app.danil.ai"),
    "https://app.danil.ai/billing?return=desk",
  );
  assert.equal(deskPlansUrl("https://app.danil.ai", "org_123"), "https://app.danil.ai/billing?org=org_123&return=desk");
  assert.equal(planLabelKey("free"), "settings.account.plan_free");
  assert.equal(planLabelKey("Pro"), "settings.account.plan_pro");
  assert.equal(planLabelKey("BUSINESS"), "settings.account.plan_business");
  assert.equal(planLabelKey("team"), null, "sin la edición no se sabe si es Team o Business");
  assert.equal(planLabelKey("team", null), "settings.account.plan_team");
  assert.equal(planLabelKey("team", "business"), "settings.account.plan_business");
  assert.equal(planLabelKey("custom-tier"), null);
  assert.equal(planLabelKey(null), null);
});
