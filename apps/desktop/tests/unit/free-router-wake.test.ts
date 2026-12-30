/**
 * El pase del Router IA gratis con la VM apagada, con piezas reales: el cliente del pase, el router de máquinas y la
 * flota. Solo son de mentira el borde y el motor de la VM, que contesta como el de verdad (llave y dueña nuevas en cada
 * encendido, y el turno rechazado sin pase).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Fleet, type FleetError, type Link } from "@danil/fleet";
type MachineState = ReturnType<Link["state"]>;
import { callEngine, setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { sendWithFreeRouterRetry } from "../../../../packages/features/chat/src/queries/free-router-send.ts";
import { createRouter } from "../../../../packages/features/machines/src/queries/router.ts";
import { freeRouterEngine } from "../../../../packages/features/settings/src/queries/free-router-adapters.ts";
import { activatePlatform, type FreeRouterHost, hydratePlatformFreeRouter, setFreeRouterHost, signOutPlatform } from "../../../../packages/features/settings/src/queries/free-router-session.ts";
import { createPlatformFreeRouterHydration } from "../../../../packages/shell/src/app/free-router-hydration.ts";
import { createSessionContexts } from "../../../../packages/shell/src/shell/session-contexts.ts";
import { createProviderOnWake } from "../../../../packages/shell/src/app/provider-on-wake.ts";
import { loadFreeModelPolicy } from "../../../../packages/session/src/free-model-policy-load.ts";
import { freeModelScope } from "../../../../packages/session/src/free-model-policy.ts";
import { freeRouterCode } from "../../../../packages/session/src/free-router-code.ts";
import { type AskPass, createPassLedger, type PassStatus } from "../../../../packages/session/src/free-router-wait.ts";
import { setDisplayWorkspaceContext } from "../../../../packages/session/src/workspace-context.ts";

type Args = Record<string, unknown>;
type Options = { headers?: HeadersInit } | undefined;

const PROVIDERS = ["kilo", "vercel", "reflection"];
const MODEL = "danil-free/reflection/beam-free";
const PASS = /^(set_free_router_union|free_router_binding|prove_free_router_binding|set_free_router_grant)$/;
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

/** El motor de la VM: la llave, la dueña y el pase viven en su memoria, así que cada encendido empieza sin ellos. */
function vmEngine(now: () => number) {
  let boot = 0;
  let owner: string | null = null;
  let deadline = 0;
  let nonces = 0;
  // Lo que pinta: el sí que supo la última lectura de la política, que se refresca por detrás.
  let known = false;
  const calls: { command: string; workspace: string | null }[] = [];
  const turns: string[] = [];
  const reject = (detail: string) => { throw { code: "command_failed", detail }; };
  return {
    calls,
    turns,
    boots: () => boot,
    owner: () => owner,
    start() { boot++; owner = null; deadline = 0; known = false; },
    usable: () => deadline > now(),
    async answer(command: string, workspace: string | null, args: Args): Promise<unknown> {
      calls.push({ command, workspace });
      if (command === "workspaces_startup" || command === "list_workspaces") {
        const policy = { workspace_id: workspace, version: 3, providers: PROVIDERS, lines: ["Texto"], acceptance_ref: "", enabled: false, terms: [], accepted: known, authority: "platform" };
        known = deadline > now();
        return { workspaces: [{ id: "w1", name: "w1" }], active: workspace, free_model_policy: workspace ? policy : null };
      }
      if (command === "set_free_router_union") { owner = (args.sub as string) ?? null; return { owner: !!owner, platform: true }; }
      if (command === "free_router_binding") return owner ? { jkt: `jkt-${boot}`, nonce: `nonce-${++nonces}` } : reject("free_router.owner_required");
      if (command === "prove_free_router_binding") return owner ? { jwk: { kty: "EC" }, sig: "sig" } : reject("free_router.owner_required");
      if (command === "set_free_router_grant") { deadline = now() + 120_000; return { sealed: true }; }
      if (command === "list_surfaces") return [{ id: "danil-free", provider: "danil-free-opencode", usable: known }];
      if (command === "release_free_router_owner") {
        const released = owner ? [{ workspace: "w1", platformAccount: "42", bindings: ["frb_1"] }] : [];
        owner = null;
        deadline = 0;
        return { released };
      }
      if (command === "send_message") {
        if (deadline <= now()) return reject("free_router.platform_required");
        turns.push(args.clientMessageId as string);
        return "session_1";
      }
      return {};
    },
  };
}

