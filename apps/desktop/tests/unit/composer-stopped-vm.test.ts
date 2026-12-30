import assert from "node:assert/strict";
import test from "node:test";
import { createRoot, createSignal } from "solid-js";
import { modoInicial } from "../../../../packages/features/chat/src/model/modes.ts";
import { currentSendOrgContext, isSameSendContext } from "../../../../packages/features/chat/src/queries/send-scope.ts";
import { createComposerStore } from "../../../../packages/features/composer/src/index.ts";
import {
  clearLastAnswers,
  peekLastAnswer,
  withLastAnswer,
} from "../../../../packages/features/machines/src/queries/lastAnswer.ts";
import { setActiveWorkspaceContext } from "../../../../packages/session/src/workspace-context.ts";
import type { Agent, AgentModels, ModelOption, ModoDePermiso } from "../../src/lib/model.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

globalThis.window = new EventTarget() as unknown as Window & typeof globalThis;

function installMemoryStorage() {
  const map = new Map<string, string>();
  const storage = {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => { map.set(key, value); },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  return map;
}

const model = (id: string): ModelOption => ({
  id,
  label: id,
  efforts: ["low", "high"],
  default_effort: "low",
  gratis: false,
  note: null,
});

const catalog = (provider: string, id: string): AgentModels => ({
  provider,
  models: [model(id)],
  fallback: false,
});

const makeSurface = (id: string, provider = id, usable = true): Superficie => ({
  id,
  provider,
  label: id,
  catalogo: "todo",
  usable,
  marca: null,
  porque: null,
});

const makeProvider = (id: string): Agent => ({
  id,
  label: id,
  available: true,
  path: null,
  version: null,
  driver: true,
  limits: true,
});

const permissionModes: ModoDePermiso[] = [
  { id: "auto", label: { clave: "agents.mode.auto" }, falta: null, por_omision: true },
];

const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test("withLastAnswer y peekLastAnswer aíslan por (workspace/org, máquina) y recuperan en machine_stopped/machine_lost", async () => {
  installMemoryStorage();
  clearLastAnswers();

  await withLastAnswer("vm-1", "list_surfaces", async () => [makeSurface("antigravity")], "ws-org-a");
  await withLastAnswer("vm-1", "list_surfaces", async () => [makeSurface("claude")], "ws-org-b");

  assert.deepEqual(
    peekLastAnswer<Superficie[]>("vm-1", "list_surfaces", "ws-org-a")?.map((s) => s.provider),
    ["antigravity"],
  );
  assert.deepEqual(
    peekLastAnswer<Superficie[]>("vm-1", "list_surfaces", "ws-org-b")?.map((s) => s.provider),
    ["claude"],
  );
  assert.equal(peekLastAnswer<Superficie[]>("vm-1", "list_surfaces", "ws-org-c"), undefined);

  const hydratedStopped = await withLastAnswer<Superficie[]>(
    "vm-1",
    "list_surfaces",
    async () => { throw new Error("machine_stopped"); },
    "ws-org-a",
  );
  assert.deepEqual(hydratedStopped.map((s) => s.provider), ["antigravity"]);

  const hydratedLost = await withLastAnswer<Superficie[]>(
    "vm-1",
    "list_surfaces",
    async () => { throw new Error("machine_lost"); },
    "ws-org-b",
  );
  assert.deepEqual(hydratedLost.map((s) => s.provider), ["claude"]);
});

test("createComposerStore en navegador frío con VM detenida no marca surfacesConfirmed y habilita envío (canSendWithoutSurfaces)", async () => {
  installMemoryStorage();
  clearLastAnswers();

  let vmOnline = false;
  let surfacesResponse: Superficie[] = [makeSurface("antigravity")];

  const handle = createRoot((dispose) => {
    const [workspace, setWorkspace] = createSignal<string | null>("ws-a");
    const [machine] = createSignal<string | null>("vm-1");
    const [machineOn, setMachineOn] = createSignal<boolean | undefined>(false);
    const [connected] = createSignal(true);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);

    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>) => {
        if (!vmOnline) throw new Error("machine_off");
        if (command === "list_surfaces") return surfacesResponse as T;
        if (command === "list_providers") return [makeProvider("antigravity")] as T;
        if (command === "list_models") return catalog(String(args?.provider), "antigravity-pro") as T;
        if (command === "list_permission_modes") return permissionModes as T;
        return [] as T;
      },
      withLastAnswer,
      peekLastAnswer,
      scope: {
        workspace,
        machine,
        machineOn,
        machineWakes: () => true,
        connected,
        session,
      },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    return { store, setWorkspace, setMachineOn, dispose: () => { store.dispose(); dispose(); } };
  });

  // Navegador frío + VM apagada: intenta cargar superficies, falla con machine_off.
  await handle.store.refreshSurfaces(true, true);
  await tick();
  assert.equal(handle.store.surfacesConfirmed(), false, "VM detenida nunca confirma 0 cuentas");
  assert.equal(handle.store.canSendWithoutSurfaces(), true, "Enviar sigue habilitado para despertar la VM");

  // La VM despierta y devuelve Antigravity como cuenta real conectada.
  vmOnline = true;
  handle.setMachineOn(true);
  await handle.store.refreshSurfaces(true, true);
  await tick();
  assert.equal(handle.store.surfacesConfirmed(), true);
  assert.equal(handle.store.canSendWithoutSurfaces(), false);
  assert.equal(handle.store.agent(), "antigravity");
  assert.equal(handle.store.model(), "antigravity-pro");

  // La VM se vuelve a detener y abrimos un nuevo store (simula recarga con caché): hidrata Antigravity al instante.
  vmOnline = false;
  handle.dispose();

  const reloaded = createRoot((dispose) => {
    const [workspace, setWorkspace] = createSignal<string | null>("ws-a");
    const [machine] = createSignal<string | null>("vm-1");
    const [machineOn] = createSignal<boolean | undefined>(false);
    const [connected] = createSignal(false);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);

    const store = createComposerStore({
      invoke: async () => { throw new Error("machine_off"); },
      withLastAnswer,
      peekLastAnswer,
      scope: {
        workspace,
        machine,
        machineOn,
        machineWakes: () => true,
        connected,
        session,
      },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    return { store, setWorkspace, dispose: () => { store.dispose(); dispose(); } };
  });

  await tick();
  assert.deepEqual(reloaded.store.superficies()?.map((s) => s.provider), ["antigravity"]);
  assert.equal(reloaded.store.agent(), "antigravity");
  assert.equal(reloaded.store.model(), "antigravity-pro");
  assert.equal(reloaded.store.surfacesConfirmed(), false);

  // Cambiar a otro workspace en la misma máquina apagada NO filtra la caché de ws-a.
  reloaded.setWorkspace("ws-other");
  await tick();
  assert.equal(reloaded.store.superficies(), null);
  assert.equal(reloaded.store.canSendWithoutSurfaces(), true);
  reloaded.dispose();

  // Cuando el motor despierta y CONFIRMA 0 cuentas utilizables, surfacesConfirmed pasa a true y canSendWithoutSurfaces a false.
  clearLastAnswers();
  vmOnline = true;
  surfacesResponse = [makeSurface("claude", "claude", false)];
  const empty = createRoot((dispose) => {
    const [workspace] = createSignal<string | null>("ws-empty");
    const [machine] = createSignal<string | null>("vm-2");
    const [machineOn] = createSignal<boolean | undefined>(true);
    const [connected] = createSignal(true);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);

    const store = createComposerStore({
      invoke: async <T>(command: string) => {
        if (command === "list_surfaces") return surfacesResponse as T;
        if (command === "list_providers") return [] as T;
        return [] as T;
      },
      withLastAnswer,
      peekLastAnswer,
      scope: {
        workspace,
        machine,
        machineOn,
        machineWakes: () => true,
        connected,
        session,
      },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    return { store, dispose: () => { store.dispose(); dispose(); } };
  });

  await empty.store.refreshSurfaces(true, true);
  await tick();
  assert.equal(empty.store.surfacesConfirmed(), true);
  assert.equal(empty.store.canSendWithoutSurfaces(), false);
  assert.equal(empty.store.superficies()?.some((s) => s.usable), false);
  empty.dispose();
});

test("createComposerStore no lee machineWakes/composerMachine síncronamente al construirse (TDZ de App.tsx)", () => {
  let ready = false;
  createRoot((dispose) => {
    const [workspace] = createSignal<string | null>("ws-a");
    const [machineOn] = createSignal<boolean | undefined>(false);
    const [connected] = createSignal(false);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);
    const store = createComposerStore({
      invoke: async () => [] as never,
      withLastAnswer: async (_m, _k, fn) => fn(),
      scope: {
        workspace,
        machine: () => {
          if (!ready) throw new ReferenceError("Cannot access composerMachine before initialization");
          return "vm-1";
        },
        machineOn,
        machineWakes: () => {
          if (!ready) throw new ReferenceError("Cannot access machineWakes before initialization");
          return true;
        },
        connected,
        session,
      },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    ready = true;
    assert.equal(store.canSendWithoutSurfaces(), true);
    store.dispose();
    dispose();
  });
});

test("resolveAfterWake fija el workspace si empezó null y devuelve proveedor + modelo predeterminado (o noAccount)", async () => {
  installMemoryStorage();
  clearLastAnswers();
  const calls: string[] = [];

  const handle = createRoot((dispose) => {
    const [workspace] = createSignal<string | null>(null);
    const [machine] = createSignal<string | null>("vm-cold");
    const [machineOn] = createSignal<boolean | undefined>(true);
    const [connected] = createSignal(true);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);

    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>) => {
        calls.push(command);
        if (command === "list_workspaces") return { active: "ws-cold", workspaces: [{ id: "ws-cold" }] } as T;
        if (command === "set_active_workspace") return null as T;
        if (command === "list_surfaces") return [makeSurface("antigravity")] as T;
        if (command === "list_providers") return [makeProvider("antigravity")] as T;
        if (command === "list_models") return catalog(String(args?.provider), "antigravity-pro") as T;
        if (command === "list_permission_modes") return permissionModes as T;
        return [] as T;
      },
      withLastAnswer,
      peekLastAnswer,
      scope: { workspace, machine, machineOn, machineWakes: () => true, connected, session },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    return { store, dispose: () => { store.dispose(); dispose(); } };
  });

  const resolved = await handle.store.resolveAfterWake();
  assert.deepEqual(resolved, { provider: "antigravity", model: "antigravity-pro", effort: "low" });
  assert.ok(calls.includes("list_workspaces"));
  assert.ok(calls.includes("set_active_workspace"));
  assert.deepEqual(
    peekLastAnswer<Superficie[]>("vm-cold", "list_surfaces", "ws-cold")?.map((s) => s.provider),
    ["antigravity"],
  );
  assert.equal(
    peekLastAnswer<AgentModels>("vm-cold", "list_models:antigravity", "ws-cold")?.models[0]?.id,
    "antigravity-pro",
  );
  handle.dispose();
});

