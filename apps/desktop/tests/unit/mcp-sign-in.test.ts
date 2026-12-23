/** El botón «Iniciar sesión» de un servidor MCP: todo intento acaba en sesión o en un motivo a la vista, también en la web. */
import assert from "node:assert/strict";
import test, { beforeEach, mock } from "node:test";
import "../helpers/catalog.ts";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { MCP_LOGIN_WAIT_MS } from "../../../../packages/engine-client/src/mcpLoginWaits.ts";
import {
  mcpPendingSignIn,
  mcpSignIn,
  mcpSignInFailures,
  mcpSignInState,
  noteMcpLoginEnded,
  noteMcpLoginUrl,
  noteMcpSignIn,
  openMcpLogin,
  setMcpSignInSession,
} from "../../../../packages/features/settings/src/queries/mcp-sign-in.ts";
import { type BrowserHost, createWebTransport } from "../../../../packages/session/src/transport.ts";
import { prosa } from "../../../../packages/ui/src/lib/prose.ts";

const says = () => mcpSignInFailures().map((f) => prosa(f.what));
const NO_ANSWER =
  "crm no ha respondido. Si la página de autorización sigue abierta, todavía puedes terminar ahí. Si el agente trabaja en otra computadora, este inicio de sesión no puede completarse.";
const NOT_COMPLETED = "No se completó el inicio de sesión en crm. Vuelve a intentarlo.";

let calls: string[] = [];
let opened: string[] = [];
let login: () => Promise<unknown>;
let openUrl: (url: string) => void;
let task = 0;

// El mismo camino que Danil Web: lo de la ventana lo contesta el navegador, lo demás va a la máquina.
const web = createWebTransport(
  { handle: async (command) => (calls.push(command), command === "mcp_login" ? login() : null) },
  "0.0.0",
  { openUrl: (url: string) => openUrl(url) } as BrowserHost,
);
setMachineRoute((command, args) => web.handle(command, args as Record<string, unknown>));

mock.timers.enable({ apis: ["setTimeout"] });
beforeEach(() => {
  calls = [];
  opened = [];
  login = async () => null;
  openUrl = (url) => void opened.push(url);
  // Lo que dejó sin contestar la prueba anterior se cierra con un «sí».
  noteMcpLoginEnded({ provider: "", server: "crm", ok: true });
  asksFor(`agent-${++task}`);
});
const agent = () => `agent-${task}`;
function asksFor(provider: string) {
  noteMcpSignIn(`task-${task}`, JSON.stringify({ provider, servers: [{ name: "crm", source: "" }] }));
  setMcpSignInSession(`task-${task}`);
}
const ends = (ok: boolean, server = "crm") => noteMcpLoginEnded({ provider: agent(), server, ok });

test("si nadie contesta, lo dice y deja volver a intentar", async () => {
  await mcpSignIn("crm");
  assert.equal(mcpSignInState("crm"), "waiting");
  assert.deepEqual(says(), []);
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  assert.equal(mcpSignInState("crm"), "retry");
  assert.deepEqual(says(), [NO_ANSWER]);
});

test("si el motor dice que no, lo dice", async () => {
  await mcpSignIn("crm");
  ends(false);
  assert.equal(mcpSignInState("crm"), "retry");
  assert.deepEqual(says(), [NOT_COMPLETED]);
});

test("sin agente en el aviso de la tarea, lo dice y no llama al motor", async () => {
  asksFor("");
  await mcpSignIn("crm");
  assert.deepEqual(says(), ["No sé con qué agente iniciar sesión en crm. Envía un mensaje en la tarea y vuelve a intentarlo."]);
  assert.deepEqual(calls, []);
});

test("si no arranca, dice el motivo del motor", async () => {
  login = () => Promise.reject({ what: { clave: "mcp.error.oauth_discovery", datos: { service: "crm" } }, detail: "" });
  await mcpSignIn("crm");
  assert.equal(mcpSignInState("crm"), "retry");
  assert.equal(says().length, 1);
  assert.match(says()[0], /^No pude averiguar cómo autorizar/);
});

