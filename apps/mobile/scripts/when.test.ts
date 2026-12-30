import assert from "node:assert/strict";
import { test } from "node:test";
import { shortWhen } from "../src/lib/when.ts";
import { modelLabel, selectedModelMark, surfacePresentation } from "../src/lib/model-presentation.ts";
import { batchForViewport, nearEnd, revealInGroups } from "../src/lib/scrollBatch.ts";
import type { Host } from "../src/lib/hosts.ts";
import { diskUsage, storageDetail, storageSummary } from "../src/lib/storage.ts";
import { decodeFolded, toggleFolded } from "../src/lib/foldedGroups.ts";
import { readSyncStoredValue, resolveActiveWorkspace } from "../src/lib/workspaceSelection.ts";
import { DOWNLOAD_URL, EMAIL_MARK, aroundEmail, emptyFleet } from "../src/lib/emptyFleet.ts";
import type { FreeModels } from "../src/lib/engine.ts";
import { freeRouterState } from "../src/lib/free-router.ts";
import { snapshotOf } from "../src/lib/engine.ts";
import r2_4_assert from 'node:assert/strict';
import { loadTask, answerQuestion } from '../src/lib/engine.ts';
import type { Host as r2_4_Host } from '../src/lib/hosts.ts';
import { pinToVisibleArea } from "../src/lib/viewport.ts";

