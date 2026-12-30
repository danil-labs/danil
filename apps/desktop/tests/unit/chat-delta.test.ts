/**
 * Que un fragmento tardío de un mensaje del agente vuelva a su globo.
 *
 * ACP publica `messageId`, y su orden de entrega no es el de generación: una
 * herramienta del mensaje puede llegar entre dos fragmentos suyos. Sin esto el
 * mensaje sale partido en dos globos con la herramienta en medio.
 */

import assert from "node:assert/strict";
import test from "node:test";

import "../helpers/catalog.ts";
import type { Msg } from "../../../../packages/features/chat/src/screens/Chat.tsx";
import { anexarDelta, anexarImagen, anexarRazonamiento } from "../../../../packages/features/chat/src/model/transcript.ts";
import { transcriptEvent } from "../../../../packages/features/chat/src/model/transcript-events.ts";
import { agrupar, pasoDe, rotuloDeFila } from "../../../../packages/ui/src/lib/steps.ts";

const _texto = (msgs: Msg[]) => msgs.map((m) => `${m.role}:${m.text}`);

test("la imagen se pega al globo que todavía se escribe", () => {
  const conTexto = anexarImagen(
    [{ role: "agent", text: "Aquí está.", nativeMessageId: "m1" }],
    ["data:image/png;base64,aGVsbG8="],
  );
  assert.deepEqual(conTexto[0]?.images, ["data:image/png;base64,aGVsbG8="]);
  assert.equal(conTexto[0]?.text, "Aquí está.");

  const antes = anexarImagen([], ["data:image/png;base64,aGVsbG8="]);
  const fin = anexarDelta(antes, { text: "Listo.", messageId: "m1", author: null });
  assert.equal(fin.length, 1);
  assert.equal(fin[0]?.text, "Listo.");
  assert.deepEqual(fin[0]?.images, ["data:image/png;base64,aGVsbG8="]);
  assert.equal(fin[0]?.nativeMessageId, "m1");
});

const razonamientos = (msgs: Msg[]) =>
  msgs.flatMap((m) => (m.razonamiento ?? []).map((b) => b.text));

test("el razonamiento con id vuelve a su mensaje aunque haya una herramienta en medio", () => {
  const primero = anexarRazonamiento([], { text: "Pienso", messageId: "m1", author: null });
  const conPaso: Msg[] = [...primero, { role: "system", text: "Read", meta: "usó" }];
  const fin = anexarRazonamiento(conPaso, { text: " más", messageId: "m1", author: null });
  assert.equal(fin.length, 2);
  assert.deepEqual(razonamientos(fin), ["Pienso más"]);
});

test("startsMessage no fusiona dos ráfagas de razonamiento", () => {
  const primero = anexarRazonamiento([], { text: "Uno", author: null });
  const conTexto = anexarDelta(primero, { text: "Respuesta", startsMessage: true, author: null });
  const fin = anexarRazonamiento(conTexto, { text: "Dos", author: null });
  assert.deepEqual(razonamientos(fin), ["Uno", "Dos"]);
});

test("texto, razonamiento o background cierran pasos previos sin tool_done y tool_done con segment_id empareja", () => {
  const base = { session: "s", meta: null, request_id: null };
  let msgs = transcriptEvent([], { ...base, kind: "tool", id: "t1", text: "Bash", target: "npm test", ok: null }, { author: null });
  msgs = transcriptEvent(msgs, { ...base, kind: "tool", id: "t2", text: "Read", target: "a.ts", ok: null }, { author: null });
  assert.deepEqual(msgs.map((m) => m.paso?.corriendo), [true, true]);

  // `tool_done` con `segment_id` cierra `t1` aunque `tool` llegó sin `segment_id`, sin duplicar la fila.
  msgs = transcriptEvent(msgs, { ...base, kind: "tool_done", id: "t1", text: "Bash", segment_id: "seg1", ok: true }, { author: null });
  assert.equal(msgs.length, 2);
  assert.deepEqual(msgs.map((m) => [m.paso?.corriendo, m.paso?.ok]), [[false, true], [true, null]]);

  // Al llegar un razonamiento o delta, `t2` sin `tool_done` deja de girar.
  const trasRazonar = anexarRazonamiento(msgs, { text: "Listo", segmentId: "seg1", author: null });
  assert.deepEqual(trasRazonar.filter((m) => m.paso).map((m) => m.paso?.corriendo), [false, false]);
  const trasDelta = anexarDelta(msgs, { text: "Hecho.", segmentId: "seg1", author: null });
  assert.deepEqual(trasDelta.filter((m) => m.paso).map((m) => m.paso?.corriendo), [false, false]);
  const trasFondo = transcriptEvent(msgs, { ...base, kind: "background", text: "" } as Parameters<typeof transcriptEvent>[1], { author: null });
  assert.deepEqual(trasFondo.filter((m) => m.paso).map((m) => m.paso?.corriendo), [false, false]);

  // Una fila inactiva nunca nombra el paso en gerundio.
  const fila = agrupar([pasoDe("Read", "a.ts", { corriendo: true })])[0];
  assert.notEqual(rotuloDeFila(fila, true).verbo, rotuloDeFila(fila, false).verbo);
});

