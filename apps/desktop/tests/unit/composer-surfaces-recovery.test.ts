import assert from "node:assert/strict";
import test from "node:test";
import { batch, createRoot, createSignal } from "solid-js";
import { modoInicial } from "../../../../packages/features/chat/src/model/modes.ts";
import { createComposerStore } from "../../../../packages/features/composer/src/index.ts";
import { DESKTOP_AVAILABILITY, type MachineAvailability } from "../../../../packages/features/machines/src/model/availability.ts";
import { setCapabilities, type Capabilities } from "../../../../packages/host/src/platform.ts";
import type { Agent, AgentModels, ModelOption, ModoDePermiso } from "../../src/lib/model.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

globalThis.window = new EventTarget() as unknown as Window & typeof globalThis;

const model = (id: string): ModelOption => ({ id, label: id, efforts: ["low", "high"], default_effort: "low", gratis: false, note: null });
const catalog = (provider: string, id: string): AgentModels => ({ provider, models: [model(id)], fallback: false });
const makeSurface = (id: string, provider = id): Superficie => ({
  id, provider, label: id, catalogo: "todo", usable: true, marca: null, porque: null,
});
const makeProvider = (id: string): Agent => ({ id, label: id, available: true, path: null, version: null, driver: true, limits: true });
const permissionModes: ModoDePermiso[] = [
  { id: "auto", label: { clave: "agents.mode.auto" }, falta: null, por_omision: true },
];
const BASE_CAPS: Capabilities = { nativeWindow: true, updater: true, localSetup: true, computerStatus: false, danilAccount: true, radiant: true };

function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(options: {
  invoke?: Parameters<typeof createComposerStore>[0]["invoke"];
  connected?: boolean;
  machine?: string | null;
  workspace?: string | null;
  machineOn?: boolean;
} = {}) {
  return createRoot((dispose) => {
    const [workspace, setWorkspace] = createSignal<string | null>(options.workspace === undefined ? "A" : options.workspace);
    const [machine, setMachine] = createSignal<string | null>(options.machine === undefined ? "m1" : options.machine);
    const [machineOn, setMachineOn] = createSignal<boolean | undefined>(options.machineOn ?? true);
    const [connected, setConnected] = createSignal(options.connected ?? false);
    const [session, setSession] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);
    const calls: { command: string; headers?: Record<string, string> }[] = [];
    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
        calls.push({ command, headers: routed?.headers });
        if (options.invoke) return options.invoke<T>(command, args, routed);
        const value =
          command === "list_models" ? catalog(String(args?.provider), "first")
            : command === "list_surfaces" ? [makeSurface("claude")]
              : command === "list_providers" ? [makeProvider("claude")]
                : command === "list_permission_modes" ? permissionModes
                  : command === "list_slash_menu" ? { commands: [], skills: [] }
                    : [];
        return value as T;
      },
      withLastAnswer: async (_machine, _key, read) => read(),
      scope: { workspace, machine, machineOn, connected, session },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    const surfaceCalls = () => calls.filter((c) => c.command === "list_surfaces");
    return {
      store, calls, surfaceCalls, setWorkspace, setMachine, setMachineOn, setConnected, setSession,
      dispose: () => { store.dispose(); dispose(); },
    };
  });
}

test("workspace or machine change while disconnected recovers automatically once connected() flips true", async () => {
  const f = fixture({
    connected: false,
    machine: "m1",
    workspace: "A",
    invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
      if (command === "list_surfaces") {
        const id = routed?.headers?.["x-terminus-machine"] === "m2" ? "codex" : "claude";
        return [makeSurface(id)] as T;
      }
      if (command === "list_models") return catalog(String(args?.provider), "first") as T;
      if (command === "list_providers") return [makeProvider("codex")] as T;
      if (command === "list_permission_modes") return permissionModes as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });

  // Scope changes while disconnected bump revision and skip RPCs, leaving surfaces null.
  f.setWorkspace("B");
  f.setMachine("m2");
  await tick();
  assert.equal(f.surfaceCalls().length, 0, "no list_surfaces RPC while disconnected");
  assert.equal(f.store.superficies(), null);

  // Flipping connected to true must recover with exactly one list_surfaces RPC and populate surfaces.
  f.setConnected(true);
  await tick();
  assert.equal(f.surfaceCalls().length, 1, "exactly one list_surfaces RPC on reconnect");
  assert.equal(f.surfaceCalls()[0].headers?.["x-terminus-machine"], "m2");
  assert.equal(f.surfaceCalls()[0].headers?.["x-terminus-workspace"], "B");
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["codex"]);
  assert.equal(f.store.superficie(), "codex");

  f.dispose();
});

