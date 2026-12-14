import assert from "node:assert/strict";
import test from "node:test";
import {
  governedSectionFor,
  resolveSettingsWorkspaces,
  settingsScopeBadge,
  workspaceMetadataLabel,
} from "../../../../packages/features/settings/src/model/settings-workspaces.ts";

const META_LABELS = {
  personal: "Personal",
  planFree: "Free",
  planBusiness: "Business",
  planInactive: "Sin plan activo",
};

const SCOPE_LABELS = {
  orgPolicy: "Política de organización",
  organization: "Organización",
  workspace: "Workspace",
  machine: "MacBook Pro",
};

test("never exposes raw Local engine workspaces when signed out (no groups and no fallbackAccount)", () => {
  const engineWorkspaces = [
    { id: "w1", name: "Acme", logo: null },
    { id: "w2", name: "Beta", logo: "logo.png" },
  ];

  const nullGroups = resolveSettingsWorkspaces({
    activeId: "w2",
    activeContext: null,
    engineWorkspaces,
    groups: null,
  });
  assert.deepEqual(nullGroups.options, []);
  assert.equal(nullGroups.active, null);

  const emptyGroups = resolveSettingsWorkspaces({
    activeId: "w1",
    activeContext: null,
    engineWorkspaces,
    groups: [],
  });
  assert.deepEqual(emptyGroups.options, []);
  assert.equal(emptyGroups.active, null);
});

test("merges session groups across organizations and enriches logo only from engine workspaces", () => {
  const { options, active } = resolveSettingsWorkspaces({
    activeId: "ws-eng",
    activeContext: "ctx-acme",
    engineWorkspaces: [
      { id: "ws-eng", name: "Ingeniería local", logo: "eng.png" },
      { id: "ws-unlinked", name: "Solo motor", logo: null },
    ],
    groups: [
      {
        context_id: "ctx-acme",
        org: "org_acme",
        org_name: "Acme Corp",
        plan: "business",
        email: "ana@acme.test",
        family: "f1",
        added: new Set(["ws-eng"]),
        available: [
          { id: "ws-eng", name: "Ingeniería" },
          { id: "ws-hidden", name: "No agregado" },
        ],
      },
      {
        context_id: "ctx-free",
        org: "org_personal",
        org_name: null,
        plan: "free",
        email: "ana@personal.test",
        family: "f1",
        added: new Set(["ws-home"]),
        available: [{ id: "ws-home", name: "Personal" }],
      },
    ],
  });

  assert.deepEqual(
    options.map((o) => [o.id, o.context, o.active]),
    [
      ["ws-eng", "ctx-acme", true],
      ["ws-home", "ctx-free", false],
    ],
  );
  assert.equal(active?.name, "Ingeniería");
  assert.equal(active?.logo, "eng.png");
  assert.equal(active?.isOrg, true);
  assert.equal(active?.isContextOnly, undefined);
  assert.equal(workspaceMetadataLabel(active!, META_LABELS), "Acme Corp · Business");
  assert.equal(workspaceMetadataLabel(options[1], META_LABELS), "Personal · Free");
});

