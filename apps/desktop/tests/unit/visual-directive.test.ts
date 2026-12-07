import assert from "node:assert/strict";
import test from "node:test";

import { MAX_CHAT_VISUALS, splitChatVisuals } from "../../../../packages/features/chat/src/model/visualDirective.ts";

test("una directiva sigue siendo texto dentro de código, citas, listas o código en línea", () => {
  const directive = '::terminus-visual{file="chart-a.html"}';
  for (const text of [
    `\`\`\`text\n${directive}`,
    `~~~~text\n${directive}`,
    `> Mira:\n${directive}`,
    `- Mira:\n${directive}`,
    `    ${directive}`,
    `Mira \`código\n${directive}\ncierre\``,
    `Mira \`\`doble\n${directive}\ncierre\`\``,
  ]) assert.deepEqual(splitChatVisuals(text, true), [{ kind: "markdown", markdown: text }]);
  // Tras cerrar un bloque de código, cita o lista con línea en blanco, la directiva sí es válida.
  for (const text of [
    `\`\`\`text\ncode\n\`\`\`\n\n${directive}`,
    `> cita\n\n${directive}`,
    `- item\n\n${directive}`,
    `# Título con \`comilla\n${directive}\n\``,
    `Texto con \`comilla sin cerrar\n${directive}`,
  ]) {
    assert.equal(splitChatVisuals(text, false).filter((p) => p.kind === "visual").length, 1, text);
  }
});

test("el límite de visuales incluye la última directiva durante el streaming", () => {
  const directives = Array.from({ length: MAX_CHAT_VISUALS + 1 }, (_, i) =>
    `::terminus-visual{file="chart-${i}.html"}`);
  const atLimit = splitChatVisuals(directives.slice(0, MAX_CHAT_VISUALS).join("\n\n"), true);
  assert.equal(atLimit.filter((part) => part.kind === "visual").length, MAX_CHAT_VISUALS);
  const overLimit = splitChatVisuals(directives.join("\n\n"), true);
  assert.equal(overLimit.filter((part) => part.kind === "visual").length, MAX_CHAT_VISUALS);
  assert.ok(overLimit.some((part) => part.kind === "markdown" && part.markdown.includes(directives[MAX_CHAT_VISUALS])));
});
