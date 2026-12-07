import assert from "node:assert/strict";
import test from "node:test";
import "../helpers/catalog.ts";
import { type Fila, type Paso, pasoDe, resumen } from "../../src/lib/steps.ts";
import { desplegable, tituloDeFila, } from "../../src/lib/stepRow.ts";
import { segmentosAnsi } from "../../src/lib/ansi.ts";
import { agrupar, comando } from "../../src/lib/steps.ts";
import { comandoDeFila } from "../../src/lib/stepMarks.ts";

{
/**
 * La fila de un comando es marca + comando, sin verbo visible; se
 * despliega solo si trae salida o carpeta, y desplegada no repite el comando.
 */
const comando = (objetivo: string, extra: Partial<Paso> = {}): Fila => ({
  clase: "ejecutar",
  pasos: [pasoDe("Bash", objetivo, { ok: true, ...extra })],
});

const salida = (text: string, cwd?: string): Paso["detalle"] => ({
  kind: "output",
  text,
  exit_code: 0,
  truncated: false,
  ...(cwd ? { cwd } : {}),
});

test("un comando sin salida no lleva flecha", () => {
  assert.equal(desplegable(comando("git status")), false);
  // Una salida de solo espacios tampoco es algo que ver.
  assert.equal(desplegable(comando("git status", { detalle: salida("  \n") })), false);
  // Al reabrir la tarea la salida no vuelve del disco: la fila queda sin flecha.
  assert.equal(desplegable(comando("cd /repo && git log --oneline -3")), false);
});

test("un comando con salida o carpeta se despliega", () => {
  assert.equal(desplegable(comando("npm -v", { detalle: salida("11.6.2\n") })), true);
  assert.equal(desplegable(comando("ls", { detalle: salida("", "/repo") })), true);
});

test("el comando real completo va en el title del renglón", () => {
  assert.equal(
    tituloDeFila(comando(`/bin/bash -lc 'cd /repo && git log --oneline -3'`)),
    "cd /repo && git log --oneline -3",
  );
  assert.equal(tituloDeFila(comando(`"$DANIL_CLI" task show --task x --json`)), `"$DANIL_CLI" task show --task x --json`);
  // Fuera de los comandos no hay title: el renglón ya dice todo.
  assert.equal(tituloDeFila({ clase: "leer", pasos: [pasoDe("Read", "/a/b.ts")] }), undefined);
});

test("cada llamada MCP va en su fila, con mcpApp o solo por su nombre", async () => {
  const { agrupar } = await import("../../src/lib/steps.ts");
  const servidores = ["github", "slack", "figma", "supabase", "linear", "acme"];
  const conApp = servidores.map((s) => pasoDe(`mcp__${s}__call`, null, { mcpApp: { server: s, tool: "call" } }));
  const soloNombre = servidores.map((s) => ({ ...pasoDe(`mcp__${s}__call`, null), mcpApp: undefined }));
  assert.equal(agrupar(conApp).length, 6);
  assert.equal(agrupar(soloNombre).length, 6);
  // Ni la de al lado se pega a una MCP, en ningún orden.
  assert.equal(agrupar([soloNombre[0], pasoDe("Agent", null), pasoDe("Agent", null)]).length, 2);
});

}

// Merged from step-command.test.ts
{
/**
 * **La fila enseña lo que el agente decidió hacer, no cómo se lanzó.**
 *
 * Medido sobre 14 sesiones de un proyecto —1.259 llamadas a herramientas en 65
 * turnos—: el **85 %** son `Bash`, y de esos el **52 %** empieza por
 * `cd "<ruta absoluta>" && `. Ese prefijo mide 137 caracteres de mediana, es
 * idéntico en todas las filas de la misma tarea —así que no distingue ninguna—
 * y desplaza a la derecha lo único que sí.
 *
 * Se quita **al pintar y no al guardar**: el rastro es lo que el gate aprueba y
 * ahí el comando tiene que ser el que se ejecutó de verdad.
 */

test("la salida ANSI conserva color y descarta controles de terminal", () => {
  assert.deepEqual(segmentosAnsi("\x1b[31mfalló\x1b[0m\x1b[2J listo"), [
    { text: "falló", color: "red", bold: false, dim: false },
    { text: " listo", color: "default", bold: false, dim: false },
  ]);
});

test("un color extendido se lee como un grupo y no como instrucciones sueltas", () => {
  assert.deepEqual(segmentosAnsi("\x1b[38;2;34;139;34mverde\x1b[0m"), [
    { text: "verde", color: "default", bold: false, dim: false },
  ]);
  assert.deepEqual(segmentosAnsi("\x1b[38;5;2mverde\x1b[0m"), [
    { text: "verde", color: "green", bold: false, dim: false },
  ]);
  assert.deepEqual(segmentosAnsi("\x1b[48;2;1;2;3mfondo\x1b[0m"), [
    { text: "fondo", color: "default", bold: false, dim: false },
  ]);
  assert.deepEqual(segmentosAnsi("\x1b[38;2;1;2;3;1mnegrita\x1b[0m"), [
    { text: "negrita", color: "default", bold: true, dim: false },
  ]);
});

test("la fila de un comando terminado de un CLI conocido lleva su marca; la agrupada y la que corre no", () => {
  const hecho = (objetivo: string) => pasoDe("Bash", objetivo, { ok: true });
  const [danil] = agrupar([hecho('"$DANIL_CLI" task list --json')]);
  assert.equal(comandoDeFila(danil!)?.mark, "danil");
  // El renglón lee `danil …`; el cuerpo desplegado es el comando real.
  assert.equal(resumen(danil!).sujeto, "danil task list --json");
  assert.equal(comando(danil!.pasos[0]!.objetivo!), '"$DANIL_CLI" task list --json');
  assert.equal(resumen(danil!).origen, undefined);

  assert.equal(comandoDeFila(agrupar([hecho("gh pr list")])[0]!)?.mark, "github");
  assert.equal(comandoDeFila(agrupar([hecho("ls -la")])[0]!), null);

  // Hoy dos comandos no se juntan; si una fila llegara a llevar varios, no lleva marca.
  assert.equal(comandoDeFila({ clase: "ejecutar", pasos: [hecho("gh pr list"), hecho("gh pr view 1")] }), null);

  const corriendo = agrupar([pasoDe("Bash", "gh pr list", { corriendo: true })]);
  assert.equal(comandoDeFila(corriendo[0]!), null);
});
}
