import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { type CarryEngine, type WorkStatus } from "../../../../packages/features/machines/src/model/carryTypes.ts";
import { CarryError, PART_ATTEMPTS, cancelCarry, carryWork, newState } from "../../../../packages/features/machines/src/queries/carryRun.ts";
import { initialSelection, needsSheet, sizeVerdict, bringBranch, bringSelection, keyVerdict, withoutRemote } from "../../../../packages/features/machines/src/model/carryPlan.ts";
import { Fleet, type Link, type MachineInfo } from "@terminus/fleet";
import "../helpers/catalog.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";

{
/**
 * Llevar trabajo entre máquinas (`packages/carry`) contra dos motores falsos:
 * el origen exporta un archivo, el cliente lo copia por partes y el destino lo
 * importa. Se comprueba lo que la hoja promete: reintentar sigue desde la parte
 * que falló, la base que falta pide el bundle completo, un proyecto que falta
 * se clona antes de importar y cancelar borra en las dos máquinas.
 */

const status = (extra: Partial<WorkStatus> = {}): WorkStatus => ({
  branch: "feat/run-on-bundle",
  head: "a1",
  upstream: "origin/feat/run-on-bundle",
  remoteBase: "9f",
  remoteUrl: "https://github.com/danil-labs/danil.git",
  ahead: 3,
  changed: 5,
  untracked: 2,
  largeUntracked: [{ path: "data/big.csv", bytes: 300 * 1024 * 1024 }],
  ignored: [
    { path: ".env.local", bytes: 812, suggested: true },
    { path: ".claude/settings.local.json", bytes: 1100, suggested: false },
    { path: "dump.sql", bytes: 5 * 1024 * 1024, suggested: false },
  ],
  ignoredSkipped: ["node_modules/", "target/"],
  lfs: false,
  submodules: false,
  takenAt: 1_760_000_000,
  ...extra,
});

type Machine = { transfers: Map<string, Buffer>; projects: Set<string>; calls: string[]; missingBase?: boolean };

/** Dos motores en memoria con las reglas del contrato: partes idempotentes por offset, sha256 al importar. */
function fakeEngines(payload: Buffer, opts: { failWriteAt?: number[]; failWith?: string; tooLarge?: boolean } = {}) {
  const machines: Record<string, Machine> = {
    mac: { transfers: new Map(), projects: new Set(["p1"]), calls: [] },
    vm: { transfers: new Map(), projects: new Set(["p1"]), calls: [] },
  };
  const failWriteAt = [...(opts.failWriteAt ?? [])];
  const exports: { full: boolean; files: string[]; exclude: string[]; recipientKey?: string | null }[] = [];
  const imports: Parameters<CarryEngine["importWork"]>[1][] = [];
  const engine: CarryEngine = {
    async status(machine) {
      machines[machine].calls.push("work_status");
      return status();
    },
    async exportWork(machine, args) {
      machines[machine].calls.push("work_export");
      exports.push({ full: args.full, files: args.files, exclude: args.exclude, recipientKey: args.recipientKey });
      if (opts.tooLarge) throw { what: { clave: "work.error.too_large" }, detail: "" };
      const transfer = `t-${args.operation}`;
      machines[machine].transfers.set(transfer, payload);
      return { transfer, bytes: payload.length, sha256: createHash("sha256").update(payload).digest("hex"), head: "a1", wip: "w1", base: args.full ? null : "9f" };
    },
    async readPart(machine, { transfer, offset, size }) {
      machines[machine].calls.push(`read@${offset}`);
      const all = machines[machine].transfers.get(transfer);
      if (!all) throw { what: { clave: "work.error.transfer_missing" }, detail: "" };
      const chunk = all.subarray(offset, offset + Math.min(size, 4 * 1024 * 1024));
      return { data: chunk.toString("base64"), eof: offset + chunk.length >= all.length };
    },
    async writePart(machine, { transfer, offset, data }) {
      if (failWriteAt[0] === offset) {
        failWriteAt.shift();
        throw { what: { clave: "shell.service.unreachable" }, detail: opts.failWith ?? "io" };
      }
      machines[machine].calls.push(`write@${offset}`);
      const bytes = Buffer.from(data, "base64");
      const prev = machines[machine].transfers.get(transfer) ?? Buffer.alloc(0);
      const next = Buffer.alloc(Math.max(prev.length, offset + bytes.length));
      prev.copy(next);
      bytes.copy(next, offset);
      machines[machine].transfers.set(transfer, next);
      return { received: next.length };
    },
    async importWork(machine, args) {
      const m = machines[machine];
      imports.push(args);
      if (args.probe) {
        m.calls.push("probe");
        return { head: "", base: "", branch: null, files: [], snapshot: false };
      }
      m.calls.push("work_import");
      if (!m.projects.has(args.project) && args.create && exports.at(-1)?.full) m.projects.add(args.create.id);
      if (!m.projects.has(args.project)) throw { what: { clave: "work.error.project_missing" }, detail: "" };
      const got = m.transfers.get(args.transfer) ?? Buffer.alloc(0);
      if (createHash("sha256").update(got).digest("hex") !== args.sha256) throw { what: { clave: "work.error.sha_mismatch" }, detail: "" };
      if (m.missingBase && exports.at(-1)?.full !== true) throw { what: { clave: "work.error.missing_base" }, detail: "" };
      return { head: "a1", base: "w1", branch: null, files: [".env.local"], snapshot: true };
    },
    async key(machine) {
      return { publicKey: `key-of-${machine}` };
    },
    async cancel(machine, { transfer }) {
      machines[machine].calls.push("work_cancel");
      machines[machine].transfers.delete(transfer);
    },
  };
  return { engine, machines, exports, imports };
}

const PART = 256 * 1024;
const payload = Buffer.from(Array.from({ length: 700 * 1024 }, (_, i) => i % 251));
const job = (extra = {}) => ({ source: "mac", target: "vm", project: "p1", task: null, selection: initialSelection(status()), partSize: PART, ...extra });

test("sin trabajo sin subir y con el proyecto en el destino se manda sin hoja", () => {
  const clean = status({ ahead: 0, changed: 0, untracked: 0 });
  assert.equal(needsSheet(clean, true), false);
  assert.equal(needsSheet(clean, false), true, "el destino sin el proyecto abre la hoja para clonar con avance");
  assert.equal(needsSheet(status(), true), true);
  assert.equal(sizeVerdict(50 * 1024 * 1024), "ok");
  assert.equal(sizeVerdict(150 * 1024 * 1024), "warn");
  assert.equal(sizeVerdict(1500 * 1024 * 1024), "block");
});

test("se cortó la copia: dice en qué parte y reintentar sigue desde ahí sin volver a exportar", async () => {
  // Tantas veces seguidas como intentos tiene una parte: ya no es un tropiezo del camino.
  const { engine, machines } = fakeEngines(payload, { failWriteAt: Array(PART_ATTEMPTS).fill(PART), failWith: "machine_timeout" });
  const state = newState("op2");
  await assert.rejects(carryWork(engine, job(), state, {}), (e: unknown) => {
    assert.ok(e instanceof CarryError);
    assert.deepEqual({ code: e.failure.code, part: "part" in e.failure ? e.failure.part : 0, parts: "parts" in e.failure ? e.failure.parts : 0 }, { code: "interrupted", part: 2, parts: 3 });
    return true;
  });
  machines.mac.calls.length = 0;
  machines.vm.calls.length = 0;
  const result = await carryWork(engine, job(), state, {});
  assert.equal(result.baseRef, "w1");
  assert.ok(!machines.mac.calls.includes("work_export"), "reintentar volvió a exportar");
  assert.deepEqual(machines.vm.calls.filter((c) => c.startsWith("write@")), [`write@${PART}`, `write@${2 * PART}`], "reintentar no siguió desde la parte que falló");
  assert.ok(machines.vm.transfers.get("t-op2")?.equals(payload));
});

test("sin el proyecto en el destino se clona antes de copiar; si el import lo echa en falta, también", async () => {
  const { engine, machines } = fakeEngines(payload);
  machines.vm.projects.clear();
  const clones: string[] = [];
  const clone = async (progress: (phase: string, percent: number | null) => void) => {
    progress("receiving", 40);
    clones.push("clone");
    machines.vm.projects.add("p1");
  };
  const steps: string[] = [];
  await carryWork(engine, job(), newState("op5"), { hasProject: async () => machines.vm.projects.has("p1"), clone, progress: (p) => steps.push(p.step) });
  assert.deepEqual(clones, ["clone"]);
  assert.ok(steps.indexOf("clone") < steps.indexOf("copy"));

  machines.vm.projects.clear();
  clones.length = 0;
  await carryWork(engine, job(), newState("op6"), { clone });
  assert.deepEqual(clones, ["clone"], "el import sin proyecto no clonó y reintentó");
});

test("cancelar a media copia se detiene entre partes y borra en las dos máquinas", async () => {
  const { engine, machines } = fakeEngines(payload);
  const state = newState("op8");
  let parts = 0;
  const cancelled = () => parts >= 1;
  await assert.rejects(
    carryWork(engine, job(), state, { cancelled, progress: (p) => { if (p.step === "copy" && p.sent > 0) parts++; } }),
    (e: unknown) => e instanceof CarryError && e.failure.code === "cancelled",
  );
  await cancelCarry(engine, job(), state);
  assert.ok(!machines.mac.transfers.has("t-op8"));
  assert.ok(!machines.vm.transfers.has("t-op8"));
});

test("traer: sin ignorados marcados y la rama local que recibe el trabajo viaja en el import", async () => {
  assert.deepEqual(bringSelection(status()).files, [], "al traer se marcó un ignorado");
  assert.equal(bringBranch(status(), "vm-alberto"), "feat/run-on-bundle");
  assert.equal(bringBranch(status({ branch: null, head: "0123456789" }), "VM Alberto"), "terminus/vm-alberto-0123456");
  const { engine, imports } = fakeEngines(payload);
  const back = { source: "vm", target: "mac", project: "p1", task: "t1", selection: bringSelection(status()), partSize: PART, branchAs: "feat/run-on-bundle" };
  // El falso guarda la transferencia en la máquina que exporta: aquí, la VM.
  await carryWork(engine, back, newState("op9"));
  assert.equal(imports.at(-1)?.branchAs, "feat/run-on-bundle");
  assert.equal(imports.find((a) => a.probe)?.branchAs, undefined, "despertar no lleva rama");
});

test("un proyecto sin remoto viaja entero y el destino lo crea con el mismo id, sin clonar", async () => {
  const local = status({ remoteBase: null, remoteUrl: null, upstream: null });
  assert.equal(withoutRemote(local, null), true);
  assert.equal(withoutRemote(status(), null), false);
  const { engine, machines, imports, exports } = fakeEngines(payload);
  machines.vm.projects.clear();
  const job = { source: "mac", target: "vm", project: "p1", task: null, selection: initialSelection(local), partSize: PART, create: { name: "notas", id: "p1" } };
  const result = await carryWork(engine, job, newState("op10"), { hasProject: async () => false, clone: undefined });
  assert.equal(result.baseRef, "w1");
  assert.equal(exports.at(-1)?.full, true, "sin remoto no viajó la historia completa");
  assert.deepEqual(imports.at(-1)?.create, { name: "notas", id: "p1" });
  assert.ok(machines.vm.projects.has("p1"));
});

test("sellado: la llave del destino se fija la primera vez, un cambio se nota y el export sale sellado con ella", async () => {
  assert.equal(keyVerdict(undefined, "k1"), "new");
  assert.equal(keyVerdict("k1", "k1"), "same");
  assert.equal(keyVerdict("k1", "k2"), "changed");
  const { engine, exports } = fakeEngines(payload);
  const { publicKey } = await engine.key("vm");
  await carryWork(engine, job({ recipientKey: publicKey }), newState("op11"));
  assert.equal(exports.at(-1)?.recipientKey, "key-of-vm");
  await carryWork(engine, job(), newState("op12"));
  assert.equal(exports.at(-1)?.recipientKey, undefined, "sin llave el export no lleva recipientKey");
});
}

