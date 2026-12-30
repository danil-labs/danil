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