function lab({ desk = false } = {}) {
  let now = 1_000_000;
  let state: MachineState = "online";
  const listeners = new Set<(s: MachineState) => void>();
  const wakes: string[] = [];
  const native: string[] = [];
  const vm = vmEngine(() => now);
  vm.start();
  const become = (next: MachineState) => { state = next; for (const f of [...listeners]) f(next); };
  const link: Link = {
    state: () => state, start() {}, close() {}, subscribe() {}, onEvents: () => () => {},
    onState: (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
    async call(_id, command, workspace, _folder, args) {
      if (state !== "online") throw { code: "machine_off" };
      return { value: await vm.answer(command, workspace, (args ?? {}) as Args), cached: null };
    },
  };
  const fleet = new Fleet({
    self: desk ? "mac" : null,
    connect: () => link,
    wake: async (id) => { wakes.push(id); vm.start(); become("online"); return true; },
  });
  fleet.setMachines([{ id: "vm_a", name: "vm_a", wakes: true, kind: "organization", organizationId: "org_A", context: "ctx", linked: new Set(["w1"]) }]);
  const router = createRouter({
    self: desk ? "mac" : null,
    native: desk ? async (command: string) => { native.push(command); return command === "list_workspaces" ? { workspaces: [], active: null } : {}; } : null,
    fleet, contextInfo: (context: string) => (context === "ctx" ? { org: "org_A", plan: "team" } : null),
    catalogWorkspaces: () => [{ id: "w1", name: "w1", org: "org_A" }],
  });
  const grants: number[] = [];
  const preparing: boolean[] = [];
  let hold: { step: string; reached: () => void; go: Promise<void> } | null = null;
  const at = async (step: string) => { if (hold?.step === step) { const h = hold; hold = null; h.reached(); await h.go; } };
  setMachineRoute((command, args, options) => router.handle(command, args as Args, options as Options));
  setDisplayWorkspaceContext("ctx");
  const host: FreeRouterHost = {
    edge: async (method, path) => {
      await at(path.split("/").at(-1)!);
      if (method === "GET") return { status: 200, body: { offered: true, policy: { version: 3, policy_id: "p", providers: PROVIDERS }, consent: { accepted: true, revision: 1 } } };
      if (path.endsWith("/challenge")) return { status: 200, body: { nonce: "central-nonce" } };
      if (path.endsWith("/grant")) { grants.push(now); return { status: 200, body: { grant: "jws", expires_at: new Date(Date.now() + 120_000).toISOString() } }; }
      if (method === "DELETE") return { status: 204 };
      return { status: 200, body: { assignment_id: "fra_1", binding_id: "frb_1" } };
    },
    identity: async () => ({ sub: "user_A", list: { active_workspace_id: "42", items: [{ id: "42", org: "org_A", engine_workspace_id: "w1" }] } }),
    engine: (policy) => { const engine = freeRouterEngine(policy ? freeModelScope(policy) : undefined); return async (command, args) => { await at(command); return engine(command, args); }; },
    policy: (captured) => loadFreeModelPolicy(captured, true),
  };
  setFreeRouterHost(host);
  const target = { workspace_id: "w1", destination_machine: "vm_a" };
  const sent = (key = "m1") => sendWithFreeRouterRetry(MODEL, (owned) => hydratePlatformFreeRouter(target, owned),
    () => callEngine<string>("send_message", { prompt: "hola", clientMessageId: key }, freeModelScope(target)), (waiting) => { preparing.push(waiting); });
  /** La ventana abre el workspace de la organización, como al entrar. */
  const open = () => router.handle("set_active_workspace", { id: "w1" }, { headers: { "x-danil-context": "ctx" } });
  return {
    vm, wakes, native, grants, preparing, target, host, router, fleet, sent, become, open,
    power: () => fleet.power("vm_a", "ctx"),
    tick: (ms: number) => { now += ms; },
    /** Detiene la próxima petición de ese paso del pase; `release` la deja seguir. */
    holdAt(step: string) {
      let release = () => {};
      let reached = () => {};
      const arrived = new Promise<void>((r) => { reached = r; });
      hold = { step, reached, go: new Promise<void>((r) => { release = r; }) };
      return { arrived, release };
    },
    close() { setMachineRoute(null); setDisplayWorkspaceContext(null); setFreeRouterHost(null); router.close(); fleet.close(); },
  };
}

/** Adelanta el reloj de la ventana (las renovaciones) y el del motor a la vez, por tramos cortos. */
async function pass(t: { mock: { timers: { tick(ms: number): void } } }, w: ReturnType<typeof lab>, ms: number) {
  for (let left = ms; left > 0; left -= 5_000) { w.tick(5_000); t.mock.timers.tick(5_000); await settle(); }
}

/** Espera `work` dejando correr las esperas cortas del reloj simulado. */
async function soon<T>(t: Parameters<typeof pass>[0], w: ReturnType<typeof lab>, work: Promise<T>): Promise<T> {
  let done = false;
  const end = () => { done = true; };
  work.then(end, end);
  for (let i = 0; !done && i < 200; i++) { await settle(); if (!done) { w.tick(100); t.mock.timers.tick(100); } }
  return work;
}

test("a tab left open for an hour with the VM asleep never wakes it, whatever the pass does by itself", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    await pass(t, w, 5 * 60_000);
    assert.ok(w.vm.usable(), "awake, the pass is renewed");
    assert.ok(w.grants.length >= 5, "once a minute");

    w.become("offline");
    const before = w.vm.calls.length;
    await pass(t, w, 60 * 60_000);
    assert.deepEqual(w.wakes, []);
    assert.equal(w.vm.calls.length, before, "nothing reaches the sleeping VM");

    // Volver a la pestaña o recargar la política tampoco.
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "unavailable");
    const engine = freeRouterEngine(freeModelScope(w.target));
    for (const [command, args] of [
      ["set_free_router_union", { workspace: "w1", platformAccount: "42", org: "org_A", sub: "user_A" }],
      ["free_router_binding", { workspace: "w1" }],
      ["prove_free_router_binding", { workspace: "w1", nonce: "n" }],
      ["set_free_router_grant", { workspace: "w1", token: "t" }],
      ["release_free_router_owner", { sub: "user_A", workspaces: ["w1"] }],
    ] as const) await assert.rejects(engine(command, args), command);
    await signOutPlatform(async () => {});
    assert.deepEqual(w.wakes, [], "neither does signing out");
  } finally {
    w.close();
  }
});

