/**
 * Pruebas unitarias de metadatos del pie de mensaje y envío optimista
 * (`src/lib/messageMeta.ts` y preservación en `src/lib/steps.ts`).
 *
 *   node --test apps/mobile/scripts/message-meta.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Turn } from "@terminus/protocol";
import {
  formatReplyModel,
  formatTurnTimestamp,
  messageProviderMeta,
  shouldShowOptimisticUser,
} from "../src/lib/messageMeta.ts";
import { linesOfTurn, workRuns } from "../src/lib/steps.ts";

const LABELS = {
  credits: "Créditos Danil",
  router: "Modelos gratuitos",
  free: "Modelos gratuitos",
};

test("formatTurnTimestamp omite el año en el año actual y lo incluye en otro año", () => {
  const now = new Date(2026, 10, 29, 15, 0, 0);
  const sameYear = new Date(2026, 10, 29, 12, 17, 0).getTime();
  const prevYear = new Date(2025, 7, 27, 11, 12, 0).getTime();

  const currentText = formatTurnTimestamp(sameYear, "es-ES", now);
  const olderText = formatTurnTimestamp(prevYear, "es-ES", now);

  assert.ok(currentText && currentText.includes("29") && !currentText.includes("2026"), `actual: ${currentText}`);
  assert.ok(olderText && olderText.includes("2025"), `anterior: ${olderText}`);
  assert.equal(formatTurnTimestamp(undefined, "es-ES", now), null);
  assert.equal(formatTurnTimestamp(0, "es-ES", now), null);
  assert.equal(formatTurnTimestamp(Number.NaN, "es-ES", now), null);
});

test("formatReplyModel formatea ids de Claude con versión y servicios de Danil", () => {
  assert.equal(formatReplyModel("claude-opus-4-6-20260514", LABELS), "Claude Opus 4.6");
  assert.equal(formatReplyModel("claude-sonnet-4-5", LABELS), "Claude Sonnet 4.5");
  assert.equal(formatReplyModel("claude-opus-4-6[1m]", LABELS), "Claude Opus 4.6");
  assert.equal(formatReplyModel("danil-free/reflection/beam-free", LABELS), "Modelos gratuitos");
  assert.equal(formatReplyModel("gpt-5.4", LABELS), "gpt-5.4");
});

test("messageProviderMeta prioriza authorProvider sobre sessionProvider y respeta modelos de Danil", () => {
  const claude = messageProviderMeta({
    authorProvider: "claude",
    sessionProvider: "codex",
    vendor: "Anthropic",
    model: "claude-opus-4-6",
    labels: LABELS,
  });
  assert.equal(claude.mark, "claude");
  assert.equal(claude.modelText, "Claude Opus 4.6");
  assert.equal(claude.vendorLabel, "Anthropic");

  const fallback = messageProviderMeta({
    sessionProvider: "antigravity",
    model: null,
    labels: LABELS,
  });
  assert.equal(fallback.mark, "antigravity");
  assert.equal(fallback.modelText, null);
  assert.equal(fallback.vendorLabel, "antigravity");

  const free = messageProviderMeta({
    authorProvider: "opencode",
    model: "danil-free/reflection/beam-free",
    labels: LABELS,
  });
  assert.equal(free.mark, "danil");
  assert.equal(free.modelText, "Modelos gratuitos");
  assert.equal(free.vendorLabel, "Modelos gratuitos");
});

test("linesOfTurn y workRuns conservan turnId, at, authorProvider, provider y heredan modelo del lanzamiento", () => {
  const userTurn: Turn = {
    id: "u1",
    role: "user",
    text: "Hola desde mobile",
    at: 1795889819000,
    reported_model: "claude-sonnet-4-5",
    model_vendor: "Anthropic",
  };
  const agentTurn: Turn = {
    id: "a1",
    role: "agent",
    text: "¡Hola! ¿En qué te ayudo?",
    at: 1795889846000,
    author: { kind: "claude" },
  };
  const thread = workRuns([userTurn, agentTurn], [], false);
  const messages = thread.lines.filter((line) => line.kind === "message");
  assert.equal(messages.length, 2);
  assert.equal(messages[0].turnId, "u1");
  assert.equal(messages[0].at, 1795889819000);
  assert.equal(messages[1].turnId, "a1");
  assert.equal(messages[1].at, 1795889846000);
  assert.equal(messages[1].authorProvider, "claude");
  assert.equal(messages[1].provider, "Anthropic");
  assert.equal(messages[1].model, "claude-sonnet-4-5");

  // Un turno sin metadatos opcionales no agrega claves undefined.
  const bare = linesOfTurn({ role: "agent", text: "ok" }, "0", []);
  assert.equal("at" in bare[0], false);
  assert.equal("model" in bare[0], false);
  assert.equal("provider" in bare[0], false);
});

test("shouldShowOptimisticUser oculta el globo al llegar el turno real, incluso con mensajes repetidos", () => {
  const initial: Turn[] = [
    { id: "u1", role: "user", text: "Hola" },
    { id: "a1", role: "agent", text: "¡Hola!" },
  ];
  const pending = {
    id: "send-2",
    prompt: "Hola",
    startedAt: 1000,
    baselineCount: initial.length,
    lastTurnId: "a1",
    acked: false,
  };

  // Aunque ya existía un "Hola" anterior (u1), después del ancla a1 todavía no llega el nuevo turno.
  assert.equal(shouldShowOptimisticUser(pending, initial), true);

  // En cuanto llega u2 tras a1, el globo optimista se oculta para evitar duplicados.
  const updated: Turn[] = [...initial, { id: "u2", role: "user", text: "Hola" }];
  assert.equal(shouldShowOptimisticUser(pending, updated), false);

  // Sin ancla (conversación vacía): desaparece al aparecer tras baselineCount.
  const firstPending = {
    id: "send-1",
    prompt: "Primer mensaje",
    startedAt: 1000,
    baselineCount: 0,
    lastTurnId: null,
    acked: false,
  };
  assert.equal(shouldShowOptimisticUser(firstPending, []), true);
  assert.equal(shouldShowOptimisticUser(firstPending, [{ role: "user", text: "Primer mensaje" }]), false);
});
