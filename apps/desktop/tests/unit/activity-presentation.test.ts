import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { currentActivityAction, isConcreteActivityLabel, observedActivityAction, presentActivity } from "../../../../packages/features/chat/src/model/activityPresentation.ts";
import { narrateStep, reasoningHeadline } from "../../../../packages/features/chat/src/model/activityNarration.ts";
import { pasoDe } from "../../src/lib/steps.ts";
import { ACTIVITY_MOTIONS, createActivityMotionCycle } from "../../../../packages/features/chat/src/model/activityMotion.ts";
import { DEFAULT_SIDEBAR_VIEW } from "../../../../packages/ui/src/lib/sidebarView.ts";
import { effectiveSidebarView } from "../../../../packages/shell/src/shell/sidebar-view-key.ts";

{
{
test("a single observed action names its subject without aggregate counts and shows parallel count only when > 1", () => {
  const action = observedActivityAction({ role: "system", text: "Read", paso: { ...pasoDe("Read", "src/features/chat/Chat.tsx"), corriendo: true } });
  assert.equal(presentActivity({ active: true, action }).label, "Leyendo Chat.tsx");
  assert.equal(presentActivity({ active: true, action, runningSteps: 3 }).label, "Leyendo Chat.tsx (+2)");
  assert.equal(presentActivity({ active: true, action: observedActivityAction({ role: "agent", text: "", razonamiento: [{ text: "x" }] }) }).label, "Pensando…");
  assert.equal(presentActivity({ active: true, action: observedActivityAction({ role: "agent", text: "previous answer", razonamiento: [{ text: "new reasoning" }] }, "thinking") }).label, "Pensando…");
});

for (const corriendo of [false, undefined]) test(`a completed command is not the current work of an active turn (${corriendo})`, () => {
  const action = { kind: "step" as const, step: { ...pasoDe("command_execution", "pwd"), corriendo: corriendo as boolean } };
  assert.deepEqual(presentActivity({ active: true, action }), { label: "Pensando…", animate: true });
  assert.deepEqual(presentActivity({ active: false, action }), { label: "Trabajo", animate: false });
  assert.deepEqual(presentActivity({ active: true, stopping: true, action }), presentActivity({ active: true, action }));
  assert.deepEqual(presentActivity({ active: true, blocked: true, action }), { label: "Actividad", animate: false });
  assert.equal(presentActivity({ active: true, action: { kind: "thinking" } }).label, "Pensando…");
});

test("finished activity uses duration on success and activity-before-error on failure", () => {
  assert.deepEqual(presentActivity({ active: false, duration: "1m 4s" }), { label: "Trabajó durante 1m 4s", animate: false });
  assert.deepEqual(presentActivity({ active: false, duration: null }), { label: "Trabajo", animate: false });
  assert.deepEqual(presentActivity({ active: false, stopping: true, duration: "1m 4s" }), presentActivity({ active: true }));
  assert.deepEqual(presentActivity({ active: false, outcome: "failed", duration: "1m 4s" }), { label: "Actividad antes del error", animate: false });
});

test("a stop keeps the current action instead of a stopping caption or a finished claim", () => {
  const action = { kind: "step" as const, step: { ...pasoDe("command_execution", "pwd"), corriendo: true } };
  assert.deepEqual(presentActivity({ active: true, stopping: true, blocked: true, action }), presentActivity({ active: true, action }));
  assert.equal(presentActivity({ active: true, stopping: true, paused: true, action }).animate, false);
  assert.equal(action.step.corriendo, true);
  assert.deepEqual(presentActivity({ active: true }), { label: "Preparando…", animate: true });
});

test("completed tools resume thinking unless another tool remains active", () => {
  const finished = pasoDe("Bash", "pwd", { corriendo: false });
  const running = pasoDe("Read", "large-file.ts", { corriendo: true });
  assert.deepEqual(currentActivityAction({ kind: "step", step: finished }, [finished]), { kind: "thinking" });
  assert.deepEqual(currentActivityAction({ kind: "step", step: finished }, [running, finished]), { kind: "step", step: running });
  assert.deepEqual(currentActivityAction({ kind: "responding" }, [running]), { kind: "responding" });
  assert.equal(currentActivityAction(null, []), null);
});

test("streaming reasoning headlines update live from headings, explicit summaries, or completed sentences", () => {
  const streamed = [
    { text: "**Revisando la configuración adecuada**\nPrimero veo wrangler.toml.\n\n**Verificando el despliegue en beta**\nAhora reviso los scripts." },
  ];
  // Live streaming picks the latest bold heading.
  const action = observedActivityAction({ role: "agent", text: "", razonamiento: streamed }, "thinking");
  assert.equal(presentActivity({ active: true, action }).label, "Verificando el despliegue en beta…");
  // Collapsed row picks the first explicit heading and hides plain body-only reasoning.
  assert.equal(reasoningHeadline(streamed, { latest: false, allowSentence: false }), "Revisando la configuración adecuada");
  assert.equal(reasoningHeadline([{ text: "Razonamiento separado de los mensajes públicos." }], { latest: false, allowSentence: false }), null);
  // Live streaming falls back to the first completed sentence when there are no headings.
  assert.equal(
    presentActivity({
      active: true,
      action: { kind: "thinking" },
      reasoning: [{ text: "Voy a revisar la configuración de Cloudflare.\nLuego valido el build." }],
    }).label,
    "Voy a revisar la configuración de Cloudflare…",
  );
  // Explicit server/engine summary takes highest priority.
  assert.equal(
    reasoningHeadline([{ text: "raw", summary: "Analizando métricas de latencia" }], { latest: true, allowSentence: false }),
    "Analizando métricas de latencia",
  );
});

test("commands, web lookups, and explicit step summaries render as personalized phrases", () => {
  assert.equal(
    presentActivity({ active: true, action: { kind: "step", step: pasoDe("command_execution", "git status", { corriendo: true }) } }).label,
    "Revisando cambios en git…",
  );
  assert.equal(
    presentActivity({
      active: true,
      action: { kind: "step", step: pasoDe("Bash", "node --test apps/desktop/tests/unit/paste.test.ts", { corriendo: true }) },
      runningSteps: 2,
    }).label,
    "Corriendo pruebas en paste.test.ts… (+1)",
  );
  assert.equal(narrateStep(pasoDe("Bash", "pnpm -C apps/desktop exec vite build"), { live: false }), "Compiló el proyecto");
  assert.equal(narrateStep(pasoDe("Bash", 'rg "scrollTop" packages/features/chat'), { live: true }), "Buscando «scrollTop» en el código…");
  assert.equal(narrateStep(pasoDe("WebFetch", "https://docs.cloudflare.com/workers/"), { live: true }), "Consultando docs.cloudflare.com…");
  assert.equal(narrateStep(pasoDe("Bash", "custom-script", { summary: "Validando certificados TLS" }), { live: true }), "Validando certificados TLS…");
  assert.equal(narrateStep(pasoDe("Bash", "custom-script", { summary: "Validando certificados TLS" }), { live: false }), "Validando certificados TLS");
});

test("once a concrete placeholder appears, returning to thinking keeps it instead of cycling generic words", () => {
  const stepLabel = presentActivity({
    active: true,
    action: { kind: "step", step: pasoDe("command_execution", "git status", { corriendo: true }) },
  }).label;
  assert.equal(stepLabel, "Revisando cambios en git…");
  assert.equal(isConcreteActivityLabel(stepLabel), true);
  assert.equal(isConcreteActivityLabel("Pensando…"), false);
  assert.equal(isConcreteActivityLabel("Preparando…"), false);

  // When the tool finishes and returns to thinking without a new reasoning headline, keep the last concrete label.
  assert.deepEqual(
    presentActivity({ active: true, action: { kind: "thinking" }, fallbackLabel: stepLabel }),
    { label: "Revisando cambios en git…", animate: true },
  );
  // A new concrete reasoning headline replaces the previous fallback.
  assert.deepEqual(
    presentActivity({
      active: true,
      action: { kind: "thinking", detail: "Validando despliegue en beta" },
      fallbackLabel: stepLabel,
    }),
    { label: "Validando despliegue en beta…", animate: true },
  );
  // Blocked or finished states take precedence over the sticky fallback.
  assert.deepEqual(
    presentActivity({ active: true, blocked: true, action: { kind: "thinking" }, fallbackLabel: stepLabel }),
    { label: "Actividad", animate: false },
  );
  assert.deepEqual(
    presentActivity({ active: false, duration: "6s", action: { kind: "thinking" }, fallbackLabel: stepLabel }),
    { label: "Trabajó durante 6s", animate: false },
  );
  // Localized tool names like «Lectura» classify as read instead of raw «Usó Lectura».
  const spanishRead = pasoDe("Lectura", "/repo/src/TitleBar.tsx", { corriendo: true });
  assert.equal(spanishRead.clase, "leer");
  assert.equal(presentActivity({ active: true, action: { kind: "step", step: spanishRead } }).label, "Leyendo TitleBar.tsx");
});
}

// Merged from activity-motion.test.ts
{
test("each round includes all four and the displayed initial figure is consumed", () => {
  for (const random of [() => 0, () => 0.4, () => 0.999]) {
    const cycle = createActivityMotionCycle(random);
    const seen = [cycle.initial, ...Array.from({ length: 15 }, () => cycle.next())];
    for (let index = 0; index < seen.length; index += 4) assert.deepEqual([...new Set(seen.slice(index, index + 4))].sort(), [...ACTIVITY_MOTIONS].sort());
    for (let index = 1; index < seen.length; index++) assert.notEqual(seen[index], seen[index - 1]);
  }
});
}
}

// Merged from sidebar-loading-view.test.ts
{
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
});

test("effectiveSidebarView preserves selected folders while loadingWorkspace is true", () => {
  const saved = { ...DEFAULT_SIDEBAR_VIEW, group: "none" as const, folders: ["proj-a", "proj-b"] };
  const emptyCounts = new Map<string, number>();

  const whileLoading = effectiveSidebarView(saved, emptyCounts, true);
  assert.deepEqual(whileLoading.folders, ["proj-a", "proj-b"]);
  assert.equal(whileLoading.group, "none");

  const afterLoadEmpty = effectiveSidebarView(saved, emptyCounts, false);
  assert.deepEqual(afterLoadEmpty.folders, []);

  const afterLoadPartial = effectiveSidebarView(saved, new Map([["proj-a", 2]]), false);
  assert.deepEqual(afterLoadPartial.folders, ["proj-a"]);
});
}
