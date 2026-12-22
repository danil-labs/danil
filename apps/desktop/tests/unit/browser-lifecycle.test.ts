import assert from "node:assert/strict";
import test from "node:test";

const { closedByIdle, reopenUrl } = await import("../../../../packages/features/browser/src/screens/browser-lifecycle.ts");

test("un cierre tras 5 min sin uso es descanso; con uso reciente o el agente conectado, no", () => {
  assert.equal(closedByIdle(0, 300_000, false), true);
  assert.equal(closedByIdle(0, 20_000, false), false);
  assert.equal(closedByIdle(0, 300_000, true), false);
});

test("se reabre en la página donde iba, solo si el motor puede abrirla", () => {
  assert.equal(reopenUrl("https://example.com/a", "https://danil.ai"), "https://example.com/a");
  assert.equal(reopenUrl("about:blank", "https://danil.ai"), "https://danil.ai");
  assert.equal(reopenUrl(undefined, "https://danil.ai"), "https://danil.ai");
});