test("lastAnswer hidrata por contexto de organización cuando workspaceActivo aún es null y aísla entre organizaciones", async () => {
  installMemoryStorage();
  clearLastAnswers();
  try {
    setActiveWorkspaceContext("ctx-org-a");
    await withLastAnswer("vm-shared", "list_surfaces", async () => [makeSurface("antigravity")], "ws-a");

    // Recarga en la misma organización con VM detenida (workspaceActivo aún null) -> hidrata.
    assert.deepEqual(
      peekLastAnswer<Superficie[]>("vm-shared", "list_surfaces", null)?.map((s) => s.provider),
      ["antigravity"],
    );

    // Otra organización nunca ve la caché de ctx-org-a, ni con workspace null ni con ws-a.
    setActiveWorkspaceContext("ctx-org-b");
    assert.equal(peekLastAnswer<Superficie[]>("vm-shared", "list_surfaces", null), undefined);
    assert.equal(peekLastAnswer<Superficie[]>("vm-shared", "list_surfaces", "ws-a"), undefined);
  } finally {
    setActiveWorkspaceContext(null);
  }
});

test("resolveAfterWake resiste cambio en vuelo de workspaceActivo (null -> ws) y emite harness:workspace al final", async () => {
  installMemoryStorage();
  clearLastAnswers();
  const events: string[] = [];
  const onWorkspace = () => { events.push("harness:workspace"); };
  window.addEventListener("harness:workspace", onWorkspace);

  const handle = createRoot((dispose) => {
    const [workspace, setWorkspace] = createSignal<string | null>(null);
    const [machine] = createSignal<string | null>("vm-race");
    const [machineOn] = createSignal<boolean | undefined>(true);
    const [connected] = createSignal(true);
    const [session] = createSignal<string | null>(null);
    const [workspaceMode] = createSignal<string | null>(null);

    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>) => {
        events.push(command);
        if (command === "list_workspaces") return { active: "ws-race", workspaces: [{ id: "ws-race" }] } as T;
        if (command === "set_active_workspace") return null as T;
        if (command === "list_surfaces") {
          // Simula que el workspace se hidrata externamente mientras `list_surfaces` viaja al motor.
          await Promise.resolve();
          setWorkspace("ws-race");
          await Promise.resolve();
          return [makeSurface("antigravity")] as T;
        }
        if (command === "list_providers") return [makeProvider("antigravity")] as T;
        if (command === "list_models") return catalog(String(args?.provider), "antigravity-pro") as T;
        if (command === "list_permission_modes") return permissionModes as T;
        return [] as T;
      },
      withLastAnswer,
      peekLastAnswer,
      scope: { workspace, machine, machineOn, machineWakes: () => true, connected, session },
      workspaceMode,
      draftConfiguration: () => undefined,
      modoInicial,
      recordarModo: () => {},
    });
    store.installEffects();
    return { store, dispose: () => { store.dispose(); dispose(); } };
  });

  try {
    const resolved = await handle.store.resolveAfterWake();
    assert.deepEqual(resolved, { provider: "antigravity", model: "antigravity-pro", effort: "low" });
    assert.equal(handle.store.surfacesConfirmed(), true);
    const surfacesIdx = events.indexOf("list_surfaces");
    const eventIdx = events.indexOf("harness:workspace");
    assert.ok(surfacesIdx >= 0 && eventIdx > surfacesIdx, "harness:workspace debe emitirse después de resolver superficies");
  } finally {
    window.removeEventListener("harness:workspace", onWorkspace);
    handle.dispose();
  }
});

test("isSameSendContext permite hidratación inicial null -> ws en la misma organización pero bloquea cambio de organización", () => {
  try {
    setActiveWorkspaceContext("ctx-org-a");
    const initialContext = currentSendOrgContext();
    assert.equal(initialContext, "ctx-org-a");

    // Misma organización, salto de generación al hidratar workspace desde null: permitido.
    assert.equal(isSameSendContext(1, 2, null, initialContext), true);
    // Si ya había workspace inicial y cambió la generación: bloqueado.
    assert.equal(isSameSendContext(1, 2, "ws-a", initialContext), false);

    // La persona cambió a Org B mientras despertaba Org A: bloqueado (cero fuga cross-org).
    setActiveWorkspaceContext("ctx-org-b");
    assert.equal(isSameSendContext(1, 2, null, initialContext), false);
  } finally {
    setActiveWorkspaceContext(null);
  }
});