test("returns a static context-only card when signed-in account has 0 workspaces", () => {
  // 1. Cuenta personal Free sin workspaces todavía.
  const personalFree = resolveSettingsWorkspaces({
    activeId: null,
    activeContext: "ctx-free",
    engineWorkspaces: [],
    groups: [
      {
        context_id: "ctx-free",
        org: "org_personal",
        org_name: null,
        plan: "free",
        personal: true,
        email: "ana@danil.test",
        family: "f1",
        added: new Set(),
        available: [],
      },
    ],
    fallbackAccount: {
      email: "ana@danil.test",
      name: "Ana Pérez",
      personal: true,
    },
  });
  assert.deepEqual(personalFree.options, []);
  assert.equal(personalFree.active?.isContextOnly, true);
  assert.equal(personalFree.active?.name, "Ana Pérez");
  assert.equal(personalFree.active?.isOrg, false);
  assert.equal(workspaceMetadataLabel(personalFree.active!, META_LABELS), "Personal · Free");

  // 2. Organización inactiva/sin plan con 0 workspaces.
  const inactiveOrg = resolveSettingsWorkspaces({
    activeId: null,
    activeContext: "ctx-carvel",
    engineWorkspaces: [],
    groups: [
      {
        context_id: "ctx-carvel",
        org: "org_carvel",
        org_name: "Carvelmaq",
        plan: null,
        status: "blocked",
        email: "carvelmaq@gmail.com",
        family: "f1",
        added: new Set(),
        available: [],
      },
    ],
  });
  assert.deepEqual(inactiveOrg.options, []);
  assert.equal(inactiveOrg.active?.isContextOnly, true);
  assert.equal(inactiveOrg.active?.name, "Carvelmaq");
  assert.equal(inactiveOrg.active?.isOrg, true);
  assert.equal(
    workspaceMetadataLabel(inactiveOrg.active!, META_LABELS),
    "Carvelmaq · Sin plan activo",
  );

  // 3. Sesión iniciada en Web con groups vacío y 0 organizaciones (caso carvelmaq@gmail.com).
  const emailOnly = resolveSettingsWorkspaces({
    activeId: null,
    activeContext: null,
    engineWorkspaces: [],
    groups: [],
    fallbackAccount: {
      email: "carvelmaq@gmail.com",
      name: null,
      org: null,
      orgName: null,
      plan: null,
    },
  });
  assert.deepEqual(emailOnly.options, []);
  assert.equal(emailOnly.active?.isContextOnly, true);
  assert.equal(emailOnly.active?.name, "carvelmaq@gmail.com");
  assert.equal(emailOnly.active?.isOrg, false);
  assert.equal(workspaceMetadataLabel(emailOnly.active!, META_LABELS), "Sin plan activo");

  // 4. Sesión iniciada con groups vacío y respaldo de organización cancelada desde organizations/catalog.
  const canceledOrgFallback = resolveSettingsWorkspaces({
    activeId: null,
    activeContext: null,
    engineWorkspaces: [],
    groups: [],
    fallbackAccount: {
      org: "org_carvel",
      orgName: "Carvelmaq",
      plan: "canceled",
      email: "carvelmaq@gmail.com",
      personal: false,
    },
  });
  assert.deepEqual(canceledOrgFallback.options, []);
  assert.equal(canceledOrgFallback.active?.isContextOnly, true);
  assert.equal(canceledOrgFallback.active?.name, "Carvelmaq");
  assert.equal(
    workspaceMetadataLabel(canceledOrgFallback.active!, META_LABELS),
    "Carvelmaq · Sin plan activo",
  );
});

test("ignores unlinked activeId outside session groups", () => {
  const result = resolveSettingsWorkspaces({
    activeId: "w-unlinked",
    activeContext: null,
    engineWorkspaces: [
      { id: "w1", name: "Acme", logo: null },
      { id: "w-unlinked", name: "Solo Motor", logo: null },
    ],
    groups: [
      {
        context_id: "ctx-1",
        org: "org_1",
        org_name: "Acme",
        plan: "business",
        email: "ana@acme.test",
        family: "f1",
        added: new Set(["w1"]),
        available: [{ id: "w1", name: "Acme WS" }],
      },
    ],
  });
  assert.deepEqual(
    result.options.map((o) => [o.id, o.context]),
    [["w1", "ctx-1"]],
  );
  assert.equal(result.active?.id, "w1");
});

