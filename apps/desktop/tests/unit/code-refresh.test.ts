import assert from "node:assert/strict";
import test from "node:test";

import { decidir, esBorrado, idos } from "../../../../packages/features/code/src/queries/refresh.ts";

/**
 * **Las dos decisiones de editar el mismo árbol que el agente.**
 *
 * La persona y el agente escriben a la vez a propósito —es el modelo de un IDE
 * agéntico, y el CLI relee el disco en cada turno—, así que lo que decide si eso
 * es seguro es qué hace el panel cuando el archivo se mueve por debajo. Ninguno
 * de los dos fallos da un error:
 *
 * - **No refrescar** deja la versión vieja en pantalla, y guardar la escribe
 *   entera encima de lo que el agente acaba de hacer.
 * - **Refrescar encima de lo escrito** borra lo que alguien estaba tecleando.
 *
 * Y el tercero es de coste: refrescar ocho pestañas escondidas en cada turno son
 * dieciséis pasadas de git que nadie ve.
 */

/**
 * Se entró a editar y no se ha tocado nada: el borrador es el archivo. Dejarlo
 * con la versión vieja dentro del editor es justo el accidente que esto cierra
 * — quien tiene el cursor puesto está a punto de guardar eso.
 */

/** Y con algo escrito no entra: avisa. Pisarlo es el mismo defecto al revés. */

/** Escondida no lee: se apunta. Es el punto entero del coste. */

/** Y la cobra al pasar a primer plano, **una sola vez**. */
test("al asomarse cobra lo apuntado, y solo una vez", () => {
  const primera = decidir({ mio: true, visible: true, pendiente: true }, "asoma");
  assert.deepEqual(primera, { pendiente: false, refrescar: true });
  assert.deepEqual(
    decidir({ mio: true, visible: true, pendiente: primera.pendiente }, "asoma"),
    { pendiente: false, refrescar: false },
  );
});

/**
 * El turno de otra tarea no toca esta. Con varias pestañas de tarea abiertas,
 * los eventos de todas llegan a todos los paneles.
 */

test("lo que el árbol deja de listar es lo que se fue, nunca en la primera lectura", () => {
  assert.deepEqual(idos([], ["a.typ"]), []);
  assert.deepEqual(idos(["main.typ", "secciones/01.typ", "refs.bib"], ["secciones/01.typ", "nuevo.typ"]), [
    "main.typ",
    "refs.bib",
  ]);
});

test("solo la frase del motor de «ya no está» cuenta como borrado", () => {
  assert.equal(esBorrado({ what: { clave: "development.error.open_gone" }, detail: "no está en el disco: main.typ" }), true);
  assert.equal(esBorrado({ what: "git no pudo completar la operación sobre la copia de trabajo.", detail: "show" }), false);
  assert.equal(esBorrado(new Error("x")), false);
});