{
{
{
const now = new Date(2026, 9, 30, 12, 0).getTime();

test("la hora corta de una fila", () => {
  assert.equal(shortWhen(now - 20_000, "es", now), "ahora");
  assert.equal(shortWhen(now - 2 * 60_000, "es", now), "2 min");
  assert.equal(shortWhen((now - 2 * 60_000) / 1000, "es", now), "2 min", "segundos de un motor viejo");
  assert.equal(shortWhen(now - 3 * 3_600_000, "es", now), "3 h");
  assert.equal(shortWhen(new Date(2026, 9, 29, 20, 0).getTime(), "es", now), "ayer");
  assert.equal(shortWhen(new Date(2026, 9, 29, 20, 0).getTime(), "en", now), "yesterday");
  assert.equal(shortWhen(new Date(2026, 9, 1, 9, 0).getTime(), "es", now), "1 oct");
  assert.equal(shortWhen(null, "es", now), "");
  assert.equal(shortWhen("2026-10-30T11:58:00", "es", now), "2 min");
});
}

// Merged from model-presentation.test.ts
{
for (const labels of [{ free: "Router IA gratis" }, { free: "Free AI Router" }]) {
  test(`surface identity is translated without changing ids: ${labels.free}`, () => {
    const paid = { provider: "opencode", catalogo: "todo", label: "Go" };
    const router = { provider: "free-router-opencode", catalogo: "gratuitos", label: "Free Router · OpenCode" };
    // Un motor anterior todavía publica `opencode-zen`, partido en dos superficies.
    const legacyPaid = { provider: "opencode-zen", catalogo: "de_pago", label: "Go" };
    const legacyFree = { ...legacyPaid, catalogo: "gratuitos", label: "Router IA gratis" };
    const credits = { id: "danil-credits", provider: "opencode", catalogo: "todo", label: "Danil Credits" };
    assert.deepEqual(surfacePresentation(paid, labels), { label: "OpenCode", mark: "opencode" });
    assert.deepEqual(surfacePresentation(credits, { ...labels, credits: "Danil Credits" }), { label: "Danil Credits", mark: "danil" });
    assert.deepEqual(surfacePresentation(router, labels), { label: labels.free, mark: "danil" });
    assert.deepEqual(surfacePresentation(legacyPaid, labels), { label: "OpenCode", mark: "opencode" });
    assert.deepEqual(surfacePresentation(legacyFree, labels), { label: labels.free, mark: "danil" });
    assert.equal(router.provider, "free-router-opencode");
    assert.equal(paid.label, "Go");
  });
}

test("selected Free belongs to Danil while paid Go keeps OpenCode and retired local has no service logo", () => {
  assert.equal(selectedModelMark("free-router-opencode", "danil-free/reflection/beam-free"), "danil");
  assert.equal(selectedModelMark("free-router-opencode", null), "danil");
  assert.equal(selectedModelMark("opencode", "opencode-go/kimi"), "opencode");
  assert.equal(selectedModelMark("opencode-zen", "danil-free/reflection/beam-free"), "danil");
  assert.equal(selectedModelMark("opencode-zen", "opencode-go/kimi"), "opencode");
  assert.equal(selectedModelMark("opencode-local", "llama/local"), null);
  assert.equal(selectedModelMark("opencode-zen", null, { provider: "opencode-zen", catalogo: "gratuitos", label: "Free" }), "danil");
  assert.equal(selectedModelMark("claude", "opus"), "claude");
});

test("Danil services are named by service and tier, never by their underlying model", () => {
  const labels = { credits: "Danil", router: "Router IA gratis" };
  assert.equal(modelLabel("danil-free/reflection/beam-free", labels), "Router IA gratis");
  for (const [tier, expected] of [
    ["danil-credits/danil/ligero", "Danil · Ligero"],
    ["danil-credits/danil/equilibrado", "Danil · Equilibrado"],
    ["danil-credits/danil/avanzado", "Danil · Avanzado"],
  ] as const) {
    assert.equal(modelLabel(tier, labels), expected);
    assert.equal(selectedModelMark("opencode", tier), "danil");
  }
  const spanishCatalog = {
    models: [
      { id: "danil-credits/danil/ligero", label: "Ligero" },
      { id: "danil-credits/danil/equilibrado", label: "Equilibrado" },
      { id: "danil-credits/danil/avanzado", label: "Avanzado" },
    ],
  };
  for (const [tier, expected] of [
    ["danil-credits/danil/ligero", "Danil · Light"],
    ["danil-credits/danil/equilibrado", "Danil · Balanced"],
    ["danil-credits/danil/avanzado", "Danil · Advanced"],
  ] as const) {
    assert.equal(modelLabel(tier, labels, spanishCatalog, "en"), expected);
  }
  assert.equal(modelLabel("claude-opus-4-1[1m]", labels), "Claude Opus 4.1");
  assert.equal(modelLabel("opencode-go/kimi", labels, { models: [{ id: "opencode-go/kimi", label: "Kimi" }] }), "Kimi");
});
}

// Merged from scroll-batch.test.ts
{

test("batchForViewport sin medida todavía no devuelve cero", () => {
  assert.ok(batchForViewport(0, 54) >= 1);
  assert.ok(batchForViewport(Number.NaN, 54) >= 1);
  assert.ok(batchForViewport(800, 0) >= 1);
});

test("revealInGroups: un grupo plegado no gasta presupuesto ni cuenta como pendiente", () => {
  const groups = [{ key: "a", size: 30 }, { key: "b", size: 10 }];
  assert.deepEqual(revealInGroups(groups, 10, ["a"]), { shown: { a: 0, b: 10 }, more: false });
});

}

// Merged from storage.test.ts
{
test("storage captures its host and workspace; offline or missing destinations never send", async () => {
  const calls: unknown[][] = [];
  let power = "on";
  const host = { power: () => power, linked: new Set(["w"]), call: async (...args: unknown[]) => {
    calls.push(args);
    return { value: { workspaces: [{ id: "w", name: "Work" }], machine_resources: { measured_at: 1, storage: [] } }, cachedAt: null };
  } } as unknown as Host;
  assert.equal((await storageSummary(host)).resources?.measured_at, 1);
  await storageDetail(host, "w");
  assert.deepEqual(calls, [["list_workspaces", null, {}], ["list_storage", "w", { refrescar: true }]]);
  await assert.rejects(storageDetail(host, "another"));
  power = "off";
  await assert.rejects(storageSummary(host));
  await assert.rejects(storageDetail(host, "w"));
  assert.equal(calls.length, 2);
});

test("disk percentages require comparable known capacity; unknown is never zero", () => {
  const disk = { id: "volume", label: "Engine data", total_bytes: 100, free_bytes: 30, available_bytes: 20, terminus_bytes: null, attribution: "unknown" as const };
  assert.deepEqual(diskUsage(disk), { used: 70, percent: 70 });
  for (const invalid of [{ total_bytes: 0 }, { total_bytes: NaN }, { free_bytes: 101 }, { available_bytes: 31 }, { free_bytes: -1 }]) assert.equal(diskUsage({ ...disk, ...invalid }), null);
});
}

// Merged from folded-groups.test.ts
{

test("decodeFolded devuelve vacío ante nada o ante un guardado roto", () => {
  assert.deepEqual(decodeFolded(null), []);
  assert.deepEqual(decodeFolded(""), []);
  assert.deepEqual(decodeFolded("{no es json"), []);
  assert.deepEqual(decodeFolded('{"a":1}'), []);
});

test("toggleFolded pliega y despliega sin tocar la lista original", () => {
  const start = ["a"];
  assert.deepEqual(toggleFolded(start, "b"), ["a", "b"]);
  assert.deepEqual(toggleFolded(start, "a"), []);
  assert.deepEqual(start, ["a"]);
});
}

// Merged from workspace-selection.test.ts
{

test("resolveActiveWorkspace recovers preferredId after partial host arrival falls back to groups[0]", () => {
  // First partial load only has the offline laptop workspace
  const partial = [{ id: "ws-laptop" }];
  const interim = resolveActiveWorkspace(partial, "ws-cloud-danil", null);
  assert.equal(interim?.id, "ws-laptop");

  // Cloud host arrives next; preferredId was preserved and immediately wins over interim currentId
  const full = [{ id: "ws-laptop" }, { id: "ws-cloud-danil" }];
  const finalPick = resolveActiveWorkspace(full, "ws-cloud-danil", interim?.id ?? null);
  assert.equal(finalPick?.id, "ws-cloud-danil");
});

test("resolveActiveWorkspace keeps currentId when preferredId is unset and falls back to groups[0]", () => {
  const groups = [{ id: "ws-a" }, { id: "ws-b" }];
  assert.equal(resolveActiveWorkspace(groups, null, "ws-b")?.id, "ws-b");
  assert.equal(resolveActiveWorkspace(groups, "ws-deleted", null)?.id, "ws-a");
  assert.equal(resolveActiveWorkspace([], "ws-a", "ws-a"), null);
});

}
}

// Merged from empty-fleet.test.ts
{

test("con computadoras o sin respuesta de la flota, no hay estado vacío", () => {
  assert.equal(emptyFleet("ok", true, 1, "qa@danil.ai"), null);
  for (const fleet of ["loading", "error", "license", "no_account", "signed_out"] as const) assert.equal(emptyFleet(fleet, true, 0, "qa@danil.ai"), null);
});

test("el correo se resalta sin partir la frase de la clave", () => {
  assert.deepEqual(aroundEmail(`¿Ya tienes Danil? Ábrelo e inicia sesión con ${EMAIL_MARK}.`), ["¿Ya tienes Danil? Ábrelo e inicia sesión con ", "."]);
  assert.deepEqual(aroundEmail("Sin marca."), ["Sin marca.", ""]);
});
}

// Merged from free-router.test.ts
{
const row = (accepted: boolean, usable: boolean, enabled = true): FreeModels => ({
  provider: "opencode-zen", label: "Danil", text: { lines: [], version: 3 }, accepted, usable,
  policy: { workspace_id: "w", version: 3, providers: ["kilo", "vercel", "reflection"], lines: [], acceptance_ref: "ref", enabled, accepted, terms: [] },
});

test("la fila del Router en el selector móvil dice una sola cosa", () => {
  assert.equal(freeRouterState(null), "loading");
  assert.equal(freeRouterState([]), "update_engine");
  assert.equal(freeRouterState([row(false, false)]), "activate");
  assert.equal(freeRouterState([row(true, false)]), "unavailable");
  assert.equal(freeRouterState([row(false, false, false)]), "unavailable");
  assert.equal(freeRouterState([row(true, true)]), "ready");
  const pending = row(false, false);
  pending.policy!.acceptance_ref = "";
  assert.equal(freeRouterState([pending]), "activate", "política sin referencia todavía: Activar, no Actualiza el motor");
});
}

// Merged from agent-profiles.test.ts
{
const calls: string[] = [];
function host(profilesAvailable = true): Host {
  return {
    id: "machine",
    async call(command: string, workspace: string, args: { project?: string; path?: string }) {
      assert.equal(workspace, "workspace");
      calls.push(command);
      let value: unknown = [];
      if (command === "list_projects") value = [{ id: "folder" }];
      if (command === "list_agents") value = { agents: [{ name: "Ada" }] };
      if (command === "list_agent_profiles") {
        if (!profilesAvailable) throw new Error("old engine");
        assert.equal(args.project, "folder");
        // `body` y `avatar` son campos de antes: el teléfono ya no los lee.
        value = { Ada: { icon: "bubble", body: "moon", avatar: "/private/avatar.png" } };
      }
      return { value, cachedAt: null };
    },
  } as unknown as Host;
}

test("un motor sin perfiles conserva el agente y lo dibuja con el respaldo", async () => {
  const snapshot = await snapshotOf(host(false), "workspace");
  assert.equal(snapshot.agents[0].name, "Ada");
  assert.equal(snapshot.agents[0].icon, null);
});
}

// Merged from questions.test.ts
{
function fixture(live = false, answered = false) {
  const calls: { command: string; args: any }[] = [];
  const question = { id: 'scope', question: '¿Cuál?', options: [], multiple: false, free_text: true };
  const host = { label: 'test', call: async (command: string, _workspace: string, args: any) => {
    calls.push({ command, args });
    const value = command === 'load_session' ? { id: 's', provider: 'codex', model: 'm', turns: [
      { id: 't', role: 'assistant', text: '', questions: [question] },
      ...(answered ? [{ id: 'a', role: 'user', text: 'uno', answers: [{ turn: 't', question: 'scope', chosen: [], free_text: 'uno' }] }] : []),
    ] } : command === 'pending_requests' ? { permissions: [], questions: live ? [{ request_id: 'r', turn: 't' }] : [] } : command === 'list_active_turns' || command === 'list_live_turns' ? [] : 's';
    return { value, cachedAt: null };
  } } as unknown as r2_4_Host;
  return { host, calls };
}

test('una pregunta contestada no vuelve a aparecer aunque quede la solicitud viva', async () => {
  const { host } = fixture(true, true);
  r2_4_assert.deepEqual((await loadTask(host, 'w', 'f', 's')).questions, []);
});
}
}

