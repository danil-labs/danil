import assert from "node:assert/strict";
import { test } from "node:test";
import { Fleet } from "@danil/fleet";
import "../helpers/catalog.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { deriveMachineAvailability, isNoMachineError } from "../../../../packages/features/machines/src/model/availability.ts";
import { mergeByMachineId } from "../../../../packages/features/machines/src/model/merge-by-machine.ts";
import { merge, type MergeContext, type Slice } from "../../../../packages/features/machines/src/model/fleet/index.ts";

{
test("deriveMachineAvailability separates loading, unavailable, no_machines, offline and ready", () => {
  assert.deepEqual(
    deriveMachineAvailability({ permitted: true, settled: false, serviceError: false, machines: [] }),
    { kind: "loading" },
  );
  assert.deepEqual(
    deriveMachineAvailability({ permitted: false, settled: false, serviceError: false, machines: [] }),
    { kind: "unavailable", reason: "not_permitted" },
  );
  assert.deepEqual(
    deriveMachineAvailability({ permitted: true, settled: true, serviceError: true, machines: [] }),
    { kind: "unavailable", reason: "service_error" },
  );
  assert.deepEqual(
    deriveMachineAvailability({ permitted: true, settled: true, serviceError: false, machines: [] }),
    { kind: "no_machines", scope: "context" },
  );
  assert.deepEqual(
    deriveMachineAvailability({
      permitted: true,
      settled: true,
      serviceError: false,
      machines: [
        { power: "on", child: true },
        { power: "outdated", wakes: false },
      ],
    }),
    { kind: "no_machines", scope: "context" },
  );
  assert.deepEqual(
    deriveMachineAvailability({
      permitted: true,
      settled: true,
      serviceError: false,
      machines: [{ power: "off", wakes: true }, { power: "off", wakes: false }],
    }),
    { kind: "offline", wakeable: true, count: 2 },
  );
  assert.deepEqual(
    deriveMachineAvailability({
      permitted: true,
      settled: true,
      serviceError: false,
      machines: [{ power: "off", wakes: false }],
    }),
    { kind: "offline", wakeable: false, count: 1 },
  );
  assert.deepEqual(
    deriveMachineAvailability({
      permitted: true,
      settled: true,
      serviceError: false,
      machines: [{ power: "on", wakes: true }, { power: "off", wakes: false }],
    }),
    { kind: "ready", online: 1, total: 2 },
  );
});

test("isNoMachineError matches only no_machine errors", () => {
  assert.equal(isNoMachineError({ what: "none", detail: "no_machine" }), true);
  assert.equal(isNoMachineError({ what: "off", detail: "machine_off" }), false);
  assert.equal(isNoMachineError(new Error("boom")), false);
  assert.equal(isNoMachineError(null), false);
});

test("web router resolves list_workspaces from catalogWorkspaces when 0 machines exist", async () => {
  const fleet = new Fleet({
    self: null,
    connect: () => {
      throw new Error("no machines should connect");
    },
  });
  fleet.setMachines([]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
    catalogWorkspaces: () => [
      { id: "ws-free-1", name: "Personal", org: "org-free" },
      { id: "ws-free-2", name: "Notas", org: "org-free" },
    ],
  });

  const listed = (await router.handle("list_workspaces")) as {
    workspaces: { id: string; name: string; account?: { org?: string } }[];
    active: string | null;
  };
  assert.deepEqual(
    listed.workspaces.map((w) => [w.id, w.name, w.account?.org]),
    [
      ["ws-free-1", "Personal", "org-free"],
      ["ws-free-2", "Notas", "org-free"],
    ],
  );
  assert.equal(listed.active, "ws-free-1");
  assert.equal(router.unlisted(), true, "marks unlisted so an arriving machine refreshes full metadata");

  const startup = (await router.handle("workspaces_startup")) as {
    workspaces: { id: string }[];
    active: string | null;
  };
  assert.deepEqual(startup.workspaces.map((w) => w.id), ["ws-free-1", "ws-free-2"]);
  assert.equal(startup.active, "ws-free-1");
});

test("web router still rejects list_workspaces when 0 machines exist and no catalog is available", async () => {
  const fleet = new Fleet({
    self: null,
    connect: () => {
      throw new Error("no machines should connect");
    },
  });
  fleet.setMachines([]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
  });

  await assert.rejects(() => router.handle("list_workspaces"), { detail: "machine_off" });
});

