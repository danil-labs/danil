/** Las tarjetas MCP de la bienvenida: ningún inicio de sesión se queda «conectando» ni acaba callado. */
import assert from "node:assert/strict";
import test, { mock } from "node:test";
import "../helpers/catalog.ts";
import { setMachineRoute } from "../../../../packages/engine-client/src/client.ts";
import { MCP_LOGIN_WAIT_MS } from "../../../../packages/engine-client/src/mcpLoginWaits.ts";
import { INTEGRACIONES } from "../../../../packages/features/onboarding/src/model/tool-cards.ts";
import { createMcpConnector } from "../../../../packages/features/onboarding/src/queries/integrations-mcp.ts";

mock.timers.enable({ apis: ["setTimeout"] });
const card = INTEGRACIONES().find((i) => i.id === "notion")!;

function harness(login: () => unknown = () => null) {
  const calls: string[] = [];
  const estados: Record<string, { k: string }> = { notion: { k: "libre" } };
  const errores: Record<string, string | null> = {};
  setMachineRoute(async (command) => (calls.push(command), command === "mcp_login" ? login() : null));
  const estado = {
    agenteDeSesion: () => ({ id: "claude" }),
    conocido: () => ({ id: "notion", pide_sesion: true }),
    estados,
    guardado: () => ({ k: "libre" }),
    integraciones: () => [card],
    setErrores: (id: string, e: string | null) => void (errores[id] = e),
    setEstados: (id: string, e: { k: string }) => void (estados[id] = e),
  } as unknown as Parameters<typeof createMcpConnector>[0];
  const mcp = createMcpConnector(estado, { cerrada: () => false, cargar: async () => {}, explicar: String });
  const ends = (ok: boolean) => mcp.termino({ provider: "claude", server: "notion", ok });
  return { calls, ends, errores, estados, mcp };
}

test("si nadie contesta, la tarjeta se libera y dice por qué", async () => {
  const h = harness();
  await h.mcp.conectar(card);
  h.mcp.termino(null);
  assert.equal(h.estados.notion.k, "conectando", "un aviso ajeno no la suelta");
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  assert.equal(h.estados.notion.k, "libre");
  assert.match(h.errores.notion ?? "", /^Notion no ha respondido/);
  h.ends(true);
  assert.equal(h.errores.notion, null, "si al final entró, el error se quita");
});

test("si el motor dice que no, la tarjeta lo dice; si dice que sí, no hay error", async () => {
  const h = harness();
  await h.mcp.conectar(card);
  h.ends(false);
  assert.equal(h.errores.notion, "No se completó el inicio de sesión en Notion. Vuelve a intentarlo.");
  h.errores.notion = null;
  await h.mcp.conectar(card);
  h.ends(true);
  assert.equal(h.estados.notion.k, "libre");
  assert.equal(h.errores.notion, null);
});

test("cancelada por la persona, no enseña un error después", async () => {
  const h = harness();
  await h.mcp.conectar(card);
  h.mcp.cancelar(card);
  h.ends(false);
  mock.timers.tick(MCP_LOGIN_WAIT_MS);
  assert.equal(h.errores.notion, undefined);
  assert.deepEqual(h.calls, ["connect_known_mcp", "mcp_login", "disconnect_known_mcp"]);
});

test("cancelar y volver a conectar: el fallo del primero no toca al segundo", async () => {
  const fails: ((e: unknown) => void)[] = [];
  const h = harness(() => new Promise((_, reject) => fails.push(reject)));
  const first = h.mcp.conectar(card);
  await new Promise(setImmediate);
  h.mcp.cancelar(card);
  void h.mcp.conectar(card);
  await new Promise(setImmediate);
  fails[0](new Error("late"));
  await first;
  assert.equal(h.estados.notion.k, "conectando");
  assert.equal(h.errores.notion, undefined);
  h.ends(false);
  assert.equal(h.errores.notion, "No se completó el inicio de sesión en Notion. Vuelve a intentarlo.");
});
