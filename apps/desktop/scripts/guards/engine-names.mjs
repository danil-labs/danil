#!/usr/bin/env node
/**
 * Los nombres del motor tienen un dueño en `src-tauri/src/extracted/engine.rs`:
 * `BUNDLED_ENGINE` (`danil-engine`) es el único binario empaquetado en `externalBin`
 * y en los scripts; `ENGINE_NAMES` incluye además el nombre heredado (`seldon-runtime`)
 * para las macros de limpieza al actualizar en `windows/hooks.nsh`.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = fileURLToPath(new URL("../..", import.meta.url));
const read = (file) => readFileSync(join(DESKTOP, file), "utf8");
const violations = [];

const ENGINE_RS = "src-tauri/src/extracted/engine.rs";
const engineRs = read(ENGINE_RS);
const bundledOwner = /pub const BUNDLED_ENGINE: &str = "([^"]+)";/.exec(engineRs);
const bundledName = bundledOwner?.[1] ?? "";
if (!bundledName) violations.push(`${ENGINE_RS}  no declara BUNDLED_ENGINE`);

const owner = /pub const ENGINE_NAMES: \[&str; \d+\] = \[([^\]]*)\];/.exec(engineRs);
const names = owner ? [...owner[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]) : [];
if (names.length < 2 || (bundledName && names[0] !== bundledName)) {
  violations.push(`${ENGINE_RS}  ENGINE_NAMES debe empezar con BUNDLED_ENGINE e incluir el nombre heredado para limpieza`);
}

const packaged = bundledName ? [bundledName] : [];
const legacyNames = names.filter((name) => name !== bundledName);
const same = (list, expected) => list.length === expected.length && list.every((name, i) => name === expected[i]);

const externalBin = JSON.parse(read("src-tauri/tauri.conf.json")).bundle?.externalBin ?? [];
const bundled = externalBin.filter((entry) => names.some((name) => entry === `binaries/${name}`));
if (!same(bundled.map((entry) => entry.slice("binaries/".length)), packaged)) {
  violations.push(`src-tauri/tauri.conf.json  bundle.externalBin lleva ${JSON.stringify(externalBin)}; BUNDLED_ENGINE pide solo ${JSON.stringify(packaged.map((name) => `binaries/${name}`))}`);
}
for (const platform of ["linux", "windows", "macos"]) {
  const file = `src-tauri/tauri.${platform}.conf.json`;
  if (existsSync(join(DESKTOP, file)) && JSON.parse(read(file)).bundle?.externalBin) {
    violations.push(`${file}  redefine bundle.externalBin: el motor se declara solo en tauri.conf.json`);
  }
}

const hooks = read("src-tauri/windows/hooks.nsh");
for (const macro of ["DANIL_KILL_ENGINE", "DANIL_SWEEP", "DANIL_SET_ASIDE"]) {
  const body = new RegExp(`!macro ${macro}\\b([\\s\\S]*?)!macroend`).exec(hooks)?.[1];
  if (!body) {
    violations.push(`src-tauri/windows/hooks.nsh  falta la macro ${macro}`);
    continue;
  }
  for (const name of names) {
    if (!body.includes(`${name}.exe`)) violations.push(`src-tauri/windows/hooks.nsh  ${macro} no nombra ${name}.exe`);
  }
}

const lists = {
  "scripts/engine.mjs": /const SIDECAR_NAMES = \[([^\]]*)\]/,
  "scripts/desktop-release-verify.mjs": /export const ENGINE_NAMES = \[([^\]]*)\]/,
};
for (const [file, pattern] of Object.entries(lists)) {
  const found = pattern.exec(read(file));
  const list = found ? [...found[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]) : [];
  if (!same(list, packaged)) violations.push(`${file}  lista ${JSON.stringify(list)}; BUNDLED_ENGINE pide ${JSON.stringify(packaged)}`);
}

// Los sidecars los pone `engine.mjs sidecar`; si están, solo va `BUNDLED_ENGINE` con los bytes del lock.
const lock = JSON.parse(read("danil-engine.lock"));
const binaries = join(DESKTOP, "src-tauri/binaries");
const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const COMPANIONS = [
  { key: "cli", name: "danil" },
  { key: "kn", name: "kn" },
  { key: "auth", name: "danil-auth" },
];
const placed = existsSync(binaries) ? readdirSync(binaries) : [];
for (const file of placed) {
  if (legacyNames.some((legacy) => file.startsWith(`${legacy}-`))) {
    violations.push(`src-tauri/binaries  sobra el binario duplicado ${file}: retíralo o corre node scripts/engine.mjs sidecar`);
  }
}
const triples = new Set(
  placed
    .filter((file) => bundledName && file.startsWith(`${bundledName}-`))
    .map((file) => file.slice(bundledName.length + 1).replace(/\.exe$/, "")),
);
for (const triple of triples) {
  const suffix = triple.includes("windows") ? ".exe" : "";
  const engineFile = `${bundledName}-${triple}${suffix}`;
  const hash = sha256(join(binaries, engineFile));
  const platformPin = lock.platforms?.[triple];
  const pinned = platformPin?.sha256;
  if (pinned && hash !== pinned) {
    violations.push(`src-tauri/binaries  ${engineFile} no tiene el SHA-256 de danil-engine.lock (${pinned}): corre node scripts/engine.mjs sidecar`);
  }
  for (const { key, name } of COMPANIONS) {
    const companion = platformPin?.[key];
    if (!companion) continue;
    const file = `${name}-${triple}${suffix}`;
    if (!placed.includes(file)) {
      violations.push(`src-tauri/binaries  falta ${file}: corre node scripts/engine.mjs sidecar`);
      continue;
    }
    const companionHash = sha256(join(binaries, file));
    if (companion.sha256 && companionHash !== companion.sha256) {
      violations.push(`src-tauri/binaries  ${file} no tiene el SHA-256 de danil-engine.lock (${companion.sha256}): corre node scripts/engine.mjs sidecar`);
    }
  }
}

if (violations.length === 0) {
  console.log(`Motor empaquetado ${bundledName} (limpieza en Windows: ${names.join(", ")}): externalBin, hooks.nsh, scripts y sidecars alineados.`);
  process.exit(0);
}
console.error("Los nombres del motor no coinciden con BUNDLED_ENGINE / ENGINE_NAMES:\n");
for (const v of violations) console.error(`  ${v}`);
process.exit(1);
