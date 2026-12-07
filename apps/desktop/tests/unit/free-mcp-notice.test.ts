import assert from "node:assert/strict";
import test from "node:test";
import { freeMcpNoticeAt } from "../../../../packages/features/chat/src/model/free-mcp-notice.ts";

const header = { role: "system", meta: "aviso", text: "chat.notice.free_router_mcp_unavailable" };
const names = (text: string) => ({ role: "system", meta: "aviso", text });

test("el aviso reconoce la pareja persistida sin modificar el historial", () => {
  const identities = ["qa-env", "qa\\u{3c}b\\u{3e}", "qa \\\"quoted\\\"", "qa\\u{a}line"];
  const messages = Object.freeze([
    Object.freeze({ role: "user", text: "synthetic prompt" }),
    Object.freeze({ ...header }),
    Object.freeze(names(JSON.stringify(identities))),
    Object.freeze({ role: "agent", text: "respuesta que debe conservarse" }),
  ]);
  const before = JSON.stringify(messages);
  assert.deepEqual(freeMcpNoticeAt(messages, 1), { names: identities });
  assert.deepEqual(freeMcpNoticeAt(messages, 1), { names: identities });
  assert.equal(freeMcpNoticeAt(messages, 2), null);
  assert.equal(freeMcpNoticeAt(messages, 3), null);
  assert.equal(JSON.stringify(messages), before);
});

test("JSON inválido o de otro tipo no identifica la siguiente fila como lista de nombres", () => {
  for (const text of ["respuesta normal", "[", '"qa"', "null", "{}", '["qa",42]', '[{"name":"qa"}]']) {
    const next = names(text);
    assert.deepEqual(freeMcpNoticeAt([header, next], 0), { names: null });
    assert.equal(next.text, text);
  }
  assert.deepEqual(freeMcpNoticeAt([header], 0), { names: null });
});

