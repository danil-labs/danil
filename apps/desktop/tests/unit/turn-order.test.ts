/**
 * Que una tarea reabierta enseñe el turno en el orden en que ocurrió.
 *
 * `transcripcion()` es lo único que traduce lo guardado a lo que se pinta.
 * Se afirma sobre la secuencia de mensajes, que es lo que `bloques()` agrupa
 * después en sus pliegues.
 */

import assert from "node:assert/strict";
import test from "node:test";

import "../helpers/catalog.ts";
import { cuentaDelTramo } from "../../src/lib/steps.ts";
import { transcripcion, type Turn } from "../../../../packages/features/chat/src/model/transcript.ts";

const leer = { name: "Read", target: "a.txt", ok: true };

/** Un turno del agente que habló, leyó un archivo y volvió a hablar. */
const conOrden: Turn = {
  role: "agent",
  id: "t1",
  text: "Voy a leerlo.\n\nListo.",
  tools: [leer],
  pieces: [{ text: "Voy a leerlo." }, { tool: 0 }, { text: "\n\nListo." }],
  duration_ms: 1200,
  questions: null,
  artifacts: null,
};

test("los mensajes seguidos tras la última herramienta son una sola respuesta", () => {
  const msgs = transcripcion([
    {
      ...conOrden,
      text: "Voy a leerlo.\n\nListo.\n\nCommit abc.",
      pieces: [{ text: "Voy a leerlo." }, { tool: 0 }, { text: "Listo." }, { text: "Commit abc." }],
    },
  ]).filter((m) => m.role === "agent");
  assert.deepEqual(
    msgs.map((m) => [m.text, m.avanceDe ?? null]),
    [
      ["Voy a leerlo.", "t1"],
      ["Listo.\n\nCommit abc.", null],
    ],
  );
});

// El campo es opcional y su ausencia significa «no se registró». Una
// transcripción escrita antes de que existiera tiene que seguir leyéndose,
// con el rastro delante como siempre.

test("el razonamiento se coloca por before_piece, entre los mensajes", () => {
  const msgs = transcripcion([
    {
      ...conOrden,
      reasoning: [
        { text: "Pienso el encargo.", before_piece: 0, duration_ms: 2000 },
        { text: "Sigo pensando tras hablar.", before_piece: 1, duration_ms: 500 },
        { text: "Reviso el resultado.", before_piece: 2, duration_ms: 1000 },
      ],
    },
  ]);
  assert.deepEqual(
    msgs.map((m) => [m.role, m.text, m.razonamiento?.map((b) => b.text) ?? []]),
    [
      ["agent", "Voy a leerlo.", ["Pienso el encargo.", "Sigo pensando tras hablar."]],
      ["system", "Read", []],
      ["agent", "Listo.", ["Reviso el resultado."]],
    ],
  );
  assert.equal(msgs[0].razonamiento?.[0]?.durationMs, 2000);
  assert.equal(msgs[0].razonamiento?.[1]?.durationMs, 500);
  assert.equal(msgs[2].razonamiento?.[0]?.durationMs, 1000);
});

test("el razonamiento no entra al texto ni cambia el tramo ni la duración", () => {
  const con = transcripcion([
    {
      ...conOrden,
      reasoning: [{ text: "Esto no es una respuesta.", before_piece: 0, duration_ms: 2000 }],
    },
  ]);
  const sin = transcripcion([conOrden]);
  assert.ok(con.every((m) => !m.text.includes("Esto no es una respuesta.")));
  const pasos = (msgs: typeof con) => msgs.flatMap((m) => (m.paso ? [m.paso] : []));
  assert.equal(cuentaDelTramo(pasos(con)), cuentaDelTramo(pasos(sin)));
  assert.equal(con.at(-1)?.duration_ms, 1200);
});

test("un turno del agente con herramientas pero sin texto conserva el cierre y duración; uno vacío sin trabajo se descarta", () => {
  const conToolsSinTexto = transcripcion([
    {
      role: "agent",
      id: "t-tools",
      text: "",
      tools: [leer],
      duration_ms: 3400,
      questions: null,
      artifacts: null,
    },
  ]);
  assert.equal(conToolsSinTexto.length, 2);
  assert.equal(conToolsSinTexto[0]?.role, "system");
  assert.equal(conToolsSinTexto[1]?.role, "agent");
  assert.equal(conToolsSinTexto[1]?.turno, "t-tools");
  assert.equal(conToolsSinTexto[1]?.duration_ms, 3400);

  const vacioSinTrabajo = transcripcion([
    {
      role: "agent",
      id: "t-empty",
      text: "",
      questions: null,
      artifacts: null,
    },
  ]);
  assert.deepEqual(vacioSinTrabajo, []);

  const sinDuracionSinTexto = transcripcion([
    {
      role: "agent",
      id: "t-tools-no-dur",
      text: "",
      tools: [leer],
      questions: null,
      artifacts: null,
    },
  ]);
  assert.equal(sinDuracionSinTexto.length, 1);
  assert.equal(sinDuracionSinTexto[0]?.role, "system");
  assert.equal(sinDuracionSinTexto.some((m) => m.turno === "t-tools-no-dur"), false);
});
