import assert from "node:assert/strict";
import { test } from "node:test";
import { scanRepo, scanSource } from "./check-no-hardcoded-models.mjs";

test("detecta modelos escritos a mano en código fuente del front", () => {
  const hits = scanSource(
    [
      `const a = "claude-opus-5-6";`,
      `const b = "claude-3-5-sonnet-20241022";`,
      `const c = "gpt-5.6";`,
      `const d = "o4-mini";`,
      `const e = "deepseek-v4";`,
      `const f = "kimi-k2";`,
      `const g = "glm-5";`,
      `const h = "danil-free/reflection/beam-free";`,
    ].join("\n"),
    "packages/ui/src/demo.ts",
  );
  assert.equal(hits.length, 8);
});

test("ignora comentarios y permite niveles de producto Danil", () => {
  const hits = scanSource(
    `// claude-opus-5-6 y gpt-5.6 en comentario\nconst tier = "danil-credits/danil/avanzado";\n`,
    "packages/ui/src/demo.ts",
  );
  assert.deepEqual(hits, []);
});

test("el repositorio del front no tiene modelos escritos a mano", () => {
  assert.deepEqual(scanRepo(), []);
});