// Merged from viewport.test.ts
{
test("la cabecera sigue el área visible al abrir, desplazar y cerrar el teclado", () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, pageTop: 0 });
  const browser = Object.assign(new EventTarget(), { visualViewport: viewport });
  const root = { style: { position: "", left: "", right: "", top: "", height: "100%", overflow: "" } };
  const before = { ...root.style };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { getElementById: () => root } });
  let cleanup: (() => void) | undefined;
  try {
    cleanup = pinToVisibleArea();
    assert.equal(root.style.height, "800px");
    viewport.height = 430;
    viewport.pageTop = 220;
    viewport.dispatchEvent(new Event("resize"));
    assert.equal(root.style.height, "430px");
    assert.equal(root.style.position, "absolute");
    assert.equal(root.style.top, "220px");

    // El documento puede moverse sin otro evento del visualViewport.
    viewport.pageTop = 310;
    browser.dispatchEvent(new Event("scroll"));
    assert.equal(root.style.top, "310px");

    viewport.height = 800;
    viewport.pageTop = 0;
    viewport.dispatchEvent(new Event("resize"));
    assert.equal(root.style.top, "0px");
    assert.equal(root.style.height, "800px");
    cleanup();
    viewport.pageTop = 90;
    viewport.dispatchEvent(new Event("scroll"));
    browser.dispatchEvent(new Event("resize"));
    assert.deepEqual(root.style, before);
  } finally {
    cleanup?.();
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
}
