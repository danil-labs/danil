/**
 * Las respuestas rápidas que el agente deja al final de su mensaje. Los casos
 * viven en `src/lib/next-steps.cases.json`, que también lee `runtime/chat/next_steps.rs`:
 * si las dos lecturas se separan, una de las dos pruebas falla.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { activeNextStepsMessage, isActiveNextStepsMessage, splitNextSteps, stripNextSteps, lastSentAt, usedSince, previewOf, threadPreview } from "../../src/lib/nextSteps.ts";

type Caso = {
  name: string;
  input: string;
  streaming: boolean;
  parts: (
    | { kind: "markdown"; markdown: string }
    | { kind: "next_steps"; prose: string; options: string[]; complete: boolean }
  )[];
  plain: string;
  preview: string;
};

const casos: Caso[] = JSON.parse(
  readFileSync(new URL("../../src/lib/next-steps.cases.json", import.meta.url), "utf8"),
);

test("partir y limpiar coinciden con todos los casos de next-steps.cases.json", () => {
  for (const caso of casos) {
    const partes = splitNextSteps(caso.input, caso.streaming).map((p) =>
      p.kind === "markdown"
        ? { kind: p.kind, markdown: p.markdown }
        : { kind: p.kind, prose: p.prose, options: p.options.map((o) => o.prompt), complete: p.complete },
    );
    assert.deepEqual(partes, caso.parts, `partir: ${caso.name}`);
    assert.equal(stripNextSteps(caso.input), caso.plain, `strip: ${caso.name}`);
    assert.equal(previewOf(caso.input), caso.preview, `preview: ${caso.name}`);
  }
});

test("una opción cuenta como usada solo si la persona la mandó después del turno", () => {
  const hilo = [
    { role: "user", text: "Abre el PR contra dev" },
    { role: "agent", text: "…" },
    { role: "user", text: "  Corre las pruebas en la VM \n" },
    { role: "agent", text: "Abre el PR contra dev" },
  ];
  const vez = lastSentAt(hilo, []);
  assert.ok(usedSince(vez, "Corre las pruebas en la VM", 1));
  assert.ok(!usedSince(vez, "Abre el PR contra dev", 1), "lo que la persona dijo antes no la gasta, ni lo que repite el agente");
});

test("un bloque que pega la persona es contenido y la vista previa lo conserva", () => {
  const pegado = "Mira:\n<NEXT_STEPS>\n- [ ] Uno\n</NEXT_STEPS>";
  assert.equal(threadPreview([{ role: "agent", text: "Hola" }, { role: "user", text: pegado }]), "Mira: <NEXT_STEPS> - [ ] Uno </NEXT_STEPS>");
  assert.equal(threadPreview([{ role: "user", text: "Hola" }, { role: "agent", text: pegado }]), "Mira:");
});

test("solo la última respuesta cerrada y en reposo muestra botones de siguientes pasos", () => {
  const a1 = { role: "agent", text: "Turno 1\n<NEXT_STEPS>\n- [ ] Paso A\n</NEXT_STEPS>", turno: "t1", clave: "t1:0" };
  const u2 = { role: "user", text: "Paso A", turno: "u2", clave: "u2:0" };
  const a2 = { role: "agent", text: "Turno 2\n<NEXT_STEPS>\n- [ ] Paso B\n</NEXT_STEPS>", turno: "t2", clave: "t2:0" };
  const u3 = { role: "user", text: "Paso B" };

  // En reposo al cerrar turno 2: solo a2 es activo, a1 queda oculto.
  const active = activeNextStepsMessage([a1, u2, a2], false, 0);
  assert.equal(active, a2);
  assert.equal(isActiveNextStepsMessage(a2, active), true);
  assert.equal(isActiveNextStepsMessage(a1, active), false);

  // Al enviar otro mensaje o mientras el turno corre o hay cola: ninguno se muestra.
  assert.equal(activeNextStepsMessage([a1, u2, a2, u3], false, 0), null);
  assert.equal(activeNextStepsMessage([a1, u2, a2], true, 0), null);
  assert.equal(activeNextStepsMessage([a1, u2, a2], false, 1), null);
});
