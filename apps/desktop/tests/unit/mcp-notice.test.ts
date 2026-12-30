import assert from "node:assert/strict";
import test from "node:test";
import { MCP_NOTICES, mcpNoticeAt } from "../../../../packages/ui/src/lib/chat/mcpNotice.ts";
import { transcriptEvent } from "../../../../packages/features/chat/src/model/transcript-events.ts";
import { createChatBlocksCache } from "../../../../packages/features/chat/src/model/chatBlocksCache.ts";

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
  assert.deepEqual(mcpNoticeAt(messages, 1), { notice: header.text, names: identities });
  assert.deepEqual(mcpNoticeAt(messages, 1), { notice: header.text, names: identities });
  assert.equal(mcpNoticeAt(messages, 2), null);
  assert.equal(mcpNoticeAt(messages, 3), null);
  assert.equal(JSON.stringify(messages), before);
});

test("JSON inválido o de otro tipo no identifica la siguiente fila como lista de nombres", () => {
  for (const text of ["respuesta normal", "[", '"qa"', "null", "{}", '["qa",42]', '[{"name":"qa"}]']) {
    const next = names(text);
    assert.deepEqual(mcpNoticeAt([header, next], 0), { notice: header.text, names: null });
    assert.equal(next.text, text);
  }
  assert.deepEqual(mcpNoticeAt([header], 0), { notice: header.text, names: null });
});

test("una variable reservada tiene su propia frase, con servidor y variable", () => {
  const reserved = { ...header, text: "chat.notice.mcp_reserved_env" };
  const listed = ["acme: DANIL_MCP_KEY"];
  assert.deepEqual(mcpNoticeAt([reserved, names(JSON.stringify(listed))], 0), { notice: reserved.text, names: listed });
  assert.equal(mcpNoticeAt([{ ...header, text: "chat.notice.otro" }, names("[]")], 0), null);
});

test("el chat pinta cada aviso con su frase y su lista, sin la fila cruda", () => {
  // Como llega en vivo: evento a evento, igual que lo guardado.
  const saved = MCP_NOTICES.flatMap((text) => [{ ...header, text }, names('["acme"]')]);
  const msgs = saved.reduce<never[]>((all, { text, meta }) =>
    transcriptEvent(all, { kind: "notice", text, meta } as never, { author: null }) as never[], []);
  assert.deepEqual(msgs, saved);
  const blocks = createChatBlocksCache().build({
    msgs, activities: [], activityOwners: new Map(), busy: false, hasHandoff: false,
    mcpNoticeLabels: { "chat.notice.free_router_mcp_unavailable": "gratis", "chat.notice.mcp_reserved_env": "reservada" },
    helpers: { isInterruption: () => false, systemStep: () => null },
  } as never, undefined);
  assert.deepEqual(blocks.map((block) => ("msg" in block ? block.msg.text : undefined)), ['gratis\n"acme"', 'reservada\n"acme"']);
});

test("al abrir una tarea en marcha, lo guardado y lo vivo pintan un solo aviso por turno", () => {
  const reserved = { ...header, text: "chat.notice.mcp_reserved_env" };
  const user = { role: "user", text: "sigue" };
  const texts = (msgs: unknown[]) => createChatBlocksCache().build({
    msgs, activities: [], activityOwners: new Map(), busy: false, hasHandoff: false,
    mcpNoticeLabels: { "chat.notice.free_router_mcp_unavailable": "gratis", "chat.notice.mcp_reserved_env": "reservada" },
    helpers: { isInterruption: () => false, systemStep: () => null },
  } as never, undefined).flatMap((block) => ("msg" in block && block.msg.role === "system" ? [block.msg.text] : []));
  const saved = [user, reserved, names('["acme"]')];
  assert.deepEqual(texts([...saved, { ...reserved }]), ['reservada\n"acme"']);
  assert.deepEqual(texts([...saved, { ...reserved }, names('["acme"]')]), ['reservada\n"acme"']);
  // Otra lista, otro motivo u otro turno sí son avisos nuevos.
  assert.equal(texts([...saved, { ...reserved }, names('["otro"]')]).length, 2);
  assert.equal(texts([...saved, { ...header }, names('["acme"]')]).length, 2);
  assert.equal(texts([...saved, ...saved]).length, 2);
});
