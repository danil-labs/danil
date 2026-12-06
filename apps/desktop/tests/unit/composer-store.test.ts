import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { modoInicial } from "../../../../packages/features/chat/src/model/modes.ts";
import { createComposerStore } from "../../../../packages/features/composer/src/index.ts";
import type { Agent, AgentModels, ModelOption, ModoDePermiso } from "../../src/lib/model.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

globalThis.window = new EventTarget() as unknown as Window & typeof globalThis;
const model = (id: string): ModelOption => ({ id, label: id, efforts: ["low", "high"], default_effort: "low", gratis: false, note: null });
const catalog = (provider: string, id: string): AgentModels => ({ provider, models: [model(id)], fallback: false });
const surface: Superficie = { id: "claude", provider: "claude", label: "Claude", catalogo: "todo", usable: true, marca: null, porque: null };
const provider = (id: string): Agent => ({ id, label: id, available: true, path: null, version: null, driver: true, limits: true });
const permissionModes: ModoDePermiso[] = [
  { id: "manual", label: { clave: "agents.mode.manual" }, falta: null, por_omision: false },
  { id: "ediciones", label: { clave: "agents.mode.edits" }, falta: null, por_omision: false },
  { id: "auto", label: { clave: "agents.mode.auto" }, falta: null, por_omision: true },
];
function pending<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
function fixture(options: { invoke?: Parameters<typeof createComposerStore>[0]["invoke"]; install?: boolean; connected?: boolean; machineOn?: boolean; last?: Parameters<typeof createComposerStore>[0]["withLastAnswer"] } = {}) {
  return createRoot(dispose => {
    const [workspace, setWorkspace] = createSignal<string | null>("A");
    const [machine, setMachine] = createSignal<string | null>("m1");
    const [machineOn, setMachineOn] = createSignal<boolean | undefined>(options.machineOn ?? true);
    const [connected, setConnected] = createSignal(options.connected ?? false);
    const [session, setSession] = createSignal<string | null>(null);
    const [workspaceMode, setWorkspaceMode] = createSignal<string | null>(null);
    const [configuration, setConfiguration] = createSignal<ReturnType<typeof createComposerStore>["snapshot"] extends () => infer C ? C | undefined : never>(undefined);
    const calls: { command: string; headers?: Record<string, string> }[] = [];
    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
        calls.push({ command, headers: routed?.headers });
        if (options.invoke) return options.invoke<T>(command, args, routed);
        const value = command === "list_models" ? catalog(String(args?.provider), "first") : command === "list_surfaces" ? [surface] : command === "list_permission_modes" ? permissionModes : command === "list_slash_menu" ? { commands: [], skills: [] } : [];
        return value as T;
      },
      withLastAnswer: options.last ?? (async (_machine, _key, read) => read()),
      scope: { workspace, machine, machineOn, connected, session },
      workspaceMode, draftConfiguration: configuration,
      modoInicial,
      recordarModo: () => {},
    });
    if (options.install) store.installEffects();
    return { store, calls, setWorkspace, setMachine, setMachineOn, setConnected, setSession, setWorkspaceMode, setConfiguration, dispose: () => { store.dispose(); dispose(); } };
  });
}
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("concurrent catalog readers share one result and another provider cannot select its model", async () => {
  const result = pending<AgentModels>(); const f = fixture({ invoke: async <T>() => result.promise as Promise<T> });
  const one = f.store.readModels("codex"), two = f.store.readModels("codex");
  assert.equal(one, two); assert.equal(f.calls.length, 1);
  result.resolve(catalog("codex", "gpt")); await one;
  assert.equal(f.store.model(), ""); assert.equal(f.store.catalogos().codex?.models[0].id, "gpt"); f.dispose();
});

test("catalog route is captured before a delayed adapter runs", async () => {
  let run!: () => Promise<AgentModels>;
  const f = fixture({ last: <T>(_machine: string | null, _key: string, read: () => Promise<T>) => { run = read as () => Promise<AgentModels>; return new Promise<T>(() => {}); } });
  void f.store.readModels("claude"); f.setWorkspace("B"); f.setMachine("m2"); await run();
  assert.deepEqual(f.calls[0].headers, { "x-terminus-machine": "m1", "x-terminus-workspace": "A" }); f.dispose();
});

