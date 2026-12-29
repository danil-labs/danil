/**
 * Paridad de narración y presentación móvil (`src/lib/activityLabels.ts`) frente
 * al núcleo compartido (`@danil/chat`), en español e inglés, sin React Native.
 *
 *   node --test apps/mobile/scripts/activity-labels.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  nextConcreteCaption,
  presentMobileActivity,
  reasoningRowPresentation,
  rowLabelFor,
  workSummaryFor,
  sameStepRow,
} from "../src/lib/activityLabels.ts";
import { stepOf, type Step, type StepRow } from "../src/lib/steps.ts";

test("móvil produce los mismos títulos narrados que la web para comandos y búsquedas en es/en", () => {
  const gitStep = stepOf("Bash", "git diff --stat", null, true);
  assert.equal(
    presentMobileActivity({ steps: [gitStep], latest: { kind: "step", step: gitStep } }, "es").label,
    "Revisando cambios en git…",
  );
  assert.equal(
    presentMobileActivity({ steps: [gitStep], latest: { kind: "step", step: gitStep } }, "en").label,
    "Checking git changes…",
  );

  // Dentro del desplegable (`rowLabelFor`), la fila usa `narrateStep` en vivo y terminada.
  const runningRow: StepRow = { kind: "run", steps: [gitStep] };
  assert.equal(rowLabelFor(runningRow, "es").narrated, "Revisando cambios en git…");
  assert.equal(rowLabelFor(runningRow, "es", false).narrated, "Revisó cambios en git");
  const doneRow: StepRow = { kind: "run", steps: [{ ...gitStep, running: false, ok: true }] };
  assert.equal(rowLabelFor(doneRow, "es").narrated, "Revisó cambios en git");
  assert.equal(rowLabelFor(doneRow, "en").narrated, "Checked git changes");

  const webStep = stepOf("WebSearch", "expo router modal", null, true);
  assert.equal(
    presentMobileActivity({ steps: [webStep], latest: { kind: "step", step: webStep } }, "es").label,
    "Buscando «expo router modal» en la web…",
  );
  assert.equal(
    presentMobileActivity({ steps: [webStep], latest: { kind: "step", step: webStep } }, "en").label,
    "Searching the web for “expo router modal”…",
  );
});

test("encabezado de razonamiento prevalece sobre texto incompleto y sobre fallback genérico", () => {
  const reasoning = [{ text: "**Revisando dependencias**\nVoy a mirar el archivo de" }];
  const live = presentMobileActivity(
    { steps: [], latest: { kind: "thinking", text: reasoning[0].text }, reasoning },
    "es",
  );
  assert.equal(live.label, "Revisando dependencias…");
  assert.equal(live.isGenericThinking, false);

  const rowDone = reasoningRowPresentation(reasoning[0].text, false, 2000, "es", {
    row: "Razonó",
    rowDuration: (d) => `Razonó · ${d}`,
    thinking: "Pensando…",
  });
  assert.equal(rowDone.label, "Revisando dependencias");
  assert.equal(rowDone.durationBadge, "2s");
});

test("herramientas paralelas muestran sufijo (+1), fallback MCP legible y retención limpia por run", () => {
  const s1: Step = { ...stepOf("Read", "/repo/a.ts", null, true), id: "1" };
  const s2: Step = { ...stepOf("Read", "/repo/b.ts", null, true), id: "2" };
  const parallel = presentMobileActivity({ steps: [s1, s2], latest: { kind: "step", step: s2 } }, "es");
  assert.equal(parallel.label, "Leyendo b.ts (+1)");

  const mcp = stepOf("mcp__github__create_issue", null, null, true);
  assert.equal(
    presentMobileActivity({ steps: [mcp], latest: { kind: "step", step: mcp } }, "es").label,
    "GitHub · Usando create issue",
  );

  // Retención: guarda el último rótulo concreto y no hereda al cambiar/cerrar run.
  const retained = nextConcreteCaption(undefined, true, "Revisando cambios en Git…", "es");
  assert.equal(retained, "Revisando cambios en Git…");
  assert.equal(nextConcreteCaption(retained, true, "Pensando…", "es"), "Revisando cambios en Git…");
  assert.equal(nextConcreteCaption(retained, false, "Revisando cambios en Git…", "es"), undefined);

  // Fallback retenido evita volver a genérico entre pasos.
  const betweenSteps = presentMobileActivity(
    { steps: [{ ...s1, running: false, ok: true }], latest: { kind: "thinking" }, fallbackLabel: retained },
    "es",
  );
  assert.equal(betweenSteps.label, "Revisando cambios en Git…");
  assert.equal(betweenSteps.isGenericThinking, false);
});

test("sameStepRow compara estructura sin depender de JSON.stringify", () => {
  const a: StepRow = { kind: "read", steps: [stepOf("Read", "a.ts", true, false)] };
  const b: StepRow = { kind: "read", steps: [stepOf("Read", "a.ts", true, false)] };
  const c: StepRow = { kind: "read", steps: [stepOf("Read", "b.ts", true, false)] };
  assert.equal(sameStepRow(a, b), true);
  assert.equal(sameStepRow(a, c), false);
});

test("una herramienta cancelada se nombra en infinitivo y no se cuenta como hecha", () => {
  const cancel = { cause: "rechazada_por_persona", phase: "nunca_corrio" };
  const push = { kind: "run" as const, name: "Bash", target: "git push", ok: false, running: false };
  assert.ok(rowLabelFor({ kind: "run", steps: [push] }, "es").narrated);
  const label = rowLabelFor({ kind: "run", steps: [{ ...push, cancel }] }, "es");
  assert.deepEqual([label.verb, label.subject, label.narrated], ["Ejecutar", "git push", null]);
  const edit = { kind: "edit" as const, name: "Edit", target: "/repo/pago.ts", ok: false, running: false, cancel };
  assert.equal(rowLabelFor({ kind: "edit", steps: [edit] }, "es").verb, "Editar");
  assert.equal(workSummaryFor([edit, { ...push, cancel }], false, "es"), "2 acciones canceladas");
});
