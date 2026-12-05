/** Empaqueta un fixture `.ts`/`.tsx` con las condiciones del navegador y lo importa; `dispose` borra el paquete. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import solid from "vite-plugin-solid";

export async function bundleFixture(entry, { name = "fixture", jsx = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), `danil-${name}-`));
  await build({ configFile: false, logLevel: "silent", plugins: jsx ? [solid()] : [], resolve: { conditions: ["browser"] },
    build: { outDir: dir, target: "esnext", minify: false, lib: { entry, formats: ["es"], fileName: () => "fixture.mjs" } } });
  const mod = await import(pathToFileURL(join(dir, "fixture.mjs")));
  return { mod, dispose: () => rm(dir, { recursive: true, force: true }) };
}
