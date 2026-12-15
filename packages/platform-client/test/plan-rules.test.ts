import assert from "node:assert/strict";
import test from "node:test";
import {
  allowsChannels,
  buildBridgeOrgContext,
  formatOrganizationLabel,
  hasBusinessChannels,
  isDanilChannelPlugin,
  isPlanUpgradeRequired,
  ORG_SWITCHER_CAPABILITY,
  PLAN_UPGRADE_REQUIRED_CODE,
  planDisplayName,
} from "../src/plan-rules.ts";

test("allowsChannels permite Pro, cualquier Team y Enterprise solo en active o canceled_pending", () => {
  for (const plan_key of ["pro", "team", "enterprise"]) {
    for (const state of ["active", "canceled_pending"]) {
      assert.equal(allowsChannels({ plan_key, state }), true, `${plan_key}/${state}`);
    }
  }
  for (const state of ["none", "pending_checkout", "incomplete", "active", "canceled_pending", "suspended", "terminated"]) {
    assert.equal(allowsChannels({ plan_key: "free", state }), false, `free/${state}`);
  }
  for (const plan_key of ["pro", "team", "enterprise"]) {
    for (const state of ["none", "pending_checkout", "incomplete", "suspended", "terminated", "unknown"]) {
      assert.equal(allowsChannels({ plan_key, state }), false, `${plan_key}/${state}`);
    }
  }
  assert.equal(allowsChannels({ plan_key: "unknown", state: "active" }), false);
  assert.equal(allowsChannels(null), false);
  assert.equal(allowsChannels(undefined), false);
});

test("hasBusinessChannels sigue reservado al nombre comercial Business y Enterprise", () => {
  assert.equal(hasBusinessChannels({ plan_key: "team", edition: "business" }), true);
  assert.equal(hasBusinessChannels({ plan_key: "enterprise", edition: null }), true);
  assert.equal(hasBusinessChannels({ plan_key: "team", edition: null }), false);
  assert.equal(hasBusinessChannels({ plan_key: "team", edition: "standard" }), false);
  assert.equal(hasBusinessChannels({ plan_key: "pro", edition: null }), false);
  assert.equal(hasBusinessChannels({ plan_key: "free", edition: null }), false);
  assert.equal(hasBusinessChannels(null), false);
});

test("isDanilChannelPlugin identifica los 4 plugins de canales de Danil y excluye plugins locales", () => {
  for (const id of ["messaging", "campaigns", "inventory", "connectors", "Messaging", " inventory "]) {
    assert.equal(isDanilChannelPlugin(id), true, id);
  }
  for (const id of ["libreoffice", "computer-use", "custom", "", null, undefined]) {
    assert.equal(isDanilChannelPlugin(id), false, String(id));
  }
});

test("isPlanUpgradeRequired reconoce 403 plan_upgrade_required y el código del motor", () => {
  assert.equal(isPlanUpgradeRequired(403, PLAN_UPGRADE_REQUIRED_CODE), true);
  assert.equal(isPlanUpgradeRequired(0, PLAN_UPGRADE_REQUIRED_CODE), true);
  assert.equal(isPlanUpgradeRequired(undefined, PLAN_UPGRADE_REQUIRED_CODE), true);
  assert.equal(isPlanUpgradeRequired(500, PLAN_UPGRADE_REQUIRED_CODE), false);
  assert.equal(isPlanUpgradeRequired(403, "forbidden"), false);
  assert.equal(isPlanUpgradeRequired(403, null), false);
});

test("formatOrganizationLabel distingue cuenta personal de organización con su plan", () => {
  const labels = {
    personal: "Tu cuenta personal",
    personalWithPlan: (plan: string) => `Tu cuenta personal (${plan})`,
    orgWithPlan: (name: string, plan: string) => `${name} (${plan})`,
  };
  assert.equal(
    formatOrganizationLabel({ name: "Personal", plan: "free", personal: true }, labels),
    "Tu cuenta personal (Free)",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Juan", plan: "free", type: "personal" }, labels),
    "Tu cuenta personal (Free)",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Personal", plan: null, personal: true }, labels),
    "Tu cuenta personal",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Acme", plan: "pro" }, labels),
    "Acme (Pro)",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Acme", plan: "team", edition: "business" }, labels),
    "Acme (Business)",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Acme", plan: "team", edition: null }, labels),
    "Acme (Team)",
  );
  assert.equal(
    formatOrganizationLabel({ name: "Corp", plan: "enterprise" }, labels),
    "Corp (Enterprise)",
  );
  // Una organización no personal con plan Free no se rotula como personal.
  assert.equal(
    formatOrganizationLabel({ name: "Migrada", plan: "free", personal: false }, labels),
    "Migrada (Free)",
  );
  assert.equal(formatOrganizationLabel({ name: "SinPlan", plan: null }, labels), "SinPlan");
  assert.equal(planDisplayName("team", "business"), "Business");
  assert.equal(planDisplayName("unknown"), null);
});

test("buildBridgeOrgContext construye campos opcionales del puente danil:context / hostContext", () => {
  assert.deepEqual(
    buildBridgeOrgContext({
      name: "Personal",
      plan: "free",
      personal: true,
      capabilities: [ORG_SWITCHER_CAPABILITY],
    }),
    {
      orgName: "Personal",
      orgKind: "personal",
      planKey: "free",
      planLabel: "Free",
      capabilities: ["org-switcher"],
    },
  );
  assert.deepEqual(
    buildBridgeOrgContext({
      name: "Acme",
      plan: "team",
      edition: "business",
      personal: false,
      capabilities: [ORG_SWITCHER_CAPABILITY],
    }),
    {
      orgName: "Acme",
      orgKind: "organization",
      planKey: "team",
      planLabel: "Business",
      capabilities: ["org-switcher"],
    },
  );
  assert.deepEqual(
    buildBridgeOrgContext({ name: "Corp", plan: "enterprise", type: "organization" }),
    {
      orgName: "Corp",
      orgKind: "organization",
      planKey: "enterprise",
      planLabel: "Enterprise",
    },
  );
  // Sin datos, omite todos los campos opcionales para mantener compatibilidad aditiva.
  assert.deepEqual(buildBridgeOrgContext({}), {});
});