test("the first message wakes the VM once, waits for a new pass and enters once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    w.become("offline");
    await pass(t, w, 10 * 60_000);
    assert.equal(w.vm.usable(), false);

    assert.equal(await soon(t, w, w.sent()), "vm_a~session_1");
    assert.deepEqual(w.wakes, ["vm_a"], "the message is the gesture that wakes it");
    assert.deepEqual(w.vm.turns, ["m1"]);
    await pass(t, w, 5 * 60_000);
    assert.ok(w.vm.usable(), "and the pass keeps being renewed");
    assert.deepEqual(w.wakes, ["vm_a"]);
  } finally {
    w.close();
  }
});

test("a VM woken by any other gesture gets its pass before the first message needs it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const { createRoot, createSignal } = await import("solid-js");
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  const visible = new Set<() => void>();
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: {
    visibilityState: "visible",
    addEventListener: (_: string, f: () => void) => { visible.add(f); },
    removeEventListener: (_: string, f: () => void) => { visible.delete(f); },
  } });
  const w = lab();
  const row = () => [{ id: "vm_a", active: true, on: w.power() === "on" }];
  const [machines, setMachines] = createSignal(row());
  let dispose = () => {};
  try {
    await w.open();
    createRoot((d) => { dispose = d; createPlatformFreeRouterHydration({ workspaceActivo: () => "w1", machines }); });
    await pass(t, w, 5_000);
    assert.ok(w.vm.usable());

    w.become("offline");
    setMachines(row());
    await pass(t, w, 10 * 60_000);
    for (const f of visible) f();
    await settle();
    assert.deepEqual(w.wakes, [], "coming back to the tab does not wake it");

    await w.fleet.wake("vm_a", "ctx");
    assert.equal(w.vm.usable(), false);
    setMachines(row());
    await pass(t, w, 5_000);
    assert.ok(w.vm.usable(), "ready with nobody having sent anything");
    assert.deepEqual(w.vm.turns, []);

    // Y si el primer mensaje sale a la vez que la ventana pide el pase, comparten la misma petición y entra uno solo.
    w.become("offline");
    setMachines(row());
    await pass(t, w, 10 * 60_000);
    await w.fleet.wake("vm_a", "ctx");
    setMachines(row());
    assert.equal(await soon(t, w, w.sent("m2")), "vm_a~session_1");
    assert.deepEqual(w.vm.turns, ["m2"]);
    await settle();
    const binds = w.vm.calls.filter((c) => c.command === "prove_free_router_binding").length;
    assert.equal(binds, 3, "one per boot of the engine");
    assert.deepEqual(w.wakes, ["vm_a", "vm_a"], "only the two gestures");
  } finally {
    dispose();
    w.close();
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else delete (globalThis as { document?: unknown }).document;
  }
});