test("same-machine workspace switch retains existing surfaces while revalidating, while switching machines clears stale surfaces", async () => {
  const wsB = pending<Superficie[]>();
  const m2 = pending<Superficie[]>();
  const f = fixture({
    connected: true,
    machine: "m1",
    workspace: "A",
    invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
      if (command === "list_surfaces") {
        const mach = routed?.headers?.["x-terminus-machine"];
        const ws = routed?.headers?.["x-terminus-workspace"];
        if (mach === "m2") return m2.promise as Promise<T>;
        if (ws === "B") return wsB.promise as Promise<T>;
        return [makeSurface("claude")] as T;
      }
      if (command === "list_models") return catalog(String(args?.provider), routed?.headers?.["x-terminus-workspace"] === "B" ? "b-model" : "a-model") as T;
      if (command === "list_providers") return [makeProvider("claude")] as T;
      if (command === "list_permission_modes") return permissionModes as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });

  await f.store.refreshSurfaces(true);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude"]);
  assert.equal(f.store.catalogos().claude?.models[0].id, "a-model");

  // Switch workspace on the same machine: existing surfaces & models stay visible during revalidation.
  f.setWorkspace("B");
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude"], "surfaces must not blank to null on same-machine workspace switch");
  assert.equal(f.store.catalogos().claude?.models[0].id, "a-model", "catalogs stay populated until workspace B responds");

  wsB.resolve([makeSurface("claude"), makeSurface("codex")]);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude", "codex"]);
  assert.equal(f.store.catalogos().claude?.models[0].id, "b-model", "same-machine workspace switch refreshes model catalog");

  // Switch to a different machine: old machine surfaces must NOT leak while m2 is loading.
  f.setMachine("m2");
  assert.equal(f.store.superficies(), null, "different machine clears stale surfaces from m1");
  assert.deepEqual(f.store.catalogos(), {}, "different machine clears stale model catalogs from m1");

  m2.resolve([makeSurface("opencode")]);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["opencode"]);

  f.dispose();
});

test("concurrent triggers for the same revision deduplicate list_surfaces to a single RPC", async () => {
  const inFlight = pending<Superficie[]>();
  const f = fixture({
    connected: false,
    machine: "m1",
    machineOn: false,
    workspace: "A",
    invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "list_surfaces") return inFlight.promise as Promise<T>;
      if (command === "list_models") return catalog(String(args?.provider), "first") as T;
      if (command === "list_providers") return [makeProvider("claude")] as T;
      if (command === "list_permission_modes") return permissionModes as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });

  // Trigger multiple recovery paths simultaneously for the same revision.
  const first = f.store.refreshSurfaces(false);
  batch(() => {
    f.setConnected(true);
    f.setMachineOn(true);
  });
  const second = f.store.refreshSurfaces(false);

  assert.equal(f.surfaceCalls().length, 1, "concurrent triggers for one revision must send only 1 list_surfaces RPC");

  inFlight.resolve([makeSurface("claude")]);
  await Promise.all([first, second]);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude"]);
  assert.equal(f.surfaceCalls().length, 1);

  f.dispose();
});

test("batched workspace switch + refreshSurfaces(true) issues one list_surfaces RPC and keeps initial selection", async () => {
  const wsB = pending<Superficie[]>();
  const f = fixture({
    connected: true,
    machine: "m1",
    workspace: "A",
    invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
      if (command === "list_surfaces") {
        if (routed?.headers?.["x-terminus-workspace"] === "B") return wsB.promise as Promise<T>;
        return [makeSurface("claude")] as T;
      }
      if (command === "list_models") return catalog(String(args?.provider), "first") as T;
      if (command === "list_providers") return [makeProvider("codex")] as T;
      if (command === "list_permission_modes") return permissionModes as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });

  await f.store.refreshSurfaces(true);
  await tick();
  const before = f.surfaceCalls().length;

  // Mirrors aplicar() in attachments.ts: workspace activation and refreshSurfaces(true) in one batch.
  batch(() => {
    f.setWorkspace("B");
    void f.store.refreshSurfaces(true);
  });
  assert.equal(f.surfaceCalls().length - before, 1, "batched workspace switch + refreshSurfaces must not send duplicate RPCs");

  wsB.resolve([makeSurface("codex")]);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["codex"]);
  assert.equal(f.store.superficie(), "codex");
  assert.equal(f.store.agent(), "codex");
  assert.equal(f.surfaceCalls().length - before, 1);

  f.dispose();
});