// Merged from carry-same-workspace.test.ts
{
/**
 * C1 (plan de sesiones por organización, § 16): carry lleva un proyecto entre dos
 * motores que tienen el MISMO id de workspace, con `@terminus/carry`, el router de la ventana
 * y la flota de verdad. Aquí ya se leyó `list_workspaces` (`hasHere` es cierto) y aun así cada
 * `work_*` va a la máquina que nombra su cabecera, con el workspace y el proyecto tal cual.
 */

type Args = Record<string, unknown>;
type Call = { command: string; args: Args; workspace: string | null };

const PAYLOAD = Buffer.from("bundle del proyecto").toString("base64");
const BYTES = Buffer.from(PAYLOAD, "base64").length;
const WORKSPACE = "w";

function fakeLink(answers: Record<string, (args: Args) => unknown>) {
  const calls: Call[] = [];
  const link: Link & { calls: Call[] } = {
    calls,
    state: () => "online",
    call(_id, command, workspace, _folder, args) {
      calls.push({ command, args: args as Args, workspace });
      const answer = answers[command];
      return answer ? Promise.resolve({ value: answer(args as Args), cached: null }) : Promise.reject({ code: "command" });
    },
    onState: () => () => {},
    onEvents: () => () => {},
    subscribe() {},
    start() {},
    close() {},
  };
  return link;
}

function setup(vmInfo: MachineInfo) {
  const native: Call[] = [];
  const answers: Record<string, (args: Args) => unknown> = {
    list_workspaces: () => ({ workspaces: [{ id: WORKSPACE, name: "W" }], active: WORKSPACE }),
    work_status: () => ({ branch: "main", ahead: 1, changed: 0, untracked: 0, ignored: [], largeUntracked: [], ignoredSkipped: [] }),
    work_export: ({ operation }) => ({ transfer: `t-${operation}`, bytes: BYTES, sha256: "abc", head: "a1", wip: "w1", base: "9f" }),
    work_read_part: () => ({ data: PAYLOAD, eof: true }),
  };
  const vm = fakeLink({
    list_workspaces: () => ({ workspaces: [{ id: WORKSPACE, name: "W" }], active: WORKSPACE }),
    work_write_part: () => ({ received: 1 }),
    work_import: ({ probe }) => (probe ? { head: "", base: "", branch: null, files: [], snapshot: false } : { head: "a1", base: "w1", branch: null, files: [], snapshot: true }),
  });
  const fleet = new Fleet({ self: "cmp_home", connect: () => vm, deadlines: { read: 200, action: 400, intent: 800 } });
  const router = createRouter({
    self: "cmp_home",
    fleet,
    native: async (command, args = {}, options) => {
      native.push({ command, args, workspace: new Headers((options as { headers?: HeadersInit } | undefined)?.headers).get("x-terminus-workspace") });
      const answer = answers[command];
      if (!answer) throw { what: { clave: "shell.service.command" }, detail: "command" };
      return answer(args);
    },
    onSlices: () => {},
    pickedFor: () => null,
  });
  fleet.setMachines([vmInfo]);
  const engine: CarryEngine = Object.fromEntries(
    ([["status", "work_status"], ["exportWork", "work_export"], ["readPart", "work_read_part"], ["writePart", "work_write_part"], ["importWork", "work_import"], ["cancel", "work_cancel"], ["key", "work_key"]] as const).map(([method, command]) => [
      method,
      (machine: string, args: Args = {}) => router.handle(command, args, { headers: { "x-terminus-machine": machine, "x-terminus-workspace": WORKSPACE } }),
    ]),
  ) as unknown as CarryEngine;
  return { router, engine, native, vm };
}

for (const [label, vm] of [
  ["a personal VM that links the workspace", { id: "cmp_vm", name: "Danil VM", wakes: false, linked: new Set([WORKSPACE]) }],
  ["the organization machine that serves it", { id: "cmp_vm", name: "Servidor", wakes: false, kind: "organization", organizationId: "org_A", organization: { id: "org_A", workspaces: [{ id: WORKSPACE, name: "W" }] } }],
] as const) {
  test(`carry takes a project from here to ${label}, both with the same workspace id`, async () => {
    const { router, engine, native, vm: link } = setup(vm as MachineInfo);
    await router.handle("list_workspaces", {});
    const job = { source: "cmp_home", target: "cmp_vm", project: "p1", task: null, selection: { includeWork: true, files: [], exclude: [], full: false }, partSize: 1024 };
    const result = await carryWork(engine, job, newState("op1"));

    assert.deepEqual(native.filter((c) => c.command.startsWith("work_")).map((c) => c.command), ["work_export", "work_read_part"], "export and parts are read here");
    assert.deepEqual(link.calls.map((c) => `${c.command}${c.args.probe ? ":probe" : ""}`), ["work_import:probe", "work_write_part", "work_import"], "the destination gets every write, though the workspace is also here");
    assert.ok(link.calls.every((c) => c.workspace === WORKSPACE), "with the same workspace id on the other engine");
    const imported = link.calls.at(-1)?.args;
    assert.equal(imported?.project, "p1", "the project id travels as is: projects share their id across machines");
    assert.equal(imported?.transfer, "t-op1", "the destination imports the same transfer it received");
    assert.equal(link.calls.find((c) => c.command === "work_write_part")?.args.transfer, "t-op1");
    assert.deepEqual([result.baseRef, result.unwrapSnapshot], ["w1", true]);
  });
}

}
