import assert from "node:assert/strict";
import test from "node:test";
import { CHUNK, chunkIds, chunkOf, prependedBlockShift, tailChunk } from "../../../../packages/features/chat/src/model/threadWindow.ts";

test("abrir uno largo monta sus dos últimos tramos, y el último puede ir a medias", () => {
  const total = 10 * CHUNK + 3;
  const first = tailChunk(total);
  assert.deepEqual(chunkIds(total, first), [9, 10]);
  const shown = chunkIds(total, first).flatMap((id) => chunkOf([...Array(total).keys()], id));
  assert.equal(shown.at(-1), total - 1, "el último bloque siempre está montado");
  assert.ok(shown.length > CHUNK && shown.length <= 2 * CHUNK);
});

test("si el hilo encoge por debajo de lo montado, el último tramo sigue a la vista", () => {
  assert.deepEqual(chunkIds(CHUNK, 4), [0]);
});

test("anteponer páginas del historial no cambia los tramos ya montados", async () => {
  const { chunkStart, headChunk } = await import("../../../../packages/features/chat/src/model/threadWindow.ts");
  const blocks = [...Array(30).keys()];
  const before = chunkIds(blocks.length, 1).map((id) => [id, chunkOf(blocks, id)]);
  // Entran 35 bloques por delante: los de antes conservan su id y su contenido.
  const grown = [...Array(35).keys()].map((n) => -35 + n).concat(blocks);
  for (const [id, shown] of before) assert.deepEqual(chunkOf(grown, id as number, 35), shown);
  assert.equal(headChunk(35), -4);
  assert.deepEqual(chunkOf(grown, -4, 35), grown.slice(0, 5));
  assert.equal(chunkStart(-4, 35), 0);
  assert.deepEqual(chunkIds(grown.length, -10, 35), [-4, -3, -2, -1, 0, 1, 2]);
});

test("prependedBlockShift resiste objetos recreados por clave al anteponer una página", () => {
  const m10 = { clave: "t10:0", turno: "t10" };
  const m11 = { clave: "t10:1", turno: "t10" };
  const beforeMsgs = [m10, m11];
  const beforeBlocks = [
    { tipo: "msg", i: 0, msg: m10 },
    { tipo: "trabajo", i: 1, msg: m11 },
  ];

  // Página anterior antepuesta: conservarPorClave reconstruyó instancias nuevas con la misma clave.
  const olderMsgs = Array.from({ length: 6 }, (_, idx) => ({ clave: `t${idx}:0`, turno: `t${idx}` }));
  const afterMsgs = [...olderMsgs, { ...m10 }, { ...m11 }];
  const afterBlocks = [
    ...olderMsgs.map((msg, i) => ({ tipo: "msg", i, msg })),
    { tipo: "msg", i: 6, msg: afterMsgs[6]! },
    { tipo: "trabajo", i: 7, msg: afterMsgs[7]! },
  ];

  assert.equal(prependedBlockShift(beforeBlocks, beforeMsgs, afterBlocks, afterMsgs), 6);
});

test("prependedBlockShift usa el siguiente bloque estable si el bloque 0 se fusionó en la frontera", () => {
  const mStep = { clave: "t10:0" };
  const mUser = { clave: "t10:1", turno: "t10" };
  const beforeMsgs = [mStep, mUser];
  const beforeBlocks = [
    { tipo: "pasos", i: 0, activity: { key: "historical:0" } },
    { tipo: "msg", i: 1, msg: mUser },
  ];

  // El tramo de pasos del bloque 0 se fusionó con pasos previos en `activity` bajo clave nueva;
  // el bloque 1 (`mUser`) sigue intacto en el índice 5 -> desplazamiento = 5 - 1 = 4.
  const afterMsgs = [
    { clave: "t9:0" },
    { clave: "t9:1", turno: "t9" },
    { clave: "t9:2" },
    { clave: "t9:3" },
    { ...mStep },
    { ...mUser },
  ];
  const afterBlocks = [
    { tipo: "msg", i: 0, msg: afterMsgs[0]! },
    { tipo: "trabajo", i: 1, msg: afterMsgs[1]! },
    { tipo: "pasos", i: 2, activity: { key: "historical:2" } },
    { tipo: "pasos", i: 3 },
    { tipo: "pasos", i: 4 },
    { tipo: "msg", i: 5, msg: afterMsgs[5]! },
  ];

  assert.equal(prependedBlockShift(beforeBlocks, beforeMsgs, afterBlocks, afterMsgs), 4);
});

test("prependedBlockShift no confunde bloques activity con bloques trabajo e ignora historical:<n>", () => {
  const m0 = { turno: "t5" };
  const m1 = { clave: "t5:1", turno: "t5" };
  const beforeMsgs = [m0, m1];
  const beforeBlocks = [
    { tipo: "pasos", i: 0, activity: { key: "historical:0" } },
    { tipo: "trabajo", i: 1, msg: m1 },
  ];

  const afterMsgs = [
    { clave: "t1:0", turno: "t1" },
    { clave: "t2:0", turno: "t2" },
    { ...m0 },
    { ...m1 },
  ];
  const afterBlocks = [
    { tipo: "msg", i: 0, msg: afterMsgs[0]! },
    // Mismo key fallback `historical:0`, no debe confundirse con la actividad previa
    { tipo: "pasos", i: 0, activity: { key: "historical:0" } },
    { tipo: "trabajo", i: 1, msg: afterMsgs[1]! },
    // Un bloque `trabajo` sin clave ni coincidencia con `m0` (y con activity distinto)
    { tipo: "pasos", i: 2, activity: { key: "historical:2" } },
    { tipo: "trabajo", i: 3, msg: afterMsgs[3]! },
  ];

  // Aunque bloque 0 tuvo key fallback `historical:0` igual al bloque synthetic de arriba,
  // `beforeBlocks[0]` era `i: 0` (con `m0: { turno: "t5" }`, no coincide con afterMsgs[0] (`t1:0`));
  // por clave estable `t5:1` / turno `t5`, cae sobre index 2 o 4 según corresponda -> oldIdx=1 -> matchIdx=4 -> shift 3.
  assert.equal(prependedBlockShift(beforeBlocks, beforeMsgs, afterBlocks, afterMsgs), 3);
});
