#!/usr/bin/env node
/**
 * Codemod: renames the npm scope `@terminus/*` to `@danil/*` (package names, dependencies,
 * imports, re-exports, regexes in guards, comments and docs). Mechanical and idempotent:
 * a second run changes nothing.
 *
 *   node scripts/codemods/rename-scope.mjs           # rewrite the tracked files
 *   node scripts/codemods/rename-scope.mjs --check   # exit 1 if something still says @terminus/
 *
 * `pnpm-lock.yaml` is renamed in place (keys moved to their sorted place) instead of being
 * re-resolved: `pnpm install --lockfile-only` on this tree also re-resolves peers, which is not
 * mechanical. Afterwards relink and validate (pnpm needs the network for its supply-chain check):
 *   pnpm install --frozen-lockfile
 *   (cd apps/mobile && npm ci)
 *
 * Left alone on purpose (installed identity or work of another branch): every `AGENTS.md`,
 * `links.ts`, `visual.ts`, `tauri.conf*.json`, `apps/mobile/app.json`, the baseline of the
 * `no-terminus-literal` guard (its `--update` rewrites it) and this file. The app
 * identifier `ai.danil.terminus`, the `terminus-mobile` slug and the `x-terminus-*` headers never
 * match: they have no `@terminus/`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const ROOT = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const CHECK = process.argv.includes("--check");
const SELF = "scripts/codemods/rename-scope.mjs";

/** The legacy packages that carried the old scope (for prose that named them as a group). */
const LEGACY = "@danil/{attention,carry,chat,computers,design,fleet,protocol,tasks}";

const SKIP_BASENAMES = new Set(["AGENTS.md", "links.ts", "visual.ts"]);
const skipped = (path) =>
  path === SELF ||
  path === "apps/mobile/app.json" ||
  path === "apps/desktop/scripts/guards/no-terminus-literal-baseline.json" ||
  SKIP_BASENAMES.has(basename(path)) ||
  /(^|\/)tauri\.conf[^/]*\.json$/.test(path);

/** Prose whose plain rename would read wrong; applied before the general rules. */
const SENTENCES = [
  // `@danil/*` already covers the legacy packages once they are renamed.
  ["`@danil/*` o `@terminus/*`", "`@danil/*`"],
  // The sentence said the old names were kept; after this codemod they are not.
  ["Los paquetes internos `@terminus/*` también conservan sus nombres.", `Los paquetes internos legados usan el scope \`@danil/\` (\`${LEGACY}\`).`],
];

/** General rules, in order: the wildcard group, regex-escaped specifiers, then the plain scope. */
const RULES = [
  [/@terminus\/\*/g, LEGACY],
  [/@terminus\\\//g, "@danil\\/"],
  [/@terminus\//g, "@danil/"],
];

const indentOf = (line) => line.length - line.trimStart().length;
const keyOf = (line) => line.trim().replace(/:$/, "").replace(/^'(.*)'$/, "$1");

/**
 * pnpm keeps every map sorted by key: after renaming, each map that holds a renamed key
 * is sorted again (an entry is its key line plus the deeper lines under it).
 */
function sortLockMaps(text, renamed) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!renamed.has(i)) continue;
    const indent = indentOf(lines[i]);
    let start = i, end = i;
    while (start > 0 && lines[start - 1].trim() !== "" && indentOf(lines[start - 1]) >= indent) start--;
    while (end + 1 < lines.length && lines[end + 1].trim() !== "" && indentOf(lines[end + 1]) >= indent) end++;
    const entries = [];
    for (let j = start; j <= end; j++) {
      if (indentOf(lines[j]) === indent) entries.push([lines[j]]);
      else entries.at(-1).push(lines[j]);
    }
    entries.sort((a, b) => (keyOf(a[0]) < keyOf(b[0]) ? -1 : keyOf(a[0]) > keyOf(b[0]) ? 1 : 0));
    lines.splice(start, end - start + 1, ...entries.flat());
    i = end;
  }
  return lines.join("\n");
}

function rewriteLock(text) {
  const renamed = new Set();
  const lines = text.split("\n").map((line, index) => {
    if (!line.includes("@terminus/")) return line;
    if (/^\s*'?@terminus\/[^\s']+'?:\s*$/.test(line)) renamed.add(index);
    return line.replace(/@terminus\//g, "@danil/");
  });
  return sortLockMaps(lines.join("\n"), renamed);
}

function rewrite(text, path) {
  if (basename(path) === "pnpm-lock.yaml") return rewriteLock(text);
  let next = text;
  for (const [from, to] of SENTENCES) next = next.split(from).join(to);
  for (const [from, to] of RULES) next = next.replace(from, to);
  return next;
}

const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const changed = [];
let matches = 0;
for (const path of files) {
  if (skipped(path)) continue;
  const full = join(ROOT, path);
  let text;
  try { text = readFileSync(full, "utf8"); } catch { continue; }
  if (!text.includes("@terminus/") && !text.includes("@terminus\\/")) continue;
  if (text.includes("\0")) continue;
  matches += (text.match(/@terminus\\?\//g) ?? []).length;
  const next = rewrite(text, path);
  if (next === text) continue;
  changed.push(path);
  if (!CHECK) writeFileSync(full, next);
}

if (CHECK) {
  if (changed.length) {
    console.error(`rename-scope: ${changed.length} files still use @terminus/ (${matches} matches):`);
    for (const path of changed) console.error(`  ${path}`);
    process.exit(1);
  }
  console.log("rename-scope: no @terminus/ left outside the exclusions");
} else {
  console.log(`rename-scope: ${changed.length} files rewritten, ${matches} matches`);
}