test("a short cut of the connection does not lose the pass: the renewal is repeated while it is valid", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    await pass(t, w, 55_000);
    w.become("offline");
    await pass(t, w, 15_000);
    w.become("online");
    await pass(t, w, 60_000);
    assert.ok(w.vm.usable());
    assert.deepEqual(w.wakes, []);
  } finally {
    w.close();
  }
});

test("on Desk the union and the pass go to the same machine: the VM when the task lives there, this engine otherwise", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab({ desk: true });
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    assert.deepEqual(w.native.filter((c) => PASS.test(c)), [], "nothing of the VM's pass reaches this computer");
    assert.ok(w.vm.usable());

    w.native.length = 0;
    const here = w.vm.calls.length;
    const engine = freeRouterEngine(freeModelScope({ workspace_id: "w1", destination_machine: "mac" }));
    await engine("set_free_router_union", { workspace: "w1", platformAccount: "42", org: "org_A", sub: "user_A" });
    assert.deepEqual(w.native.filter((c) => PASS.test(c)), ["set_free_router_union"]);
    assert.equal(w.vm.calls.length, here);

    const unknown = freeRouterEngine(freeModelScope({ workspace_id: "w1", destination_machine: "vm_ajena" }));
    await assert.rejects(unknown("set_free_router_union", { workspace: "w1" }), (e: Partial<FleetError>) => !!e);
    assert.deepEqual(w.native.filter((c) => PASS.test(c)), ["set_free_router_union"], "a machine that is not of the account is never swapped for this one");
  } finally {
    w.close();
  }
});

test("signing out while a pass is being requested never links the person again", async () => {
  const renewal = ["free-router", "free_router_binding", "grant", "set_free_router_grant"];
  const first = ["free-router", "challenge", "prove_free_router_binding", "w1", "grant", "set_free_router_grant"];
  for (const [step, linked] of [...renewal.map((s) => [s, true] as const), ...first.map((s) => [s, false] as const)]) {
    const w = lab();
    try {
      await w.open();
      if (linked) assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
      const { arrived, release } = w.holdAt(step);
      const again = hydratePlatformFreeRouter(w.target);
      await arrived;
      await signOutPlatform(async () => {});
      release();
      assert.equal(await again, "unavailable", step);
      assert.equal(w.vm.owner(), null, step);
    } finally {
      w.close();
    }
  }
});

test("nothing links the person again from the moment they sign out until the session is closed", async () => {
  // `frb_1` es la baja del vínculo en la plataforma, lo último que se espera al salir.
  for (const when of ["free-router-host", "list_workspaces", "release_free_router_owner", "frb_1", "logout"]) {
    const w = lab();
    try {
      await w.open();
      assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
      let logout = () => {};
      const closing = new Promise<void>((resolve) => { logout = resolve; });
      const step = when === "logout" || when === "free-router-host" ? null : w.holdAt(when);
      const out = signOutPlatform(() => closing);
      if (when === "logout") await settle();
      else await step?.arrived;
      // La pestaña vuelve a verse, o la persona manda un mensaje, mientras sale.
      const again = hydratePlatformFreeRouter(w.target);
      await settle();
      step?.release();
      assert.equal(await again, "unavailable", when);
      logout();
      await out;
      assert.equal(w.vm.owner(), null, when);
    } finally {
      w.close();
    }
  }
});

test("a union on its way when the person signs out arrives before the release, never after", async () => {
  const w = lab();
  try {
    await w.open();
    const { arrived, release } = w.holdAt("set_free_router_union");
    const first = hydratePlatformFreeRouter(w.target);
    await arrived;
    const out = signOutPlatform(async () => {});
    await settle();
    release();
    assert.equal(await first, "unavailable");
    await out;
    assert.equal(w.vm.owner(), null);
  } finally {
    w.close();
  }
});

test("if closing the session fails, the person stays in and the Router comes back", async () => {
  const w = lab();
  try {
    await w.open();
    assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
    await assert.rejects(signOutPlatform(async () => { throw new Error("offline"); }), /offline/);
    assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
    assert.ok(w.vm.usable());
  } finally {
    w.close();
  }
});

test("a window whose session ended elsewhere stops renewing: its old pass never links the person again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    setFreeRouterHost(null);
    await freeRouterEngine(freeModelScope(w.target))("release_free_router_owner", { sub: "user_A", workspaces: ["w1"] });
    await pass(t, w, 5 * 60_000);
    assert.equal(w.vm.owner(), null);
  } finally {
    w.close();
  }
});

