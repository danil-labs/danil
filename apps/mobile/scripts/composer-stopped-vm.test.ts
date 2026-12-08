import assert from "node:assert/strict";
import test from "node:test";
import type { Frase, ProviderInfo, ProviderModels } from "@danil/protocol";
import type { Surface } from "@danil/tasks";
import {
  clearComposerCatalogCache,
  readComposerCatalog,
  rememberComposerProviders,
  rememberComposerSurfaces,
} from "../src/lib/composer-cache.ts";
import { createTask, modelsOf, snapshotOf, surfacesOf } from "../src/lib/engine.ts";
import { failureKey } from "../src/lib/failureNotice.ts";
import { type Host, HostError } from "../src/lib/hosts.ts";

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

const antigravityProvider: ProviderInfo = {
  id: "antigravity",
  label: "Antigravity",
  available: true,
  driver: true,
  path: null,
  version: null,
  limits: true,
};

const antigravitySurface: Surface<Frase> = {
  id: "antigravity",
  provider: "antigravity",
  label: "Antigravity",
  catalogo: "todo",
  usable: true,
  marca: null,
  porque: null,
};

const antigravityModels: ProviderModels = {
  provider: "antigravity",
  models: [{ id: "antigravity-pro", label: "Antigravity Pro", efforts: ["low", "high"], default_effort: "low", gratis: false, note: null }],
};

function makeFakeHost(opts: {
  id?: string;
  context?: string;
  initialPower?: "on" | "off";
  surfaces?: Surface<Frase>[];
  providers?: ProviderInfo[];
  models?: ProviderModels;
  failCatalogWith?: HostError;
}) {
  let power: "on" | "off" = opts.initialPower ?? "off";
  let wakeCalls = 0;
  const sent: Array<{ command: string; args: Record<string, unknown> }> = [];
  const host: Host = {
    id: opts.id ?? "vm-1",
    label: "Nube",
    kind: "computer",
    managed: true,
    linked: null,
    context: opts.context ?? "org-a",
    power: () => power,
    canAct: () => (power === "on" ? "now" : "wakes"),
    onChange: () => () => {},
    onEvents: () => () => {},
    wake: async () => {
      wakeCalls++;
      power = "on";
    },
    close: () => {},
    call: async <T>(command: string, _workspace: string | null, args?: object) => {
      if (power !== "on") throw new HostError("machine_off");
      sent.push({ command, args: (args ?? {}) as Record<string, unknown> });
      if (command === "list_surfaces") {
        if (opts.failCatalogWith) throw opts.failCatalogWith;
        return { value: (opts.surfaces ?? [antigravitySurface]) as T, cachedAt: null };
      }
      if (command === "list_providers") {
        if (opts.failCatalogWith) throw opts.failCatalogWith;
        return { value: (opts.providers ?? [antigravityProvider]) as T, cachedAt: null };
      }
      if (command === "list_models") return { value: (opts.models ?? antigravityModels) as T, cachedAt: null };
      if (command === "list_projects" || command === "list_live_sessions" || command === "list_active_turns") {
        return { value: [] as T, cachedAt: null };
      }
      if (command === "send_message") return { value: "sess_new_1" as T, cachedAt: null };
      return { value: [] as T, cachedAt: null };
    },
  };
  return {
    host,
    setPower: (p: "on" | "off") => { power = p; },
    getWakeCalls: () => wakeCalls,
    sent,
  };
}

test("mobile composer-cache aísla por (contexto/org, workspace, máquina)", () => {
  installMemoryStorage();
  clearComposerCatalogCache();

  rememberComposerProviders("vm-1", "ws-1", [antigravityProvider], "org-a");
  rememberComposerSurfaces("vm-1", "ws-1", [antigravitySurface], "org-a");

  assert.equal(readComposerCatalog("vm-1", "ws-1", "org-a")?.surfaces?.[0]?.provider, "antigravity");
  assert.equal(readComposerCatalog("vm-1", "ws-1", "org-b"), null);
  assert.equal(readComposerCatalog("vm-1", "ws-2", "org-a"), null);
});

test("mobile navegador frío + VM detenida: createTask despierta, resuelve Antigravity y ejecuta send_message", async () => {
  installMemoryStorage();
  clearComposerCatalogCache();

  const fake = makeFakeHost({ initialPower: "off" });
  const sessionId = await createTask(fake.host, "ws-1", {
    folder: "",
    prompt: "Hola desde móvil",
    provider: "",
    model: null,
    agent: null,
  });

  assert.equal(sessionId, "sess_new_1");
  assert.equal(fake.getWakeCalls(), 1, "debe despertar la VM detenida antes de resolver cuentas");
  const sendCall = fake.sent.find((c) => c.command === "send_message");
  assert.ok(sendCall, "debe emitir send_message");
  assert.equal(sendCall.args.provider, "antigravity");
  assert.equal(sendCall.args.model, "antigravity-pro");

  // Con la VM detenida de nuevo, snapshotOf/surfacesOf/modelsOf hidratan desde la caché persistente.
  fake.setPower("off");
  const cachedSurfaces = await surfacesOf(fake.host, "ws-1");
  assert.equal(cachedSurfaces[0]?.provider, "antigravity");
  const cachedModels = await modelsOf(fake.host, "ws-1", "antigravity");
  assert.equal(cachedModels.models[0]?.id, "antigravity-pro");
  const snap = await snapshotOf(fake.host, "ws-1");
  assert.equal(snap.providers[0]?.id, "antigravity");
});

test("mobile navegador frío + VM detenida sin cuentas reales: despierta y falla con new.no_provider sin bloquear antes", async () => {
  installMemoryStorage();
  clearComposerCatalogCache();

  const fake = makeFakeHost({ initialPower: "off", surfaces: [], providers: [] });
  let caught: unknown = null;
  try {
    await createTask(fake.host, "ws-1", {
      folder: "",
      prompt: "Prueba sin cuenta",
      provider: "",
      model: null,
      agent: null,
    });
  } catch (error) {
    caught = error;
  }

  assert.equal(fake.getWakeCalls(), 1);
  assert.ok(caught instanceof HostError);
  assert.equal(caught.code, "no_provider");
  assert.equal(failureKey(caught), "new.no_provider");
  assert.equal(fake.sent.some((c) => c.command === "send_message"), false);
});

test("mobile fallo de transporte tras despertar NO se reporta como sin cuentas (propaga error real)", async () => {
  installMemoryStorage();
  clearComposerCatalogCache();

  const fake = makeFakeHost({
    initialPower: "off",
    failCatalogWith: new HostError("machine_lost", "machines.lost"),
  });
  let caught: unknown = null;
  try {
    await createTask(fake.host, "ws-1", {
      folder: "",
      prompt: "Fallo de transporte tras despertar",
      provider: "",
      model: null,
      agent: null,
    });
  } catch (error) {
    caught = error;
  }

  assert.equal(fake.getWakeCalls(), 1);
  assert.ok(caught instanceof HostError);
  assert.equal(caught.code, "machine_lost");
  assert.notEqual(caught.code, "no_provider");
  assert.notEqual(failureKey(caught), "new.no_provider");
  assert.equal(fake.sent.some((c) => c.command === "send_message"), false);
});