test("no_machines -> ready while disconnected recovers automatically once connected() flips true", async () => {
  const [availability, setAvailability] = createSignal<MachineAvailability>({ kind: "no_machines", scope: "context" });
  setCapabilities({ ...BASE_CAPS, nativeWindow: false, machineAvailability: availability });
  try {
    const f = fixture({ connected: false, machine: null, workspace: "ws_1" });
    await f.store.refreshSurfaces(true);
    assert.deepEqual(f.store.superficies(), []);
    assert.equal(f.surfaceCalls().length, 0);

    setAvailability(DESKTOP_AVAILABILITY);
    await tick();
    assert.equal(f.surfaceCalls().length, 0, "still disconnected, waits for connected()");

    f.setConnected(true);
    await tick();
    assert.equal(f.surfaceCalls().length, 1);
    assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude"]);
    f.dispose();
  } finally {
    setCapabilities(BASE_CAPS);
  }
});

test("an account refresh after list_surfaces resolves is not blocked by a slow list_models call", async () => {
  const slowModels = pending<AgentModels>();
  let surfacesResponse = [makeSurface("claude")];
  const f = fixture({
    connected: true,
    machine: "m1",
    workspace: "A",
    invoke: async <T>(command: string) => {
      if (command === "list_surfaces") return surfacesResponse as T;
      if (command === "list_models") return slowModels.promise as Promise<T>;
      if (command === "list_providers") return [makeProvider("claude")] as T;
      if (command === "list_permission_modes") return permissionModes as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });

  const first = f.store.refreshSurfaces(true);
  await tick();
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude"]);

  // list_models is still pending, yet a fresh account/consent refresh must re-read list_surfaces.
  surfacesResponse = [makeSurface("claude"), makeSurface("codex")];
  const second = f.store.refreshSurfaces(false);
  await tick();
  assert.equal(f.surfaceCalls().length, 2);
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["claude", "codex"]);

  slowModels.resolve(catalog("claude", "first"));
  await Promise.all([first, second]);
  f.dispose();
});

test("installEffects defers reading composerMachine until effects flush (App.tsx TDZ)", async () => {
  const f = createRoot((dispose) => {
    const [workspace] = createSignal<string | null>("A");
    const [machine, setMachine] = createSignal<string | null>("m1");
    const [machineOn] = createSignal<boolean | undefined>(true);
    const [connected] = createSignal(true);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);
    let initialized = false;
    const calls: { command: string; headers?: Record<string, string> }[] = [];
    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
        calls.push({ command, headers: routed?.headers });
        if (command === "list_surfaces") {
          const id = routed?.headers?.["x-terminus-machine"] === "m2" ? "codex" : "claude";
          return [makeSurface(id)] as T;
        }
        if (command === "list_models") return catalog(String(args?.provider), "first") as T;
        if (command === "list_providers") return [makeProvider("codex")] as T;
        if (command === "list_permission_modes") return permissionModes as T;
        return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
      },
      withLastAnswer: async (_machine, _key, read) => read(),
      scope: {
        workspace,
        machine: () => {
          if (!initialized) {
            throw new ReferenceError("can't access lexical declaration 'composerMachine' before initialization");
          }
          return machine();
        },
        machineOn,
        connected,
        session,
      },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    initialized = true;
    return {
      store,
      calls,
      setMachine,
      dispose: () => {
        store.dispose();
        dispose();
      },
    };
  });

  await tick();
  const surfaceCallsBefore = f.calls.filter((c) => c.command === "list_surfaces").length;
  assert.equal(surfaceCallsBefore, 0, "deferred scope seeding must not eagerly trigger a scope switch RPC");

  f.setMachine("m2");
  await tick();
  const m2SurfaceCalls = f.calls.filter(
    (c) => c.command === "list_surfaces" && c.headers?.["x-terminus-machine"] === "m2",
  );
  assert.equal(m2SurfaceCalls.length, 1);
  assert.deepEqual(f.store.superficies()?.map((s) => s.id), ["codex"]);

  f.dispose();
});
