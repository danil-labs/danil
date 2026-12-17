#!/usr/bin/env node
/**
 * Genera el catálogo vivo de UI de Desk y Web (`packages/ui/UI-CATALOG.md`) y de Móvil
 * (`apps/mobile/src/ui/UI-CATALOG.md`): tokens y componentes exportados por capa (`@layer`), con su ruta,
 * cuándo usarlos, variantes o props y usos en el repo. Salida determinista: sin fechas y en orden estable.
 *
 *   node packages/ui/scripts/ui-catalog.mjs           escribe los dos catálogos
 *   node packages/ui/scripts/ui-catalog.mjs --check   falla si un catálogo no coincide o un componente no declara `@layer`
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const LAYERS = [
  ["atom", "Átomos", "Un elemento con variantes, sin dominio ni red."],
  ["molecule", "Moléculas", "Átomos combinados con un propósito."],
  ["organism", "Organismos", "Sección con layout propio que recibe datos por props."],
];

export const SURFACES = [
  {
    title: "Danil Desk y Web",
    library: "packages/ui/src",
    out: "packages/ui/UI-CATALOG.md",
    usage: ["packages/", "apps/desktop/src/"],
    tokens: desktopTokens,
  },
  {
    title: "Danil Móvil",
    library: "apps/mobile/src/ui",
    out: "apps/mobile/src/ui/UI-CATALOG.md",
    usage: ["apps/mobile/src/"],
    tokens: mobileTokens,
  },
];

function gitFiles(prefixes) {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...prefixes], {
    cwd: REPO,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
  return [...new Set(out.toString("utf8").split("\0").filter(Boolean))]
    .filter((p) => /\.(tsx?|jsx?)$/.test(p) && !/(^|\/)node_modules\//.test(p))
    .sort();
}

const read = (path) => readFileSync(join(REPO, path), "utf8");
const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** El texto entre la llave que abre en `open` y su pareja. */
function braced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Las claves de primer nivel de un objeto o tipo literal, con `?` si son opcionales. */
function topKeys(body) {
  const keys = [];
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === "`") {
      const close = body.indexOf(c, i + 1);
      i = close === -1 ? body.length : close;
      continue;
    }
    if ("{[(<".includes(c)) depth++;
    else if ("}])>".includes(c) && body[i - 1] !== "=") depth--;
    if (depth !== 0) continue;
    const m = /^\s*(?:readonly\s+)?["']?([A-Za-z_$][\w$-]*)["']?(\??)\s*:/.exec(body.slice(i));
    if (m && (i === 0 || /[\s,;{]/.test(body[i - 1]))) {
      if (!keys.some((k) => k.replace("?", "") === m[1])) keys.push(m[1] + m[2]);
      i += m[0].length - 1;
    }
  }
  return keys;
}

/** Sin comentarios y con la misma longitud: los índices del texto crudo siguen valiendo. */
const stripComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])(\/\/[^\n]*)/g, (_, lead, comment) => lead + " ".repeat(comment.length));

