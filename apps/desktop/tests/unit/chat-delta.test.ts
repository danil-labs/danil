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