test("computes governed sections and discrete scope badges (including context-only cards)", () => {
  assert.equal(governedSectionFor("general", "general"), null);
  assert.equal(governedSectionFor("appearance", "appearance"), null);
  assert.equal(governedSectionFor("ai-accounts", "proveedores-ia"), "models");
  assert.equal(governedSectionFor("agents-skills", "agentes"), "agents");
  assert.equal(governedSectionFor("agents-skills", "skills"), "skills");
  assert.equal(governedSectionFor("connections", "operation"), "mcp_servers");

  assert.deepEqual(
    settingsScopeBadge({
      entryId: "agents-skills",
      workspace: { isOrg: true },
      governed: true,
      labels: SCOPE_LABELS,
    }),
    { kind: "policy", tone: "info", label: "Política de organización" },
  );

  assert.equal(
    settingsScopeBadge({
      entryId: "account",
      workspace: { isOrg: true },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    null,
  );

  assert.deepEqual(
    settingsScopeBadge({
      entryId: "general",
      workspace: { isOrg: false },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    { kind: "workspace", tone: "neutral", label: "Workspace" },
  );

  // Una tarjeta de solo contexto (0 workspaces) no muestra insignia de Workspace.
  assert.equal(
    settingsScopeBadge({
      entryId: "general",
      workspace: { isOrg: true, isContextOnly: true },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    null,
  );

  // Pero si la sección está gobernada por política de organización, conserva la insignia de política.
  assert.deepEqual(
    settingsScopeBadge({
      entryId: "ai-accounts",
      workspace: { isOrg: true, isContextOnly: true },
      governed: true,
      labels: SCOPE_LABELS,
    }),
    { kind: "policy", tone: "info", label: "Política de organización" },
  );

  assert.equal(governedSectionFor("personal-ai-agent", "external"), null);
  assert.equal(
    settingsScopeBadge({
      entryId: "personal-ai-agent",
      workspace: { isOrg: true },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    null,
  );

  assert.equal(
    settingsScopeBadge({
      entryId: "security",
      workspace: { isOrg: false },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    null,
  );

  assert.deepEqual(
    settingsScopeBadge({
      entryId: "computer-use",
      workspace: { isOrg: true },
      governed: false,
      labels: SCOPE_LABELS,
    }),
    { kind: "machine", tone: "neutral", label: "MacBook Pro" },
  );
});

test("a new Team workspace its catalog does not list yet stays in its context, never Personal · Free", () => {
  const groups = [
    {
      context_id: "ctx_free",
      org: "org_free",
      org_name: "Cuenta de Alejandro",
      plan: "free",
      email: "a@x.test",
      family: "f1",
      added: null,
      available: [{ id: "w_free", name: "Personal" }],
    },
    {
      context_id: "ctx_team",
      org: "org_team",
      org_name: "Los de siempre",
      plan: "team",
      email: "a@x.test",
      family: "f1",
      added: null,
      available: [],
    },
  ];
  const { options, active } = resolveSettingsWorkspaces({
    activeId: "331wxixe",
    activeContext: "ctx_team",
    engineWorkspaces: [],
    groups,
  });
  assert.equal(active?.context, "ctx_team");
  assert.equal(active?.id, "331wxixe");
  assert.equal(active?.orgName, "Los de siempre");
  assert.equal(active?.plan, "team");
  assert.equal(active?.isOrg, true);
  assert.equal(options.filter((o) => o.active).length, 1);
  assert.ok(options.some((o) => o.id === "w_free" && !o.active), "Personal stays listed, not active");

  // Con el motor que ya lo conoce, se usa su nombre.
  const named = resolveSettingsWorkspaces({
    activeId: "331wxixe",
    activeContext: "ctx_team",
    engineWorkspaces: [{ id: "331wxixe", name: "Ventas" }],
    groups,
  });
  assert.equal(named.active?.name, "Ventas");
  assert.equal(named.active?.context, "ctx_team");

  // Un id que ya está en otro grupo no se fabrica bajo la Team ni se elige el de la personal.
  const elsewhere = resolveSettingsWorkspaces({
    activeId: "w_free",
    activeContext: "ctx_team",
    engineWorkspaces: [],
    groups,
  });
  assert.equal(elsewhere.active, null);
  assert.ok(!elsewhere.options.some((o) => o.context === "ctx_team"), "no option is made up under the Team");
  assert.ok(elsewhere.options.every((o) => !o.active));
});
