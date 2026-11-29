/**
 * The usage panel names the machines where an account is signed in
 * (`UsagePanel` → `accountMachines`, read-only). It reads them from the
 * merged `list_accounts`: the same account on several machines is one row
 * with every machine; a different subscription with the same email is not.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { merge, type MergeContext, type Slice } from "../../../../packages/features/machines/src/model/fleet/index.ts";

const ctx: MergeContext = {
  self: "cmp_mac",
  on: (m) => m !== "cmp_off",
  order: ["cmp_mac", "cmp_vm", "cmp_off"],
  registry: null,
  name: (m) => (m === "cmp_mac" ? "Esta Mac" : "Nube"),
};

type Row = { id: string; identity: string | null; credential_group?: string | null };

function slice(machine: string, active: string | null, accounts: Row[]): Slice {
  return {
    machine,
    has: true,
    status: "ok",
    at: 1,
    value: {
      provider: "claude",
      env_var: "CLAUDE_CONFIG_DIR",
      shared_credential: null,
      secret_note: null,
      active,
      accounts: accounts.map((a) => ({ label: a.identity ?? a.id, created_at: 1, authenticated_at: 1, ...a })),
    },
  };
}

type Merged = { active: string | null; accounts: { id: string; machines: { machine: string; id: string; on: boolean }[] }[] };

const ORG = "7a621975-5a12-4a4c-b251-0986a77ee077";

test("same account on the Mac and in Nube: one row that names both machines", () => {
  const out = merge(ctx, "list_accounts", [
    slice("cmp_mac", "mac1", [{ id: "mac1", identity: "tools@danil.ai", credential_group: ORG }]),
    slice("cmp_vm", "vm1", [{ id: "vm1", identity: "Tools@Danil.ai", credential_group: ORG }]),
  ]) as Merged;

  assert.equal(out.accounts.length, 1);
  assert.deepEqual(out.accounts[0].machines.map((m) => [m.machine, m.on]), [["cmp_mac", true], ["cmp_vm", true]]);
  // The active account of this machine is the merged row: the panel finds its card.
  assert.equal(out.active, out.accounts[0].id);
});

test("account only on the Mac (the DLabs case): its row names only the Mac", () => {
  const out = merge(ctx, "list_accounts", [
    slice("cmp_mac", "mac1", [{ id: "mac1", identity: "tools@danil.ai", credential_group: ORG }]),
    slice("cmp_vm", null, []),
  ]) as Merged;

  assert.equal(out.accounts.length, 1);
  assert.deepEqual(out.accounts[0].machines.map((m) => m.machine), ["cmp_mac"]);
});

test("same email, different subscription: two rows, each with its machine", () => {
  const out = merge(ctx, "list_accounts", [
    slice("cmp_mac", "mac1", [{ id: "mac1", identity: "tools@danil.ai", credential_group: ORG }]),
    slice("cmp_vm", "vm1", [{ id: "vm1", identity: "tools@danil.ai", credential_group: "other-org" }]),
  ]) as Merged;

  assert.equal(out.accounts.length, 2);
  assert.deepEqual(out.accounts.map((a) => a.machines.map((m) => m.machine)), [["cmp_mac"], ["cmp_vm"]]);
});

test("a machine that is off keeps the account and says it is off", () => {
  const out = merge(ctx, "list_accounts", [
    slice("cmp_mac", "mac1", [{ id: "mac1", identity: "tools@danil.ai", credential_group: ORG }]),
    slice("cmp_off", "off1", [{ id: "off1", identity: "tools@danil.ai", credential_group: ORG }]),
  ]) as Merged;

  assert.equal(out.accounts.length, 1);
  assert.deepEqual(out.accounts[0].machines.map((m) => [m.machine, m.on]), [["cmp_mac", true], ["cmp_off", false]]);
});