test("while one tab signs out, another tab of the same session does not link the person again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  const other = new BroadcastChannel("danil.web.free-router");
  const heard = async () => { for (let i = 0; i < 5; i++) await settle(); };
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    other.postMessage({ kind: "leaving" });
    await heard();
    await freeRouterEngine(freeModelScope(w.target))("release_free_router_owner", { sub: "user_A", workspaces: ["w1"] });
    await pass(t, w, 25_000);
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "unavailable");
    assert.equal(w.vm.owner(), null);
    // El aviso se repite mientras la salida dura: ni la renovación de cada minuto ni la persona la vuelven a enlazar.
    for (let beat = 0; beat < 5; beat++) { other.postMessage({ kind: "leaving" }); await heard(); await pass(t, w, 25_000); }
    assert.equal(w.vm.owner(), null);

    // La salida falló: la sesión sigue y el Router vuelve en las dos.
    other.postMessage({ kind: "stayed" });
    await heard();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");

    // La otra pestaña se cerró a medias, sin avisar: el Router no se queda cerrado para siempre.
    other.postMessage({ kind: "leaving" });
    await heard();
    await pass(t, w, 31_000);
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
  } finally {
    other.close();
    w.close();
  }
});

test("a slow sign-out keeps telling the other tabs, also the ones opened meanwhile, until the session is closed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  const w = lab();
  const other = new BroadcastChannel("danil.web.free-router");
  const notes: { kind: string; sub?: string }[] = [];
  other.onmessage = (event) => { notes.push((event as MessageEvent).data); };
  const heard = async () => { for (let i = 0; i < 5; i++) await settle(); };
  const count = (kind: string) => notes.filter((n) => n.kind === kind).length;
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    let logout = () => {};
    const out = signOutPlatform(() => new Promise<void>((resolve) => { logout = resolve; }));
    await heard();
    assert.equal(count("leaving"), 1);
    // Cerrar la sesión tarda más que los 30 s que las otras pestañas creen un aviso.
    await pass(t, w, 60_000);
    await heard();
    assert.ok(count("leaving") >= 12, `${count("leaving")}`);
    const before = count("leaving");
    other.postMessage({ kind: "opened" });
    await heard();
    assert.equal(count("leaving"), before + 1, "a tab just opened is answered at once");
    logout();
    await out;
    await heard();
    const last = count("leaving");
    await pass(t, w, 20_000);
    await heard();
    assert.equal(count("leaving"), last);
    assert.equal(count("stayed"), 0);

    await assert.rejects(signOutPlatform(async () => { throw new Error("offline"); }), /offline/);
    await heard();
    assert.equal(count("stayed"), 1);
  } finally {
    other.close();
    w.close();
  }
});

test("a union the engine answers after the person left is undone", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  for (const where of ["here", "another tab"]) {
    const w = lab();
    const other = new BroadcastChannel("danil.web.free-router");
    try {
      await w.open();
      const { arrived, release } = w.holdAt("set_free_router_union");
      const first = hydratePlatformFreeRouter(w.target);
      await arrived;
      if (where === "here") await soon(t, w, signOutPlatform(async () => {}));
      else { other.postMessage({ kind: "leaving" }); for (let i = 0; i < 5; i++) await settle(); }
      release();
      assert.equal(await first, "unavailable");
      await settle();
      assert.ok(w.vm.calls.some((c) => c.command === "set_free_router_union"), where);
      assert.equal(w.vm.owner(), null, where);
    } finally {
      other.close();
      w.close();
    }
  }
});

test("signing out one of several accounts releases that person only", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    // Otra cuenta sale: la que enlazó el Router conserva dueña, pase y renovación.
    await signOutPlatform(async () => {
      assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
    }, { sub: "user_B" });
    assert.equal(w.vm.owner(), "user_A");
    const before = w.grants.length;
    await pass(t, w, 3 * 60_000);
    assert.ok(w.grants.length > before && w.vm.usable());
    // Sale de otra organización: igual.
    await signOutPlatform(async () => {}, { sub: "user_A", org: "org_B" });
    assert.equal(w.vm.owner(), "user_A");
    // Y si esa salida es en otra pestaña.
    const other = new BroadcastChannel("danil.web.free-router");
    other.postMessage({ kind: "leaving", sub: "user_A", org: "org_B" });
    for (let i = 0; i < 5; i++) await settle();
    other.close();
    const kept = w.grants.length;
    await pass(t, w, 3 * 60_000);
    assert.ok(w.grants.length > kept && w.vm.usable());

    for (const who of [{ sub: "user_A", org: "org_A" }, { sub: "user_A" }]) {
      assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
      await signOutPlatform(async () => {
        assert.equal(w.vm.owner(), null);
        assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "unavailable");
        const policy = { ...w.target, version: 3, providers: PROVIDERS, lines: ["Texto"], accepted: false, enabled: false, terms: [], authority: "platform" } as unknown as Parameters<typeof activatePlatform>[0];
        await assert.rejects(activatePlatform(policy));
      }, who);
      const after = w.grants.length;
      await pass(t, w, 3 * 60_000);
      assert.equal(w.grants.length, after, "nothing renews it");
      assert.equal(w.vm.owner(), null);
    }
  } finally {
    w.close();
  }
});

