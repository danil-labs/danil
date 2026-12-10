import assert from "node:assert/strict";
import test from "node:test";
import { createComposerHeightController, type ComposerHeightElement } from "../../../../packages/features/chat/src/model/composerLayout.ts";

/**
 * Simula un `<textarea>` cuya altura de contenido depende del número de líneas:
 * cuando `style.height` está fijo en px, `scrollHeight` nunca baja de esa altura
 * (igual que en el navegador); al poner `"auto"` o `""`, mide el alto real del texto.
 */
function createFakeTextarea() {
  const LINE_PX = 24;
  const BASE_PX = 40;
  let currentHeight = "";
  const writes: string[] = [];
  const el: ComposerHeightElement = {
    value: "",
    style: {
      get height() {
        return currentHeight;
      },
      set height(next: string) {
        currentHeight = next;
        writes.push(next);
      },
    },
    get scrollHeight() {
      const lines = el.value ? el.value.split("\n").length : 1;
      const content = Math.max(BASE_PX, BASE_PX + (lines - 1) * LINE_PX);
      const fixed = currentHeight.endsWith("px") ? Number.parseFloat(currentHeight) : 0;
      return Math.max(content, fixed);
    },
  };
  return {
    el,
    writes,
    clearWrites: () => {
      writes.length = 0;
    },
  };
}

test("teclear hacia adelante crece sin escribir style.height = auto ni tocar el estilo si el alto no cambia", () => {
  const height = createComposerHeightController();
  const { el, writes, clearWrites } = createFakeTextarea();

  el.value = "a";
  height.adjust(el, 480);
  assert.equal(el.style.height, "40px");
  assert.ok(!writes.includes("auto"), "el primer carácter no escribe auto");

  clearWrites();
  el.value = "ab";
  height.adjust(el, 480);
  el.value = "abc";
  height.adjust(el, 480);
  assert.deepEqual(writes, [], "seguir escribiendo en la misma línea no muta style.height");

  el.value = "abc\ndef";
  height.adjust(el, 480);
  assert.deepEqual(writes, ["64px"], "crecer a dos líneas actualiza altura sin pasar por auto");
});

test("Backspace sobre texto multilínea que conserva sus líneas restaura el alto y no colapsa a 1 línea", () => {
  const height = createComposerHeightController();
  const { el, writes, clearWrites } = createFakeTextarea();

  el.value = "linea 1\nlinea 2";
  height.adjust(el, 480);
  assert.equal(el.style.height, "64px");

  clearWrites();
  el.value = "linea 1\nlinea ";
  height.adjust(el, 480);
  assert.deepEqual(writes, ["auto", "64px"]);
  assert.equal(el.style.height, "64px");
});

test("forzarEncoger sin cambio de líneas vuelve a restaurar la altura medida", () => {
  const height = createComposerHeightController();
  const { el, writes, clearWrites } = createFakeTextarea();

  el.value = "uno\ndos\ntres";
  height.adjust(el, 500);
  assert.equal(el.style.height, "88px");

  clearWrites();
  height.adjust(el, 480, true);
  assert.deepEqual(writes, ["auto", "88px"]);
  assert.equal(el.style.height, "88px");
});

test("reemplazar texto multilínea por texto más largo de una línea encoge correctamente", () => {
  const height = createComposerHeightController();
  const { el, writes, clearWrites } = createFakeTextarea();

  el.value = "a\nb\nc\nd";
  height.adjust(el, 480);
  assert.equal(el.style.height, "112px");

  clearWrites();
  el.value = "12345678";
  height.adjust(el, 480);
  assert.deepEqual(writes, ["auto", "40px"]);
  assert.equal(el.style.height, "40px");

  clearWrites();
  el.value = "";
  height.adjust(el, 480);
  assert.deepEqual(writes, [""]);
  assert.equal(el.style.height, "");
});

test("teclear una línea corta sin saltos o ya en el tope máximo evita leer scrollHeight", () => {
  const height = createComposerHeightController(180);
  let reads = 0;
  let currentHeight = "";
  const el: ComposerHeightElement = {
    value: "",
    style: {
      get height() {
        return currentHeight;
      },
      set height(next: string) {
        currentHeight = next;
      },
    },
    get scrollHeight() {
      reads++;
      const lines = el.value ? el.value.split("\n").length : 1;
      return Math.max(40, 40 + (lines - 1) * 24);
    },
  };

  el.value = "a";
  height.adjust(el, 480);
  assert.equal(reads, 1);

  reads = 0;
  for (const text of ["ab", "abc", "abcd", "abcde"]) {
    el.value = text;
    height.adjust(el, 480);
  }
  assert.equal(reads, 0, "teclear hacia adelante en línea corta no fuerza scrollHeight");

  el.value = "1\n2\n3\n4\n5\n6\n7\n8";
  height.adjust(el, 480);
  assert.equal(el.style.height, "208px");

  reads = 0;
  el.value += "9";
  height.adjust(el, 480);
  assert.equal(reads, 0, "en maxHeight el scroll es nativo y tampoco fuerza scrollHeight");
});
