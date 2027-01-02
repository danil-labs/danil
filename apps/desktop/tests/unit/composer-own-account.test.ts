import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createRoot, createSignal } from "solid-js";
import { modoInicial } from "../../../../packages/features/chat/src/model/modes.ts";
import { type ComposerConfiguration, createComposerStore } from "../../../../packages/features/composer/src/index.ts";
import type { AgentModels, ModelOption } from "../../src/lib/model.ts";
import type { Superficie } from "../../src/lib/surfaces.ts";

globalThis.window = new EventTarget() as unknown as Window & typeof globalThis;
const CREDITS = "danil-credits/danil/equilibrado";
const option = (id: string): ModelOption => ({ id, label: id, efforts: [], default_effort: null, gratis: false, note: null });
const surface = (id: string, provider: string, usable: boolean, catalogo: Superficie["catalogo"] = "todo"): Superficie => ({ id, provider, label: id, catalogo, usable, marca: null, porque: null });
const credits = surface("danil-credits", "opencode", true, "de_pago");
const catalogs: Record<string, AgentModels> = {
  antigravity: { provider: "antigravity", models: [option("gemini")], fallback: false },
  opencode: { provider: "opencode", models: [option(CREDITS), option("danil-credits/danil/ligero")], fallback: false },
};

function open(t: TestContext, options: { ownUsable?: boolean; router?: boolean } = {}) {
  let own = options.ownUsable ?? false;
  let router = false;
  return createRoot((dispose) => {
    t.after(() => { store.dispose(); dispose(); });
    const [session, setSession] = createSignal<string | null>(null);
    const store = createComposerStore({
      invoke: async <T>(command: string, args?: Record<string, unknown>) => {
        if (command === "list_surfaces") return [surface("antigravity", "antigravity", own), surface("free-router-opencode", "free-router-opencode", router, "gratuitos"), credits] as T;
        if (command === "list_models") return (catalogs[String(args?.provider)] ?? { provider: args?.provider, models: [], fallback: false }) as T;
        return (command === "list_slash_menu" ? { commands: [], skills: [] } : []) as T;
      },
      withLastAnswer: async (_machine, _key, read) => read(),
      scope: { workspace: () => "A", machine: () => "m1", machineOn: () => true, connected: () => true, session },
      workspaceMode: () => null, draftConfiguration: () => undefined, modoInicial, recordarModo: () => {},
    });
    store.installEffects();
    return { store, setSession, connect: () => { own = true; }, activateRouter: () => { router = true; } };
  });
}
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const now = (f: ReturnType<typeof open>) => [f.store.agent(), f.store.superficie(), f.store.model()];
const ON_CREDITS = ["opencode", "danil-credits", CREDITS], ON_OWN = ["antigravity", "antigravity", "gemini"];

test("conectar una cuenta propia reemplaza el Danil Credits que puso Danil", async (t) => {
  const f = open(t);
  await f.store.refreshSurfaces(true); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
  f.connect(); await f.store.refreshSurfaces(false); await tick();
  assert.deepEqual(now(f), ON_OWN);
});

test("el Danil Credits elegido a mano se queda aunque se conecte otra cuenta, también al recargar la lista inicial", async (t) => {
  const f = open(t);
  await f.store.refreshSurfaces(true); await tick();
  f.store.selectModel({ superficie: "danil-credits", agent: "opencode", model: option(CREDITS), usable: true } as Parameters<typeof f.store.selectModel>[0]);
  f.connect(); await f.store.refreshSurfaces(false); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
  await f.store.refreshSurfaces(true); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
  assert.deepEqual(await f.store.resolveAfterWake(), { provider: "opencode", model: CREDITS, effort: null });
  assert.equal(f.store.snapshot().auto, undefined);
});

test("con una tarea abierta no se cambia nada", async (t) => {
  const f = open(t);
  await f.store.refreshSurfaces(true); await tick();
  f.setSession("s1"); f.connect(); await f.store.refreshSurfaces(false); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
});

test("activar el Router IA gratis no quita Danil Credits: no es una cuenta de la persona", async (t) => {
  const f = open(t);
  await f.store.refreshSurfaces(true); await tick();
  f.activateRouter(); await f.store.refreshSurfaces(false); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
});

test("un borrador guarda quién eligió: el de Danil pasa a la cuenta propia, el de la persona y el anterior a la marca se respetan", async (t) => {
  const f = open(t, { ownUsable: true });
  await f.store.refreshSurfaces(true); await tick();
  assert.equal(f.store.snapshot().auto, true);
  const draft: ComposerConfiguration = { agent: "opencode", surface: "danil-credits", model: CREDITS, effort: "" };
  f.store.restoreDraft({ ...draft, auto: true }); await tick();
  assert.deepEqual(now(f), ON_OWN);
  f.store.restoreDraft(draft); await tick();
  assert.deepEqual(now(f), ON_CREDITS);
});

test("seguir una tarea con otro modelo cuenta como elección de la persona", async (t) => {
  const f = open(t);
  await f.store.refreshSurfaces(true); await tick();
  f.store.resumeTask({ provider: "opencode", model: "danil-credits/danil/ligero", effort: "" });
  assert.equal(f.store.snapshot().auto, undefined);
});