test("a machine that does not answer delays the sign-out ten seconds at most, and never undoes a later sign-in", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  // En la web la página se rehace al volver a entrar; Desk sigue con el mismo anfitrión.
  for (const [who, remount] of [[{}, true], [{ sub: "user_A" }, true], [{}, false], [{ sub: "user_A" }, false]] as const) {
    const w = lab();
    try {
      await w.open();
      assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
      const grants = w.grants.length;
      const { arrived, release } = w.holdAt("list_workspaces");
      let closed = false;
      const out = signOutPlatform(async () => { closed = true; }, who);
      await arrived;
      await pass(t, w, 5_000);
      assert.equal(closed, false);
      await pass(t, w, 5_000);
      assert.equal(closed, true);
      await out;
      await pass(t, w, 3 * 60_000);
      assert.equal(w.grants.length, grants, "nobody renews who left");
      // Vuelve a entrar, y después la máquina contesta la lectura de antes.
      if (remount) setFreeRouterHost(w.host);
      assert.equal(await soon(t, w, hydratePlatformFreeRouter(w.target)), "accepted");
      release();
      await settle();
      assert.equal(w.vm.owner(), "user_A");
    } finally {
      w.close();
    }
  }
});

test("who signs in next does not get the answer of a request the previous person left half way", async () => {
  const w = lab();
  try {
    await w.open();
    for (const who of [{}, { sub: "user_A" }]) {
      const { arrived, release } = w.holdAt("grant");
      const old = hydratePlatformFreeRouter(w.target);
      await arrived;
      await signOutPlatform(async () => {}, who);
      assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
      release();
      assert.equal(await old, "unavailable");
      assert.equal(w.vm.owner(), "user_A");
    }
  } finally {
    w.close();
  }
});

test("a request of an account that stays is not lost while another one signs out, here or in another tab", async () => {
  const w = lab();
  const other = new BroadcastChannel("danil.web.free-router");
  try {
    await w.open();
    for (const where of ["here", "another tab"]) {
      const { arrived, release } = w.holdAt("grant");
      const asked = hydratePlatformFreeRouter(w.target);
      await arrived;
      if (where === "here") await signOutPlatform(async () => {}, { sub: "user_B" });
      else { other.postMessage({ kind: "leaving", sub: "user_B" }); for (let i = 0; i < 5; i++) await settle(); }
      release();
      assert.equal(await asked, "accepted", where);
    }
  } finally {
    other.close();
    w.close();
  }
});

test("the account buttons sign out through the Router release, with the person and the organization that leave", async () => {
  const w = lab();
  try {
    await w.open();
    let sessions = [
      { family: "fam_A", sub: "user_A", email: "a@example.com", contexts: [{ context_id: "ctx", org: "org_A", org_name: "A", plan: "team" }] },
      { family: "fam_B", sub: "user_B", email: "b@example.com", contexts: [{ context_id: "ctx_b", org: "org_B", org_name: "B", plan: "team" }] },
    ];
    const owners: (string | null)[] = [];
    const contexts = createSessionContexts(async <T,>(command: string, args?: Args) => {
      if (command === "danil_sign_out") {
        owners.push(w.vm.owner());
        sessions = sessions.filter((s) => s.family !== args?.family && s.contexts[0].context_id !== args?.context);
      }
      return { state: "connected", sessions } as T;
    }, () => {});
    await contexts.refresh();
    assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
    await contexts.close({ context: "ctx_b" });
    await contexts.closeEmail("a@example.com", "fam_A");
    assert.deepEqual(owners, ["user_A", null], "released before the session closes, and only for who leaves");
  } finally {
    w.close();
  }
});