const vivo = { session: "s", meta: null, request_id: null };
const salida = (text: string, exit_code: number) => ({ kind: "output" as const, text, exit_code, truncated: false });
const aplicar = (msgs: Msg[], evento: Omit<Parameters<typeof transcriptEvent>[1], keyof typeof vivo>) =>
  transcriptEvent(msgs, { ...vivo, ...evento }, { author: null });

for (const [kind, ok] of [["reasoning", true], ["delta", false]] as const) {
  test(`un tool_done sin segment_id que llega tras ${kind} actualiza su fila y no la duplica`, () => {
    let msgs = aplicar([], { kind: "tool", id: "t1", text: "Comando", target: "npm test", ok: null });
    msgs = kind === "delta"
      ? anexarDelta(msgs, { text: "Mientras tanto", author: null })
      : aplicar(msgs, { kind, text: "Mientras tanto", ok: null });
    assert.deepEqual(msgs.filter((m) => m.paso).map((m) => [m.paso?.corriendo, m.paso?.ok]), [[false, null]]);

    const detail = salida("listo", ok ? 0 : 1);
    msgs = aplicar(msgs, { kind: "tool_done", id: "t1", text: "Comando", target: "npm test", ok, detail });
    const pasos = msgs.filter((m) => m.paso);
    assert.equal(pasos.length, 1);
    assert.equal(pasos[0].paso?.corriendo, false);
    assert.equal(pasos[0].paso?.ok, ok);
    assert.deepEqual(pasos[0].paso?.detalle, detail);
  });
}

test("un tool_done no toca el paso con el mismo id de un turno anterior", () => {
  let msgs = aplicar([], { kind: "tool", id: "item_1", text: "Comando", target: "ls", ok: null });
  msgs = anexarDelta(msgs, { text: "Primera respuesta", author: null });
  msgs = [...msgs, { role: "user", text: "Otra cosa" }];
  const anterior = msgs[0];

  // Con su propia fila en el turno nuevo, también ya apagada por el texto.
  let nuevo = aplicar(msgs, { kind: "tool", id: "item_1", text: "Comando", target: "pwd", ok: null });
  nuevo = anexarDelta(nuevo, { text: "Segunda respuesta", author: null });
  nuevo = aplicar(nuevo, { kind: "tool_done", id: "item_1", text: "Comando", ok: true });
  assert.deepEqual(nuevo[0], anterior);
  assert.deepEqual(nuevo.filter((m) => m.paso).map((m) => [m.paso?.objetivo, m.paso?.ok]), [["ls", null], ["pwd", true]]);

  // Sin fila en el turno nuevo, el cierre abre la suya en vez de resolver la vieja.
  const suelto = aplicar(msgs, { kind: "tool_done", id: "item_1", text: "Comando", target: "pwd", ok: true });
  assert.deepEqual(suelto[0], anterior);
  assert.equal(suelto.filter((m) => m.paso).length, 2);
});

test("un mensaje metido a mitad de turno no separa un paso que sigue corriendo de su cierre", () => {
  let msgs = aplicar([], { kind: "tool", id: "t1", text: "Comando", target: "sleep 25", ok: null });
  msgs = [...msgs, { role: "user", text: "Una nota" }];
  msgs = aplicar(msgs, { kind: "tool_done", id: "t1", text: "Comando", ok: true });
  assert.deepEqual(msgs.filter((m) => m.paso).map((m) => [m.paso?.corriendo, m.paso?.ok]), [[false, true]]);
});