test("A to B to A discards an old catalog response", async () => {
  const old = pending<AgentModels>(); let reads = 0;
  const f = fixture({ install: true, invoke: async <T>(command: string) => {
    if (command === "list_models") return (++reads === 1 ? old.promise : Promise.resolve(catalog("claude", "new"))) as Promise<T>;
    return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
  } });
  f.setWorkspace("B"); await tick(); f.setWorkspace("A"); await tick();
  await f.store.readModels("claude", true); old.resolve(catalog("claude", "old")); await tick();
  assert.equal(f.store.catalogos().claude?.models[0].id, "new"); f.dispose();
});

test("restoring a draft is atomic and manual permission mode beats workspace default", async () => {
  const f = fixture({ install: true }); await tick();
  assert.equal(f.store.modo(), "auto");
  const config = { agent: "claude", surface: "claude", model: "first", effort: "high", mode: "manual" };
  f.setConfiguration(config); f.store.restoreDraft(config); f.setWorkspaceMode("auto"); await tick();
  assert.equal(f.store.model(), "first"); assert.equal(f.store.effort(), "high"); assert.equal(f.store.modo(), "manual");
  f.setConfiguration(undefined); f.setWorkspaceMode("ediciones"); await tick(); assert.equal(f.store.modo(), "ediciones");
  f.setWorkspaceMode(null); await tick(); assert.equal(f.store.modo(), "auto"); f.dispose();
});

test("existing legacy session cannot adopt a draft provider but absent session can", () => {
  const f = fixture(); const draft = { provider: { from: "claude", to: "codex" } };
  f.store.restoreSessionDraft(draft, { provider: "" }); assert.equal(f.store.agent(), "claude");
  f.store.restoreSessionDraft(draft); assert.equal(f.store.agent(), "codex"); f.dispose();
});

test("legacy session without permission mode clears the previous mode", () => {
  const f = fixture(); f.store.chooseMode("manual");
  f.store.runtimeFact({ kind: "mode", value: "" }); assert.equal(f.store.modo(), ""); f.dispose();
});

test("an open task shows its engine mode, not the workspace default or a draft", async () => {
  const f = fixture({ install: true }); f.setWorkspaceMode("auto"); await tick();
  assert.equal(f.store.modo(), "auto");
  f.setSession("t1");
  // A draft saved for that task with another mode must not win over the engine.
  f.store.restoreSessionDraft({ configuration: { agent: "claude", surface: "claude", model: "first", effort: "high", mode: "auto" } });
  f.store.taskMode({ permission_mode: "auto", effective_permission_mode: "manual", permission_mode_limit: { source: "launcher", mode: "manual" } });
  await tick();
  assert.equal(f.store.modo(), "manual", "the selector shows what the engine applies");
  assert.deepEqual(f.store.modoLimite(), { source: "launcher", mode: "manual" });
  // A workspace default change does not move an open task.
  f.setWorkspaceMode("ediciones"); await tick();
  assert.equal(f.store.modo(), "manual");
  // An older engine only sends permission_mode.
  f.store.taskMode({ permission_mode: "ediciones" }); assert.equal(f.store.modo(), "ediciones"); assert.equal(f.store.modoLimite(), null);
  f.dispose();
});

test("an open task keeps an engine mode the CLI list does not offer", async () => {
  const f = fixture({ install: true }); f.setSession("t1"); await tick();
  f.store.taskMode({ permission_mode: "auto", effective_permission_mode: "lectura", permission_mode_limit: { source: "handler_read_only", mode: "lectura" } });
  await tick();
  assert.equal(f.store.modo(), "lectura");
  f.dispose();
});

test("model selection uses surface and retains valid effort; profiles update only supplied preferences", () => {
  const f = fixture(); f.store.chooseEffort("high");
  f.store.selectModel({ key: "claude:chosen", superficie: "claude", agent: "claude", usable: true, proveedor: { id: "claude", label: "Claude", logo: "claude" }, model: model("chosen") });
  assert.deepEqual(f.store.snapshot(), { agent: "claude", surface: "claude", model: "chosen", effort: "high" });
  f.store.useProfile({ provider: "codex" }); assert.equal(f.store.model(), "chosen"); assert.equal(f.store.agent(), "codex"); f.dispose();
});