test("coming back to a linked window asks for another pass on the same link", async () => {
  const w = lab();
  try {
    await w.open();
    for (let i = 0; i < 3; i++) assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
    assert.equal(w.grants.length, 3);
    assert.equal(w.vm.calls.filter((c) => c.command === "prove_free_router_binding").length, 1);
  } finally {
    w.close();
  }
});

test("with the Router as the only provider, a VM that just woke waits for the pass instead of asking for an account", async () => {
  const w = lab();
  try {
    await w.open();
    const resolve = async () => {
      const rows = (await w.router.handle("list_surfaces", {}, freeModelScope(w.target))) as { provider: string; usable: boolean }[];
      const usable = rows.find((r) => r.usable);
      return usable ? { provider: usable.provider, model: MODEL, effort: null } : { noAccount: true as const };
    };
    for (const confirmed of [false, true]) {
      w.become("offline");
      if (confirmed) await w.fleet.wake("vm_a", "ctx");
      const before = w.wakes.length;
      const provider = createProviderOnWake({
        usable: () => false, confirmed: () => confirmed, wake: () => w.fleet.wake("vm_a", "ctx"), resolve,
        requestFreeRouterPass: (machine, owned) => hydratePlatformFreeRouter({ workspace_id: "w1", destination_machine: machine }, owned),
      });
      const found = await provider("vm_a");
      assert.ok(found && "provider" in found, "the engine offers the Router once it has the pass");
      assert.equal(w.wakes.length - before, confirmed ? 0 : 1);
    }

    const without = createProviderOnWake({ usable: () => false, confirmed: () => true, wake: async () => {}, resolve, requestFreeRouterPass: async () => "unconsented" });
    assert.deepEqual(await without(), { noAccount: true }, "without the Router it still asks for an account");
  } finally {
    w.close();
  }
});

/** Lo que ve quien manda el primer mensaje a una VM recién encendida, con el reloj simulado. */
function firstMessage(t: { mock: { timers: { tick(ms: number): void } } }, ask: AskPass) {
  const asked: (string | undefined)[] = [];
  let offered = false;
  const provider = createProviderOnWake({
    usable: () => false, confirmed: () => true, wake: async () => {}, resolve: async () => (offered ? { provider: "danil-free-opencode", model: MODEL, effort: null } : { noAccount: true as const }),
    requestFreeRouterPass: async (machine, owned) => { asked.push(machine); const answer = await ask(owned); offered = answer === "accepted"; return answer; },
  });
  const seen = { asked, preparing: 0, found: undefined as unknown };
  void provider("vm_b", () => { seen.preparing++; }).then((answer) => { seen.found = answer; });
  return { seen, pass: async (ms: number) => { for (let left = ms; left > 0; left -= 1_000) { t.mock.timers.tick(1_000); await settle(); } } };
}
const never = () => new Promise<PassStatus>(() => {});

test("a pass that takes more than five seconds is shown as being prepared, and the message leaves when it arrives", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let arrived = false;
  const { seen, pass } = firstMessage(t, async () => (arrived ? "accepted" : "pending"));
  await settle();
  assert.equal(seen.preparing, 1);
  await pass(30_000);
  assert.equal(seen.found, undefined, "nobody is told to connect an account");
  arrived = true;
  await pass(3_000);
  assert.deepEqual(seen.found, { provider: "danil-free-opencode", model: MODEL, effort: null });
  assert.equal(seen.preparing, 1);
  assert.ok(seen.asked.every((machine) => machine === "vm_b"), "the machine the task was going to run on");
});

test("a pass that never arrives ends in a minute saying so, never asking for an account", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // La segunda: se sabe que tiene el Router, y el pase nunca contesta.
  for (const ask of [async () => "pending", (owned) => { owned(); return never(); }] as AskPass[]) {
    const { seen, pass } = firstMessage(t, ask);
    await settle();
    await pass(59_000);
    assert.equal(seen.found, undefined);
    await pass(1_000);
    assert.deepEqual(seen.found, { passLate: true });
  }
});

test("without the Router, or without knowing about it, nobody reads about it nor waits more than ten seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = () => new Promise<PassStatus>((resolve) => { setTimeout(() => resolve("unavailable"), 5_000); });
  for (const [ask, wait] of [[async () => "unconsented", 0], [async () => "not_offered", 0], [async () => "unavailable", 10_000], [slow, 10_000], [never, 10_000]] as [AskPass, number][]) {
    const { seen, pass } = firstMessage(t, ask);
    await settle();
    if (wait) { await pass(wait - 1_000); assert.equal(seen.found, undefined); await pass(1_000); }
    assert.deepEqual(seen.found, { noAccount: true });
    assert.equal(seen.preparing, 0);
  }
});

