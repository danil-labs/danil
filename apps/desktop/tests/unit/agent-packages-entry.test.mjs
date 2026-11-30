import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repo = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const feature = join(repo, "packages/features/settings");
const entry = join(feature, "src/agent-packages.ts");
/** `import … from "x"`, `export … from "x"`, `import "x"` e `import("x")`. */
const specifiers = (file) =>
  [...readFileSync(file, "utf8").matchAll(/(?:import|export)\s[^"';]*?from\s+["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\bimport\s+["']([^"']+)["']/g)].map((m) => m[1] ?? m[2] ?? m[3]);
/** El nombre del paquete de la feature (un alias no relativo también entraría). */
const FEATURE_NAME = JSON.parse(readFileSync(join(feature, "package.json"), "utf8")).name;

function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (/\.(ts|tsx)$/.test(name)) yield path;
  }
}

test("/m enters the settings feature only through its framework-free entry", () => {
  const offenders = [];
  for (const file of sources(join(repo, "apps/mobile/src"))) {
    for (const spec of specifiers(file)) {
      if (!spec.startsWith(".")) {
        if (spec === FEATURE_NAME || spec.startsWith(`${FEATURE_NAME}/`) || /features\/settings\b/.test(spec)) offenders.push(`${relative(repo, file)} → ${spec}`);
        continue;
      }
      const target = resolve(dirname(file), spec);
      if (target.startsWith(`${feature}/`) && target !== entry) offenders.push(`${relative(repo, file)} → ${relative(repo, target)}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the agent-packages entry and everything it imports load no framework, ui, components or host", () => {
  const seen = new Set();
  const queue = [entry];
  const banned = [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const spec of specifiers(file)) {
      if (!spec.startsWith(".")) {
        banned.push(`${relative(repo, file)} → ${spec}`);
        continue;
      }
      const target = resolve(dirname(file), spec);
      const path = existsSync(target) ? target : [".ts", ".tsx"].map((ext) => target + ext).find(existsSync);
      assert.ok(path, `${relative(repo, file)} imports a missing ${spec}`);
      if (/\/packages\/(ui|host|shell|session)\//.test(path) || /\/components\//.test(path) || path.endsWith(".tsx")) banned.push(`${relative(repo, file)} → ${relative(repo, path)}`);
      queue.push(path);
    }
  }
  assert.deepEqual(banned, []);
  assert.ok(seen.size >= 4, "the walk reached the model, queries, controller and platform client");
});