test("dispose blocks pending answers, new reads and scope-triggered reads", async () => {
  const result = pending<AgentModels>(); const f = fixture({ install: true, invoke: async <T>(command: string) => command === "list_models" ? result.promise as Promise<T> : (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T });
  await tick(); f.store.dispose(); const count = f.calls.length;
  f.setWorkspace("B"); f.store.refreshCommands("claude"); void f.store.refreshSurfaces(false); void f.store.refreshProviders();
  await f.store.readModels("codex"); result.resolve(catalog("claude", "late")); await tick();
  assert.equal(f.calls.length, count); assert.deepEqual(f.store.catalogos(), {}); f.dispose();
});

test("providers recover when switching workspace, waking a machine, or falling back from an offline machine", async () => {
  let failMachine = true;
  const f = fixture({
    install: true,
    connected: true,
    machineOn: false,
    invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
      if (command === "list_providers") {
        if (routed?.headers?.["x-terminus-workspace"] === "A" && failMachine) throw new Error("machine_off");
        if (routed?.headers?.["x-terminus-machine"] === "m-off") throw new Error("machine_off");
        return [provider(routed?.headers?.["x-terminus-workspace"] === "B" ? "codex" : "claude")] as T;
      }
      if (command === "list_models") return catalog(String(args?.provider), "first") as T;
      if (command === "list_surfaces") return [surface] as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  await f.store.refreshProviders();
  assert.deepEqual(f.store.agents(), []);

  // Machine wakes up -> providers load automatically.
  failMachine = false;
  f.setMachineOn(true);
  await tick();
  assert.deepEqual(f.store.agents().map(a => a.id), ["claude"]);

  // Switching workspace with an offline remembered machine falls back to workspace routing.
  f.setMachine("m-off");
  f.setWorkspace("B");
  await tick();
  assert.deepEqual(f.store.agents().map(a => a.id), ["codex"]);
  assert.ok(f.calls.some(c => c.command === "list_providers" && c.headers?.["x-terminus-workspace"] === "B" && !c.headers?.["x-terminus-machine"]));
  f.dispose();
});

test("stale provider reads from an earlier workspace are discarded", async () => {
  const slow = pending<Agent[]>();
  let reads = 0;
  const f = fixture({
    install: true,
    connected: true,
    invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "list_providers") return (++reads === 1 ? slow.promise : Promise.resolve([provider("codex")])) as Promise<T>;
      if (command === "list_models") return catalog(String(args?.provider), "first") as T;
      if (command === "list_surfaces") return [surface] as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  const first = f.store.refreshProviders();
  f.setWorkspace("B");
  await tick();
  assert.deepEqual(f.store.agents().map(a => a.id), ["codex"]);
  slow.resolve([provider("claude")]);
  await first;
  await tick();
  assert.deepEqual(f.store.agents().map(a => a.id), ["codex"]);
  f.dispose();
});

test("forced refresh failure preserves previously loaded models and selected model", async () => {
  let failModels = false;
  const f = fixture({
    install: true,
    invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "list_models") {
        if (failModels) throw new Error("list_models timeout");
        return { provider: String(args?.provider), models: [model("sonnet"), model("opus")], fallback: false } as T;
      }
      if (command === "list_surfaces") return [surface] as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  await f.store.refreshSurfaces(true);
  await tick();
  f.store.selectModel({
    key: "claude:opus",
    superficie: "claude",
    agent: "claude",
    usable: true,
    proveedor: { id: "claude", label: "Claude", logo: "claude" },
    model: model("opus"),
  });
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet", "opus"]);
  assert.equal(f.store.model(), "opus");

  failModels = true;
  await f.store.refreshSurfaces(false);
  await tick();
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet", "opus"]);
  assert.equal(f.store.model(), "opus");

  await f.store.readModels("claude", true);
  await tick();
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet", "opus"]);
  assert.equal(f.store.model(), "opus");
  f.dispose();
});

test("initial catalog load failure sets agent catalog to null", async () => {
  const f = fixture({
    invoke: async <T>(command: string) => {
      if (command === "list_models") throw new Error("list_models timeout");
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  await f.store.readModels("claude");
  assert.equal("claude" in f.store.catalogos(), true);
  assert.equal(f.store.catalogos().claude, null);
  assert.equal(f.store.models(), null);
  f.dispose();
});

test("empty fallback refresh preserves loaded models, while authoritative empty catalog replaces them", async () => {
  let response: AgentModels = catalog("claude", "sonnet");
  const f = fixture({
    install: true,
    invoke: async <T>(command: string) => {
      if (command === "list_models") return response as T;
      if (command === "list_surfaces") return [surface] as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  await f.store.refreshSurfaces(true);
  await tick();
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet"]);
  assert.equal(f.store.model(), "sonnet");

  response = { provider: "claude", models: [], fallback: true };
  await f.store.readModels("claude", true);
  await tick();
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet"]);
  assert.equal(f.store.catalogos().claude?.fallback, false);
  assert.equal(f.store.model(), "sonnet");

  response = { provider: "claude", models: [], fallback: false };
  await f.store.readModels("claude", true);
  await tick();
  assert.deepEqual(f.store.catalogos().claude, { provider: "claude", models: [], fallback: false });
  f.dispose();
});

test("switching machine or workspace still clears previous catalogs", async () => {
  const f = fixture({
    install: true,
    connected: false,
    invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "list_models") return catalog(String(args?.provider), "sonnet") as T;
      if (command === "list_surfaces") return [surface] as T;
      return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    },
  });
  await f.store.refreshSurfaces(true);
  await tick();
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet"]);

  f.setMachine("m2");
  await tick();
  assert.deepEqual(f.store.catalogos(), {});

  await f.store.readModels("claude");
  assert.deepEqual(f.store.catalogos().claude?.models.map(m => m.id), ["sonnet"]);

  f.setWorkspace("B");
  await tick();
  assert.deepEqual(f.store.catalogos(), {});
  f.dispose();
});

test("danil credits surface born unusable retries list_surfaces at most twice, then stops", async () => {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => { const t = { fn, ms: ms ?? 0, live: true }; timers.push(t); return t; }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((t?: { live: boolean }) => { if (t) t.live = false; }) as unknown as typeof clearTimeout;
  const run = async () => { const t = timers.filter(x => x.live).pop(); if (!t) return false; t.live = false; t.fn(); await tick(); return true; };
  try {
    const credits: Superficie = { ...surface, id: "danil-credits", provider: "opencode", usable: false };
    let listed = 0;
    const f = fixture({ connected: true, invoke: async <T>(command: string, args?: Record<string, unknown>) => {
      if (command === "list_surfaces") { listed++; return [surface, credits] as T; }
      return (command === "list_models" ? catalog(String(args?.provider), "first") : command === "list_permission_modes" ? permissionModes : command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    } });
    await f.store.refreshSurfaces(true); await tick();
    assert.equal(listed, 1);
    assert.deepEqual(timers.filter(x => x.live).map(x => x.ms), [12_000]);
    assert.equal(await run(), true); assert.equal(listed, 2);
    assert.deepEqual(timers.filter(x => x.live).map(x => x.ms), [25_000]);
    assert.equal(await run(), true); assert.equal(listed, 3);
    assert.equal(timers.filter(x => x.live).length, 0, "no third retry");
    f.dispose();
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
});

test("danil credits retry stops when usable, on dispose, without machines, and is not scheduled when already usable", async () => {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => { const t = { fn, ms: ms ?? 0, live: true }; timers.push(t); return t; }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((t?: { live: boolean }) => { if (t) t.live = false; }) as unknown as typeof clearTimeout;
  const live = () => timers.filter(x => x.live).length;
  try {
    let usable = false;
    const f = fixture({ connected: true, invoke: async <T>(command: string) => (command === "list_surfaces" ? [surface, { ...surface, id: "danil-credits-claude", usable }] : command === "list_models" ? catalog("claude", "first") : command === "list_permission_modes" ? permissionModes : command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T });
    await f.store.refreshSurfaces(true); await tick();
    assert.equal(live(), 1);
    usable = true;
    await f.store.refreshSurfaces(false); await tick();
    assert.equal(live(), 0, "usable credits cancel the retry");
    usable = false;
    await f.store.refreshSurfaces(false); await tick();
    assert.equal(live(), 1);
    f.dispose();
    assert.equal(live(), 0, "dispose cancels the retry");
    const ready = fixture({ connected: true });
    await ready.store.refreshSurfaces(true); await tick();
    assert.equal(live(), 0, "no credits surface, nothing to retry");
    ready.dispose();
  } finally { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; }
});

test("danil credits retry waits for the tab to be visible", async () => {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers: { fn: () => void; live: boolean }[] = [];
  globalThis.setTimeout = ((fn: () => void) => { const t = { fn, live: true }; timers.push(t); return t; }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((t?: { live: boolean }) => { if (t) t.live = false; }) as unknown as typeof clearTimeout;
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
  try {
    let listed = 0;
    const f = fixture({ connected: true, invoke: async <T>(command: string) => { if (command === "list_surfaces") { listed++; return [surface, { ...surface, id: "danil-credits", usable: false }] as T; } return (command === "list_models" ? catalog("claude", "first") : command === "list_permission_modes" ? permissionModes : command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T; } });
    await f.store.refreshSurfaces(true); await tick();
    timers.filter(x => x.live).pop()!.fn(); await tick();
    assert.equal(listed, 1, "hidden tab issues no RPC");
    doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange")); await tick();
    assert.equal(listed, 2, "visible tab retries once");
    f.dispose();
  } finally {
    globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear;
    if (had) Object.defineProperty(globalThis, "document", had); else delete (globalThis as { document?: unknown }).document;
  }
});

test("a hidden tab waiting to retry danil credits issues no RPC for the previous workspace after a switch", async () => {
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  const timers: { fn: () => void; live: boolean }[] = [];
  globalThis.setTimeout = ((fn: () => void) => { const t = { fn, live: true }; timers.push(t); return t; }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((t?: { live: boolean }) => { if (t) t.live = false; }) as unknown as typeof clearTimeout;
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
  try {
    const listed: (string | undefined)[] = [];
    const f = fixture({ connected: true, install: true, invoke: async <T>(command: string, args?: Record<string, unknown>, routed?: { headers: Record<string, string> }) => {
      if (command === "list_surfaces") { listed.push(routed?.headers["x-terminus-workspace"]); return [surface, { ...surface, id: "danil-credits", usable: false }] as T; }
      return (command === "list_models" ? catalog(String(args?.provider), "first") : command === "list_permission_modes" ? permissionModes : command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
    } });
    await f.store.refreshSurfaces(true); await tick();
    timers.filter(x => x.live).pop()!.fn(); await tick();
    assert.equal(listed.length, 1, "hidden: waiting");
    f.setWorkspace("B"); await tick();
    const afterSwitch = listed.length;
    doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange")); await tick();
    assert.equal(listed.slice(afterSwitch).filter(w => w === "A").length, 0, "no retry for workspace A");
    f.dispose();
  } finally {
    globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear;
    if (had) Object.defineProperty(globalThis, "document", had); else delete (globalThis as { document?: unknown }).document;
  }
});

test("A5: a passing list_surfaces failure on a same-workspace refresh keeps the menu and the chosen model", async () => {
  let failSurfaces = false;
  let fallback = false;
  const f = fixture({ invoke: async <T>(command: string, args?: Record<string, unknown>) => {
    if (command === "list_surfaces") { if (failSurfaces) throw { code: "machine_off" }; return [surface] as T; }
    if (command === "list_models") return (fallback ? { provider: String(args?.provider), models: [model("guess")], fallback: true } : catalog(String(args?.provider), "first")) as T;
    return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
  } });
  await f.store.refreshSurfaces(true);
  f.store.useProfile({ model: "mine" });
  assert.equal(f.store.superficies()?.length, 1);

  failSurfaces = true;
  await f.store.refreshSurfaces(false);
  assert.equal(f.store.superficies()?.length, 1, "the previous surfaces stay on a passing failure");
  assert.equal(f.store.superficie(), "claude");

  failSurfaces = false; fallback = true;
  await f.store.refreshSurfaces(false); await tick();
  assert.equal(f.store.model(), "mine", "a fallback catalog does not replace the person's model");
  f.dispose();
});