test("a refusal that repeating does not change is not waited for", async () => {
  const w = lab();
  try {
    await w.open();
    for (const [status, body, expected] of [[403, { code: "no_access" }, "refused"], [409, { code: "assignment_conflict" }, "refused"]] as const) {
      const calls: string[] = [];
      setFreeRouterHost({ ...w.host, edge: async (method, path, ...rest) => { calls.push(path); return path.endsWith("/challenge") ? { status, body } : w.host.edge(method, path, ...rest); } });
      assert.equal(await hydratePlatformFreeRouter(w.target), expected);
      const asked = calls.length;
      await assert.rejects(w.sent(), (e: unknown) => freeRouterCode(e) === "free_router.platform_required");
      assert.equal(calls.length, asked * 2, "asked once more, for the message");
      assert.deepEqual(w.vm.turns, []);
    }
  } finally {
    w.close();
  }
});

test("a chosen Router model whose policy nobody can read fails with its own reason in ten seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const preparing: boolean[] = [];
  let error: unknown;
  void sendWithFreeRouterRetry(MODEL, async () => "unavailable", async () => { throw { detail: "free_router.consent_required" }; }, (waiting) => { preparing.push(waiting); }).catch((e) => { error = e; });
  await settle();
  for (let i = 0; i < 10; i++) { assert.equal(error, undefined); t.mock.timers.tick(1_000); await settle(); }
  assert.deepEqual(error, { detail: "free_router.consent_required" });
  assert.deepEqual(preparing, [true, false]);
});

test("a window that already had the pass knows the person has the Router, however slow the next reading is", async () => {
  const w = lab();
  try {
    await w.open();
    let owned = 0;
    assert.equal(await hydratePlatformFreeRouter(w.target, () => { owned++; }), "accepted");
    assert.ok(owned > 0);
    owned = 0;
    const { arrived, release } = w.holdAt("free-router");
    const again = hydratePlatformFreeRouter(w.target, () => { owned++; });
    await arrived;
    assert.equal(owned, 1);
    release();
    await again;
  } finally {
    w.close();
  }
});

test("two windows asking the same engine at once is not a refusal: the pass is asked for again", async () => {
  const w = lab();
  try {
    await w.open();
    let clashes = 2;
    setFreeRouterHost({ ...w.host, engine: (policy) => { const engine = w.host.engine(policy); return async (command, args) => {
      if (command === "set_free_router_grant" && clashes-- > 0) throw "free_router.grant.stale_nonce";
      return engine(command, args);
    }; } });
    assert.equal(await hydratePlatformFreeRouter(w.target), "pending");
    assert.equal(await hydratePlatformFreeRouter(w.target), "accepted");
  } finally {
    w.close();
  }
});

test("a turn refused for lack of a pass waits for it more than five seconds and enters once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const w = lab();
  try {
    await w.open();
    const { arrived, release } = w.holdAt("grant");
    const sending = w.sent();
    await arrived;
    await pass(t, w, 20_000);
    assert.deepEqual(w.preparing, [true]);
    assert.deepEqual(w.vm.turns, []);
    release();
    assert.match(await soon(t, w, sending), /session_1$/);
    assert.deepEqual(w.vm.turns, ["m1"]);
    assert.deepEqual(w.preparing, [true, false]);
  } finally {
    w.close();
  }
});

test("only a missing pass lets a message go without an account: once granted, or without the Router, an account is what is missing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ledger = createPassLedger(() => {});
  assert.equal(ledger.awaits("vm"), false);
  ledger.owned("vm");
  assert.equal(ledger.awaits("vm"), true);
  ledger.settle("vm", "unavailable");
  assert.equal(ledger.awaits("vm"), true, "no answer keeps what was known");
  ledger.settle("vm", "accepted");
  t.mock.timers.tick(9_000);
  ledger.settle("vm", "accepted");
  assert.equal(ledger.awaits("vm"), true, "the engine still has to offer it");
  t.mock.timers.tick(1_000);
  assert.deepEqual([ledger.has("vm"), ledger.awaits("vm")], [true, false]);
  ledger.owned("vm");
  ledger.settle("vm", "accepted");
  assert.equal(ledger.awaits("vm"), false, "a renewal does not start the wait again");
  ledger.off("vm");
  assert.equal(ledger.awaits("vm"), true, "a new engine starts without it");
  ledger.settle("vm", "unconsented");
  assert.deepEqual([ledger.has("vm"), ledger.awaits("vm")], [false, false]);
  ledger.off("vm");
  assert.equal(ledger.has("vm"), false);
});
