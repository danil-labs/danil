#!/usr/bin/env node
// Guarda CI: falla si código fuente de producción en packages/ o apps/*/src/
// contiene listas o IDs de modelos de proveedor escritos a mano.
// El front solo muestra lo que el motor devuelve en vivo para cada cuenta.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);

const STRING_LITERAL_RE = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;

const FORBIDDEN_MODEL_LITERAL_RE =
  /\b(?:claude-(?:[0-9]+(?:[.-][0-9]+)*-(?:opus|sonnet|haiku|fable|instant)|(?:opus|sonnet|haiku|fable|instant|[a-z]+)-[0-9])|gpt-[0-9](?:\.[0-9]+)?(?:-[a-z0-9]+)*|o[134]-(?:mini|pro|preview|high|low|medium)|gemini-[0-9](?:\.[0-9]+)?-[a-z0-9-]+|grok-[0-9](?:\.[0-9]+)?(?:-[a-z0-9]+)*|deepseek-(?:v[0-9]|r[0-9]|chat|reasoner)(?:\.[0-9]+)?|kimi-k[0-9](?:\.[0-9]+)?|glm-[0-9](?:\.[0-9]+)?|reflection\/beam-free|danil-free\/reflection\/beam-free)\b/i;

const FORBIDDEN_IDENT_RE = /\b(?:FREE_ROUTER_MODEL|FREE_BEAM_MODEL)\b/;

function stripComments(source) {
  let out = "";
  let inStr = null;
  let escaped = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (inLine) {
      if (ch === "\n") {
        inLine = false;
        out += "\n";
      }
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i++;
      } else if (ch === "\n") {
        out += "\n";
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      inLine = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
    }
    out += ch;
  }
  return out;
}

export function scanSource(text, relPath) {
  const cleaned = stripComments(text);
  const violations = [];
  const lines = cleaned.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineno = i + 1;
    const ident = FORBIDDEN_IDENT_RE.exec(line);
    if (ident) {
      violations.push(`${relPath}:${lineno}: identificador prohibido \`${ident[0]}\``);
    }
    STRING_LITERAL_RE.lastIndex = 0;
    let m;
    while ((m = STRING_LITERAL_RE.exec(line)) !== null) {
      const hit = FORBIDDEN_MODEL_LITERAL_RE.exec(m[2]);
      if (hit) {
        violations.push(`${relPath}:${lineno}: modelo escrito a mano \`${hit[0]}\``);
      }
    }
  }
  return violations;
}

function walk(dir, acc) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "build" || entry.name === "test" || entry.name === "tests" || entry.name === "__tests__" || entry.name === "fixtures") {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, acc);
    } else if (
      SOURCE_EXTS.has(path.extname(entry.name)) &&
      !/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)
    ) {
      acc.push(full);
    }
  }
}

export function scanRepo(root = ROOT) {
  const targets = [
    path.join(root, "packages"),
    path.join(root, "apps", "desktop", "src"),
    path.join(root, "apps", "mobile", "src"),
  ];
  const files = [];
  for (const dir of targets) walk(dir, files);
  const violations = [];
  for (const file of files.sort()) {
    const rel = path.relative(root, file).replaceAll(path.sep, "/");
    violations.push(...scanSource(fs.readFileSync(file, "utf8"), rel));
  }
  return violations;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = scanRepo(ROOT);
  if (violations.length > 0) {
    console.error("ERROR: modelos de IA escritos a mano detectados en el front:");
    for (const v of violations) console.error(`  - ${v}`);
    process.exit(1);
  }
  console.log("OK: sin listas ni IDs de modelos escritos a mano en packages/ ni apps/*/src/.");
}