test("context router lists workspaces in a 0-machine context without throwing machine_off", async () => {
  const fleet = new Fleet({
    self: null,
    connect: () => {
      throw new Error("no machines should connect");
    },
  });
  fleet.setMachines([]);
  const router = createRouter({
    self: null,
    fleet,
    native: null,
    contextInfo: (ctx) => (ctx === "ctx-free" ? { org: "org-free", plan: null } : null),
    catalogWorkspaces: () => [{ id: "ws-1", name: "Personal", org: "org-free" }],
    contextCatalogWorkspaces: (ctx) =>
      ctx === "ctx-free" ? [{ id: "ws-1", name: "Personal", org: "org-free" }] : null,
  });

  const listed = (await router.handle("list_workspaces", {}, { headers: { "x-danil-context": "ctx-free" } })) as {
    workspaces: { id: string; name: string }[];
    active: string | null;
  };
  assert.deepEqual(listed.workspaces.map((w) => [w.id, w.name]), [["ws-1", "Personal"]]);
  assert.equal(listed.active, "ws-1");
});
}

// Merged from merge-by-machine.test.ts
{
// La forma real de `/v1/machines` (machine-provisioning): la Mac conectada, una fila por organización.
const mac = (id: string, org: string) => ({ machine_id: id, name: "Mac de Alberto", state: "running" as const, kind: "connected" as const, person_id: "per_alberto", organization_id: org }) as unknown as Parameters<typeof mergeByMachineId>[0][number]["machine"];
const personal = { id: "org_personal", name: "Cuenta de Alberto" };
const danil = { id: "org_danil", name: "Danil" };

test("la misma Mac en dos organizaciones es una fila con las dos organizaciones", () => {
  const rows = mergeByMachineId([
    { machine: mac("mch_1", personal.id), organization: personal, status: "offline", at: null },
    { machine: mac("mch_1", danil.id), organization: danil, status: "online", at: 5 },
  ]);
  assert.deepEqual(rows, [{ id: "mch_1", name: "Mac de Alberto", status: "online", at: 5, organizations: [personal, danil] }]);
});

test("dos id distintos siguen siendo dos filas, distinguidas por su organización", () => {
  const rows = mergeByMachineId([
    { machine: mac("mch_1", personal.id), organization: personal, status: "online", at: null },
    { machine: mac("mch_2", danil.id), organization: danil, status: "online", at: null },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.name, r.organizations]), [
    ["mch_1", "Mac de Alberto · Cuenta de Alberto", [personal]],
    ["mch_2", "Mac de Alberto · Danil", [danil]],
  ]);
});
}

// Merged from shared-credential-multi-machine.test.ts
{
/**
 * Multi-machine `shared_credential` rules in `mergeAccounts`:
 * a single-account limit on one machine must never block adding an account
 * on another machine that has 0 accounts or does not share credentials.
 */

const REASON = "Antigravity guarda una sola sesión en esta computadora.";

const ctx: MergeContext = {
  self: "cmp_mac",
  on: () => true,
  order: ["cmp_mac", "cmp_vm"],
  registry: null,
  name: (m) => (m === "cmp_mac" ? "Mac" : "Nube"),
};

function slice(machine: string, shared_credential: string | null, accounts: { id: string; label: string; created_at: number; identity?: string | null; authenticated_at?: number | null }[]): Slice {
  return {
    machine,
    has: true,
    status: "ok",
    at: 1,
    value: {
      provider: "antigravity",
      env_var: "",
      shared_credential,
      secret_note: null,
      active: accounts[0]?.id ?? null,
      accounts: accounts.map((a) => ({ identity: null, authenticated_at: 1, ...a })),
    },
  };
}

test("mergeAccounts: local Mac shared_credential + 1 account, cloud VM shared_credential null + 0 accounts -> shared_credential is null", () => {
  const out = merge(ctx, "list_accounts", [
    slice("cmp_mac", REASON, [{ id: "a1", label: "Cuenta 1", created_at: 1, identity: "ana@danil.ai" }]),
    slice("cmp_vm", null, []),
  ]) as { shared_credential: string | null; shared_credential_by_machine?: Record<string, string>; accounts: unknown[] };

  assert.equal(out.shared_credential, null);
  assert.deepEqual(out.shared_credential_by_machine, { cmp_mac: REASON });
  assert.equal(out.accounts.length, 1);
});

}
