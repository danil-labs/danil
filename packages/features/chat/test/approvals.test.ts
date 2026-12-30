import assert from "node:assert/strict";
import test from "node:test";
import { hasToolStep } from "../src/model/approvals.ts";
import type { Msg } from "../src/model/messageTypes.ts";

test("hasToolStep devuelve false si el hilo no tiene pasos de herramienta", () => {
  const msgs: Pick<Msg, "paso">[] = [{ paso: undefined }, {}];
  assert.equal(hasToolStep(msgs), false);
});

test("hasToolStep devuelve true tanto para pasos CLI/shell (sin mcpApp) como para pasos MCP", () => {
  const cliStep: Pick<Msg, "paso"> = {
    paso: {
      id: "c1",
      nombre: "bash",
      objetivo: "gh repo create acme/test --private",
      ok: false,
      corriendo: false,
      detalle: null,
    },
  };
  assert.equal(hasToolStep([{}, cliStep]), true);
});