/** Las variantes de cada `cva` del archivo: nombre → { variants: { eje: [valores] }, defaults }. */
function cvas(text) {
  const out = new Map();
  for (const m of text.matchAll(/const\s+(\w+)\s*=\s*cva\(/g)) {
    const from = m.index + m[0].length;
    const v = /\bvariants\s*:\s*\{/.exec(text.slice(from));
    if (!v) continue;
    const body = braced(text, from + v.index + v[0].length - 1);
    const variants = {};
    for (const key of topKeys(body)) {
      const k = key.replace("?", "");
      const at = new RegExp(`(?:^|[\\s,{])${k}\\s*:\\s*\\{`).exec(body);
      if (at) variants[k] = topKeys(braced(body, at.index + at[0].length - 1)).map((x) => x.replace("?", ""));
    }
    const d = /\bdefaultVariants\s*:\s*\{([^}]*)\}/.exec(text.slice(from));
    const defaults = d ? Object.fromEntries([...d[1].matchAll(/(\w+)\s*:\s*["']([\w-]+)["']/g)].map((x) => [x[1], x[2]])) : {};
    out.set(m[1], { variants, defaults });
  }
  return out;
}

/** Las props de un componente: claves del tipo literal en línea o del tipo con nombre del mismo archivo. */
function propsOf(text, declIndex) {
  const head = text.slice(declIndex, declIndex + 600);
  const alias = /^export\s+const\s+\w+\s*=\s*([\w.]+)\s*;/.exec(head);
  if (alias) return `= \`${alias[1]}\``;
  const p = /\(\s*(?:props|\{[^}]*\})\s*:\s*/.exec(head);
  if (!p) return "—";
  const at = declIndex + p.index + p[0].length;
  if (text[at] === "{") return keysCell(topKeys(braced(text, at)));
  const name = /^([A-Z][\w.]*)/.exec(text.slice(at))?.[1];
  if (!name) return "—";
  const def = new RegExp(`(?:type|interface)\\s+${name}\\b[^={]*=?[^{]*\\{`).exec(text);
  return def ? keysCell(topKeys(braced(text, def.index + def[0].length - 1))) : `\`${name}\``;
}

const keysCell = (keys) => (keys.length ? keys.slice(0, 8).map((k) => `\`${k}\``).join(", ") + (keys.length > 8 ? " …" : "") : "—");

/** Sin «— cuándo usarlo» en la línea de `@layer`, la primera frase del JSDoc. */
function firstSentence(doc) {
  const prose = doc
    .replace(/^\/\*\*|\*\/$/g, "")
    .split("\n")
    .map((l) => l.replace(/^\s*\*\s?/, "").trim())
    .filter((l) => l && !l.startsWith("@"))
    .join(" ");
  return /^.*?[.:](?=\s|$)/.exec(prose)?.[0] ?? prose;
}

const DECL = /(?:^|\n)(\s*)export\s+(?:default\s+)?(?:function|const)\s+([A-Z][a-z]\w*)/g;

/** Los componentes exportados de la biblioteca con su `@layer` (o `null` si no lo declara). */
export function components(library) {
  const out = [];
  for (const path of gitFiles([`${library}/`]).filter((p) => p.endsWith(".tsx"))) {
    const raw = read(path);
    const code = stripComments(raw);
    const variantsByName = cvas(code);
    const decls = [...raw.matchAll(DECL)];
    decls.forEach((m, k) => {
      const index = m.index + m[0].indexOf("export");
      const before = raw.slice(0, index).trimEnd();
      const doc = before.endsWith("*/") ? before.slice(before.lastIndexOf("/**")) : "";
      const layer = /@layer\s+(atom|molecule|organism)\b(?:\s+—\s+([^\n]*?))?\s*(?:\*\/)?$/m.exec(doc);
      const end = decls[k + 1] ? decls[k + 1].index : raw.length;
      const body = code.slice(index, end);
      const used = [...variantsByName].find(([name]) => body.includes(`${name}(`));
      let shape = propsOf(raw, index);
      if (used) {
        const [, { variants, defaults }] = used;
        shape = Object.entries(variants)
          .map(([axis, values]) => `\`${axis}\`: ${values.map((v) => (defaults[axis] === v ? `**${v}**` : v)).join(", ")}`)
          .join("; ");
      }
      out.push({ name: m[2], path, line: lineOf(raw, index), layer: layer?.[1] ?? null, when: layer?.[2] ?? firstSentence(doc), shape });
    });
  }
  return out;
}

/** Usos: referencias en los archivos que importan el componente de su módulo, más los `<Nombre` de su propio archivo. */
function usages(list, prefixes) {
  const counts = new Map(list.map((c) => [`${c.path}#${c.name}`, 0]));
  const byModule = new Map();
  for (const c of list) {
    const mod = c.path.replace(/\.(tsx?|jsx?)$/, "");
    if (!byModule.has(mod)) byModule.set(mod, new Map());
    byModule.get(mod).set(c.name, c);
  }
  for (const path of gitFiles(prefixes)) {
    const text = stripComments(read(path));
    for (const c of list.filter((x) => x.path === path)) {
      counts.set(`${c.path}#${c.name}`, counts.get(`${c.path}#${c.name}`) + (text.match(new RegExp(`<${c.name}\\b`, "g"))?.length ?? 0));
    }
    const IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
    const rest = text.replace(IMPORT, "");
    for (const m of text.matchAll(IMPORT)) {
      if (!m[2].startsWith(".")) continue;
      const mod = posix.normalize(posix.join(posix.dirname(path), m[2])).replace(/\.(tsx?|jsx?)$/, "");
      const names = byModule.get(mod);
      if (!names) continue;
      for (const spec of m[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        const [orig, alias] = spec.replace(/^type\s+/, "").split(/\s+as\s+/);
        const c = names.get(orig);
        if (!c) continue;
        const local = alias ?? orig;
        const refs = rest.match(new RegExp(`(?<!</)\\b${local}\\b`, "g"))?.length ?? 0;
        counts.set(`${c.path}#${c.name}`, counts.get(`${c.path}#${c.name}`) + refs);
      }
    }
  }
  return counts;
}

/** Las declaraciones `--x: valor` de primer nivel del bloque cuyo selector es exactamente `selector`. */
function cssBlock(css, selector) {
  const at = css.indexOf(`${selector} {`);
  if (at === -1) return new Map();
  const body = braced(css, at + selector.length + 1);
  const flat = body.replace(/\{[^{}]*\}/g, "").replace(/\{[^{}]*\}/g, "");
  return new Map([...flat.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().replace(/\s+/g, " ")]));
}

async function desktopTokens() {
  const css = read("packages/ui/src/styles/global.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const { CSS_THEME_BLOCKS } = await import(pathToFileURL(join(REPO, "packages/ui/src/tokens.ts")).href);
  const cascade = (blocks) => blocks.reduce((acc, sel) => new Map([...acc, ...cssBlock(css, sel)]), new Map());
  const light = cascade(CSS_THEME_BLOCKS.light);
  const dark = cascade(CSS_THEME_BLOCKS.dark);
  const theme = cssBlock(css, "@theme static");
  const pick = (prefix) => [...theme].filter(([k]) => k.startsWith(prefix));
  const out = [];
  out.push("### Colores", "", "Clase: `bg-<token>`, `text-<token>`, `border-<token>`… Claro es Violeta y oscuro es Grafito (`CSS_THEME_BLOCKS` de `tokens.ts`).", "");
  out.push("| Token | Claro | Oscuro |", "|---|---|---|");
  for (const [k] of pick("--color-")) {
    const name = k.slice("--color-".length);
    const l = light.get(k) ?? "";
    const d = dark.get(k) ?? l;
    out.push(`| \`${name}\` | \`${cell(l)}\` | ${d === l ? "igual" : `\`${cell(d)}\``} |`);
  }
  for (const [title, prefix, use] of [
    ["Radios", "--radius-", "`rounded-<token>`; además `rounded-full` y `rounded-none`"],
    ["Sombras", "--shadow-", "`shadow-<token>`; además `shadow-none`"],
    ["Texto", "--text-", "`text-<token>`"],
  ]) {
    out.push("", `### ${title}`, "", `Clase: ${use}.`, "", "| Token | Valor |", "|---|---|");
    for (const [k, v] of pick(prefix)) out.push(`| \`${k.slice(prefix.length)}\` | \`${cell(v)}\` |`);
  }
  return out;
}

async function mobileTokens() {
  const { THEMES } = await import(pathToFileURL(join(REPO, "packages/ui/src/tokens.ts")).href);
  const { RADIUS, TEXT } = await import(pathToFileURL(join(REPO, "packages/ui/src/scale.ts")).href);
  const out = ["### Colores", "", "`THEMES.light` y `THEMES.dark` de `packages/ui/src/tokens.ts` (vía `@danil/design`).", "", "| Token | Claro | Oscuro |", "|---|---|---|"];
  for (const k of Object.keys(THEMES.light)) {
    const l = THEMES.light[k];
    const d = THEMES.dark[k];
    out.push(`| \`${k}\` | \`${cell(l)}\` | ${d === l ? "igual" : `\`${cell(d)}\``} |`);
  }
  out.push("", "### Radios", "", "`borderRadius: RADIUS.<token>` de `packages/ui/src/scale.ts`.", "", "| Token | px |", "|---|---|");
  for (const [k, v] of Object.entries(RADIUS)) out.push(`| \`${k}\` | ${v} |`);
  out.push("", "### Texto", "", "`fontSize: TEXT.<token>` de `packages/ui/src/scale.ts`.", "", "| Token | px |", "|---|---|");
  for (const [k, v] of Object.entries(TEXT)) out.push(`| \`${k}\` | ${v} |`);
  return out;
}

export async function render(surface) {
  const list = components(surface.library);
  const missing = list.filter((c) => !c.layer).map((c) => `${c.path}:${c.line} ${c.name}`);
  const uses = usages(list, surface.usage);
  const out = [
    `# Catálogo de UI — ${surface.title}`,
    "",
    "<!-- Generado por packages/ui/scripts/ui-catalog.mjs. No se edita a mano: `pnpm ui:catalog`. -->",
    "",
    `Antes de crear un componente, busca aquí por necesidad. Si existe, úsalo sin pisar su aspecto con \`class\`; si casi existe, añade una variante en \`${surface.library}\`; si no existe, créalo en su capa con \`/** @layer atom|molecule|organism — cuándo usarlo */\`. Regla completa: skill \`reuse-ui-catalog\` de danil-labs/danil-workspace.`,
    "",
    "## Tokens",
    "",
    ...(await surface.tokens()),
  ];
  for (const [layer, title, what] of LAYERS) {
    const rows = list.filter((c) => c.layer === layer).sort((a, b) => (a.name === b.name ? (a.path < b.path ? -1 : 1) : a.name < b.name ? -1 : 1));
    out.push("", `## ${title} (${rows.length})`, "", what, "", "| Componente | Dónde | Cuándo usarlo | Variantes o props | Usos |", "|---|---|---|---|---:|");
    for (const c of rows) out.push(`| \`${c.name}\` | \`${c.path.slice(surface.library.length + 1)}:${c.line}\` | ${cell(c.when)} | ${cell(c.shape)} | ${uses.get(`${c.path}#${c.name}`)} |`);
  }
  return { text: `${out.join("\n")}\n`, missing };
}

async function main(args) {
  const check = args.includes("--check");
  let failed = false;
  let unlayered = false;
  for (const surface of SURFACES) {
    const { text, missing } = await render(surface);
    if (missing.length) {
      failed = true;
      unlayered = true;
      console.error(`${surface.title}: componentes sin \`@layer\` en su JSDoc:\n  ${missing.join("\n  ")}`);
    }
    if (check) {
      let current = "";
      try {
        current = read(surface.out);
      } catch {}
      if (current !== text) {
        failed = true;
        console.error(`${surface.out} no coincide con el código. Regenera con \`pnpm ui:catalog\` y commitea el resultado.`);
      }
    } else {
      writeFileSync(join(REPO, surface.out), text);
      console.log(`ui-catalog: ${surface.out}`);
    }
  }
  if (unlayered) console.error("\nCada componente exportado de la biblioteca declara `/** @layer atom|molecule|organism — cuándo usarlo */` (skill `reuse-ui-catalog`).");
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
