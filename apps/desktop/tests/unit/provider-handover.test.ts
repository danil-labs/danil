import assert from "node:assert/strict";
import test from "node:test";

import {
  agentSwitchBlocked,
  handOverReason,
  handoverInForce,
  handoverMatches,
  handoverProviderLabel,
  MACHINE_UNANNOUNCED,
  shellCli,
  type HandoverGate,
  type HandoverState,
} from "../../../../packages/features/chat/src/model/handover.ts";
import { sendWithHandover } from "../../../../packages/features/chat/src/queries/handoverSend.ts";

const estado = (over: Partial<HandoverState> = {}): HandoverState => ({
  can: true,
  blocked: null,
  provider: "claude",
  ...over,
});

const tarea = (over: Partial<HandoverGate> = {}): HandoverGate => ({
  session: "t1",
  running: false,
  announced: true,
  state: estado(),
  ...over,
});

test("el motivo de motor viejo sale del anuncio y nunca de can === false", () => {
  assert.equal(
    handOverReason(tarea({ announced: false, state: estado({ can: false }) })),
    MACHINE_UNANNOUNCED,
  );
  assert.equal(
    handOverReason(tarea({ announced: true, state: estado({ can: false }) })),
    "chat.handover.unsupported",
  );
});

test("mientras corre, la razón permanente gana a la espera del turno", () => {
  assert.equal(
    handOverReason(tarea({ running: true, state: estado({ can: false, blocked: "chat.handover.adopted" }) })),
    "chat.handover.adopted",
  );
  assert.equal(handOverReason(tarea({ running: true })), "chat.handover.busy");
});

test("no hay consentimiento cuando el CLI no cambia, el mensaje no es del nuevo o es un `!`", async () => {
  type Caso = { pending: string | null; current: string | null; provider: string; command: boolean; session: string | null };
  const casos: { caso: Caso; settled: boolean }[] = [
    { caso: { pending: "claude", current: "claude", provider: "claude", command: false, session: "t1" }, settled: true },
    { caso: { pending: "codex", current: "claude", provider: "claude", command: false, session: "t1" }, settled: false },
    { caso: { pending: "codex", current: "claude", provider: "codex", command: true, session: "t1" }, settled: false },
    { caso: { pending: "codex", current: "claude", provider: "codex", command: false, session: null }, settled: false },
    { caso: { pending: null, current: "claude", provider: "codex", command: false, session: "t1" }, settled: false },
  ];
  for (const { caso, settled } of casos) {
    let pidio = false;
    const salida = await sendWithHandover({
      ...caso,
      setProvider: async () => {
        pidio = true;
      },
      send: async () => "turno",
    });
    assert.equal(pidio, false, JSON.stringify(caso));
    assert.equal(salida.handedOver, false, JSON.stringify(caso));
    assert.equal(salida.settled, settled, JSON.stringify(caso));
  }
});

test("un chat de agente no se bloquea en el selector; un encargado sí", () => {
  assert.equal(agentSwitchBlocked({ ...tarea(), agentChat: true }), null);
  assert.equal(agentSwitchBlocked({ ...tarea({ handler: true }), agentChat: false }), "chat.handover.handler");
  assert.equal(
    agentSwitchBlocked({
      ...tarea({ state: estado({ can: false, blocked: "chat.handover.handler" }) }),
      agentChat: true,
    }),
    null,
  );
});

test("un pendiente cuyo `from` ya no es el CLI de la sesión caduca", () => {
  const pendiente = { from: "claude", to: "codex" };
  assert.deepEqual(handoverInForce(pendiente, "claude"), pendiente);
  assert.equal(handoverInForce(pendiente, "opencode"), null);
  assert.deepEqual(handoverInForce(pendiente, null), pendiente);
  assert.equal(handoverInForce(null, "claude"), null);
});

test("la confirmación solo se aplica a la tarea y al borrador que están delante", () => {
  const pedido = { sesion: "t1", clave: "t1" };
  assert.equal(handoverMatches(pedido, "t1", "t1"), true);
  assert.equal(handoverMatches(pedido, "t2", "t1"), false);
  assert.equal(handoverMatches(pedido, "t1", "borrador:p:agent:x"), false);
  assert.equal(handoverMatches(null, "t1", "t1"), false);
});

test("un `!` corre con el CLI de la sesión, no con el traspaso pendiente", () => {
  assert.equal(shellCli("codex", "claude"), "codex");
  assert.equal(shellCli(null, "claude"), "claude");
  assert.equal(shellCli(undefined, "claude"), "claude");
});

test("la confirmación de traspaso nombra Danil Credits en lugar de OpenCode al cambiar hacia o desde Danil Credits", () => {
  const agents = [
    { id: "antigravity", label: "Antigravity" },
    { id: "opencode", label: "OpenCode" },
  ];
  assert.equal(handoverProviderLabel("antigravity", "gemini-4-neon", agents, "Danil Credits"), "Antigravity");
  assert.equal(handoverProviderLabel("opencode", "danil-credits/danil/equilibrado", agents, "Danil Credits"), "Danil Credits");
  assert.equal(handoverProviderLabel("opencode", "danil-credits/danil/ligero", agents, "Danil Credits"), "Danil Credits");
  assert.equal(handoverProviderLabel("opencode", "opencode-go/kimi", agents, "Danil Credits"), "OpenCode");
  assert.equal(handoverProviderLabel("opencode", null, agents, "Danil Credits"), "OpenCode");
});