test("en la web, el segundo clic abre la página; si abrirla falla, lo dice", async () => {
  await mcpSignIn("crm");
  await openMcpLogin("crm");
  assert.deepEqual(opened, [], "todavía no hay página");
  noteMcpLoginUrl("https://auth.ejemplo.com/authorize");
  await openMcpLogin("crm");
  assert.deepEqual(opened, ["https://auth.ejemplo.com/authorize"]);
  assert.equal(mcpSignInState("crm"), "waiting");
  openUrl = () => {
    throw new Error("blocked");
  };
  await openMcpLogin("crm");
  assert.equal(mcpSignInState("crm"), "retry");
  assert.equal(says().length, 1);
  });

test("un aviso que no es de este inicio de sesión no corta la espera", async () => {
  await mcpSignIn("crm");
  noteMcpLoginEnded(null);
  ends(false, "otro");
  assert.equal(mcpSignInState("crm"), "waiting");
});

test("el «no» del intento anterior no cierra el que está en curso", async () => {
  await mcpSignIn("crm");
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  await mcpSignIn("crm");
  assert.deepEqual(says(), [], "al reintentar se quita el motivo viejo");
  ends(false);
  assert.equal(mcpSignInState("crm"), "waiting");
  ends(false);
  assert.deepEqual(says(), [NOT_COMPLETED]);
});

test("si contesta que sí, aunque sea tarde, deja de pedirla", async () => {
  await mcpSignIn("crm");
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  ends(true);
  assert.deepEqual(mcpPendingSignIn(), []);
  assert.deepEqual(says(), []);
});

test("si la orden falla después de vencer, el siguiente «no» sí se dice", async () => {
  let fail = (_: unknown) => {};
  login = () => new Promise((_, reject) => (fail = reject));
  const first = mcpSignIn("crm");
  await Promise.resolve();
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  fail(new Error("late"));
  await first;
  login = async () => null;
  await mcpSignIn("crm");
  ends(false);
  assert.deepEqual(says(), [NOT_COMPLETED]);
});

test("dos tareas piden el mismo servidor: el «no» del reemplazado no se enseña, y el motivo sale en las dos", async () => {
  await mcpSignIn("crm");
  const first = `task-${task}`;
  asksFor(`agent-${++task}`);
  await mcpSignIn("crm");
  ends(false);
  assert.equal(mcpSignInState("crm"), "waiting");
  setMcpSignInSession(first);
  assert.equal(mcpSignInState("crm"), "waiting");
  ends(false);
  assert.deepEqual(says(), [NOT_COMPLETED]);
});

test("cada servidor abre su propia página", async () => {
  noteMcpSignIn(`task-${task}`, JSON.stringify({ provider: agent(), servers: [{ name: "crm", source: "" }, { name: "wiki", source: "" }] }));
  await mcpSignIn("crm");
  noteMcpLoginUrl("https://crm.ejemplo.com/authorize");
  await mcpSignIn("wiki");
  noteMcpLoginUrl("https://wiki.ejemplo.com/authorize");
  await openMcpLogin("crm");
  assert.deepEqual(opened, []);
  await openMcpLogin("wiki");
  assert.deepEqual(opened, ["https://wiki.ejemplo.com/authorize"]);
  ends(true, "wiki");
});

test("si la orden de la segunda tarea falla, la primera tampoco se queda esperando", async () => {
  await mcpSignIn("crm");
  const first = `task-${task}`;
  asksFor(`agent-${++task}`);
  login = () => Promise.reject({ what: { clave: "mcp.error.login_start" }, detail: "" });
  await mcpSignIn("crm");
  assert.deepEqual(says(), ["No pude iniciar el inicio de sesión."]);
  setMcpSignInSession(first);
  assert.deepEqual(says(), ["No pude iniciar el inicio de sesión."]);
});
