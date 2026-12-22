/**
 * El Navegador del panel: su barra no lleva insignia ni botón de apagar, el cierre por inactividad se
 * reabre solo y un cierre inesperado conserva el aviso con «Abrir navegador».
 */
import assert from "node:assert/strict";
import { sleep } from "../../tests/helpers/jsdom-app.mjs";
import { WITH_TASK, boot } from "../../tests/helpers/mount-guard.mjs";

const PAGE = "https://example.com/a";
let live = null;
let sessions = 0;
const opened = [];
const sizeOf = ({ width, height }) => ({ width, height });
const app = await boot("listo", "browser", {
  ...WITH_TASK,
  tree_changes: { files: [], diff: "" },
  browser_status: () => live,
  browser_open: (args) => {
    opened.push(args.url);
    live = { session_id: `brw_${++sessions}`, url: args.url, title: "", ...sizeOf(args), agent_connected: false, controller: "person" };
    return live;
  },
  browser_resize: true,
  browser_navigate: ({ url }) => (live = { ...live, url }),
});
const doc = app.w.document;
const screen = () => doc.querySelector('[data-core-screen="browser"]');
const button = (label) => [...screen().querySelectorAll("button")].find((el) => el.textContent.trim() === label);
const emit = async (payload) => { app.emit("browser", { session_id: live?.session_id, workspace: "w", ...payload }); await sleep(60); };
const close = async () => { const session_id = live.session_id; live = null; await emit({ kind: "closed", session_id }); };
const realNow = Date.now;
const after = (ms) => { Date.now = () => realNow() + ms; };
const setVisible = (value) => {
  Object.defineProperty(doc, "visibilityState", { value, configurable: true });
  doc.dispatchEvent(new app.w.Event("visibilitychange"));
};

doc.querySelector('[data-sesion="s1"]').click();
await sleep(150);
doc.querySelector('[aria-label="Panel de la tarea"]').click();
await sleep(300);
doc.querySelector('[data-task-tool-launcher] [data-launch-tool="browser"]').click();
await sleep(500);
assert.ok(screen(), "el lanzador abre el Navegador");
assert.equal(opened.length, 1, "y el Navegador abre su sesión");
assert.equal(screen().textContent.includes("Sesión compartida"), false, "la barra no lleva la insignia");
assert.equal(screen().querySelector('[aria-label="Cerrar navegador"]'), null, "ni el botón de apagar");

// El agente al mando: su barra sigue, con tomar el control, detener y la aprobación de sitios sensibles.
await emit({ kind: "state", url: PAGE, agent_connected: true, controller: "agent" });
assert.ok(button("Tomar el control") && button("Detener al agente"), "la barra del agente se conserva");
await emit({ kind: "approval_needed", domain: "banco.example" });
assert.ok(button("Permitir en este sitio") && button("No permitir"), "y la aprobación de sitios sensibles");
await emit({ kind: "state", url: PAGE, agent_connected: true, controller: "person" });
assert.ok(button("Devolver al agente"), "con el control tomado se puede devolver");
await emit({ kind: "state", url: PAGE, agent_connected: false, controller: "person" });

// Cierre inesperado: aviso con acción, y nada se reabre por su cuenta.
await close();
assert.ok(button("Abrir navegador"), "un cierre inesperado avisa y ofrece abrirlo");
setVisible("hidden"); setVisible("visible");
await sleep(60);
assert.equal(opened.length, 1, "volver no reabre lo que se cayó");
button("Abrir navegador").click();
await sleep(100);
assert.deepEqual(opened.slice(1), [PAGE], "«Abrir navegador» vuelve a la página donde iba");

// Cierre por inactividad con la pestaña oculta: se reabre al volver.
setVisible("hidden");
after(301_000);
await close();
assert.equal(opened.length, 2, "oculto, el navegador sigue descansando");
assert.equal(button("Abrir navegador"), undefined, "sin pantalla de sesión cerrada");
setVisible("visible");
await sleep(100);
assert.deepEqual(opened.slice(2), [PAGE], "al volver se reabre solo, en su página");

// Cierre por inactividad a la vista: se reabre en cuanto la persona vuelve a él.
after(700_000);
await close();
assert.equal(opened.length, 3, "a la vista tampoco se reabre en bucle");
screen().dispatchEvent(new app.w.MouseEvent("pointermove", { bubbles: true }));
await sleep(100);
assert.equal(opened.length, 4, "mover el puntero sobre él lo reabre");

// El evento de cierre se perdió (máquina dormida): volver comprueba la sesión y la reabre.
setVisible("hidden");
live = null;
setVisible("visible");
await sleep(100);
assert.equal(opened.length, 5, "volver a una sesión que ya no existe la reabre");
Date.now = realNow;

assert.deepEqual(app.failures, []);
console.log("mount-browser: ok");
process.exit(0);
