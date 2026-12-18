#!/usr/bin/env node
/**
 * Trinquete de UI: colores, radios, sombras, tamaños y espaciados a mano, botones fuera de la biblioteca,
 * `<Button>` con el aspecto pisado y componentes de feature con nombre de catálogo. Línea base por archivo
 * y métrica en `ui-ratchet-baseline.json`; solo baja. Recorre `packages/*`, `apps/desktop/src` y `apps/mobile/src`.
 * Antes de tocar UI se carga la skill `reuse-ui-catalog` de danil-labs/danil-workspace.
 *
 *   node scripts/guards/ui-ratchet.mjs                    guarda
 *   node scripts/guards/ui-ratchet.mjs --update           baja la línea base (rechaza subir)
 *   node scripts/guards/ui-ratchet.mjs --list [métrica]   cuenta por archivo
 *   node scripts/guards/ui-ratchet.mjs --file <ruta>      lo que caza en un archivo, con su línea
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ROOT, SKIPPED_EXIT_CODE, isMain, locateGit } from "../git.mjs";

const REPO = resolve(ROOT, "..", "..");
const BASELINE = join(import.meta.dirname, "ui-ratchet-baseline.json");
const repoPath = (to) => relative(REPO, to).replaceAll("\\", "/");

export const METRICS = [
  "raw-color",
  "non-token-color-class",
  "off-scale-radius",
  "raw-shadow",
  "raw-font-size",
  "arbitrary-spacing",
  "raw-button",
  "button-restyle",
  "feature-component-name",
];

const SCOPE = ["packages/", "apps/desktop/src/", "apps/mobile/src/"];
const EXTS = /\.(tsx|ts|jsx|js|css)$/;
/** Bibliotecas: lo que vive aquí define los átomos y no cuenta como botón crudo ni como nombre de catálogo. */
export const LIBRARIES = ["packages/ui/src/", "apps/mobile/src/ui/"];
const MOBILE = "apps/mobile/src/";

/** Fuera de toda métrica, con su razón. */
export const EXCLUDED = [
  ["packages/ui/src/styles/global.css", "los tokens (`@theme`)"],
  ["packages/ui/src/styles/terminal.css", "las paletas de cada tema de terminal, tokens de su segunda capa"],
  ["packages/ui/src/scale.ts", "la escala de texto y radios"],
  ["packages/ui/src/tokens.ts", "los temas para los clientes que no leen el CSS"],
  ["apps/mobile/src/ui/theme.ts", "los tokens de Móvil (colores del tema, sobre-color, medios y paleta de iconos)"],
  ["packages/ui/src/lib/chat/sandbox-runtime.ts", "la hoja del documento aislado del sandbox, que no hereda los tokens"],
  ["/node_modules/", "dependencias"],
  ["/dist/", "salida de compilación"],
  ["/test/", "pruebas"],
  ["/tests/", "pruebas"],
  [".test.", "pruebas"],
  [".spec.", "pruebas"],
  ["/locales/", "catálogos de idioma"],
  ["/generated/", "generado"],
  ["/contract/", "contrato vendorizado"],
];

/** Arte de marca: sus colores son los del logo o del dibujo, no del tema. Solo se exceptúan de `raw-color`. */
export const BRAND_ART = [
  ["packages/ui/src/astro", "los astros del avatar"],
  ["packages/ui/src/agent-face-", "las caras de agente"],
  ["packages/ui/src/agentFaces", "las caras de agente"],
  ["packages/ui/src/agentMarks.ts", "las marcas de agentes de terceros"],
  ["packages/ui/src/toolMarksData.ts", "los logos de herramientas"],
  ["packages/ui/src/icons.tsx", "los logos de proveedores"],
  ["packages/ui/src/file-icons", "los iconos de archivo del tema de iconos"],
  ["packages/ui/src/projectIcons.ts", "la paleta que la persona elige para un proyecto"],
];

const matchesEntry = (path, entry) => (entry.startsWith("/") || entry.startsWith(".") ? `/${path}`.includes(entry) : path.startsWith(entry));
export const isExcluded = (path) => EXCLUDED.some(([entry]) => matchesEntry(path, entry));
const isBrandArt = (path) => BRAND_ART.some(([entry]) => matchesEntry(path, entry));
const inLibrary = (path) => LIBRARIES.some((dir) => path.startsWith(dir));

/**
 * El texto sin comentarios, con los saltos de línea en su sitio para que las líneas sigan cuadrando. Con
 * `onlyStrings` deja solo el contenido de las cadenas: las clases viven ahí, y una variable `rounded` no es una.
 */
export function stripComments(text, css = false, onlyStrings = false) {
  let out = "";
  let i = 0;
  const stack = [];
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    const mode = stack.at(-1);
    if (mode === "'" || mode === '"') {
      out += c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === mode || c === "\n") stack.pop();
      i++;
      continue;
    }
    if (mode === "`") {
      out += onlyStrings && c === "$" && n === "{" ? " " : c;
      if (c === "\\") out += text[++i] ?? "";
      else if (c === "`") stack.pop();
      else if (c === "$" && n === "{") {
        out += onlyStrings ? " " : n;
        stack.push("{");
        i++;
      }
      i++;
      continue;
    }
    if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (!css && c === "/" && n === "/" && text[i - 1] !== ":") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    if (!css && (c === "'" || c === '"' || c === "`")) stack.push(c);
    else if (!css && c === "{" && stack.length) stack.push("{");
    else if (!css && c === "}" && mode === "{") stack.pop();
    out += onlyStrings && c !== "\n" ? " " : c;
    i++;
  }
  return out;
}

const PALETTE = "slate gray zinc neutral stone red orange amber yellow lime green emerald teal cyan sky blue indigo violet purple fuchsia pink rose".split(" ");
const PALETTE_STEP = new RegExp(`^(?:${PALETTE.join("|")})-\\d{2,3}$`);
const HEX = /(?<![\w&/#-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;
const FUNC_COLOR = /\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[\d.]/g;
const COLOR_UTIL =
  /(?<![\w-])(?:[\w-]+:)*(?:bg|text|border(?:-[trblxyse])?|ring|ring-offset|outline|fill|stroke|from|via|to|divide|placeholder|accent|caret|decoration|shadow)-(\[[^\]\s]+\]|[a-z][a-z0-9-]*)(?:\/\d+)?(?![\w-])/g;
const COLOR_LITERAL = /^(?:#|(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\()/;
const RADIUS_UTIL = /(?<![\w-])rounded(?:-[trblse]{1,2})?(?:-(none|xs|sm|md|lg|xl|2xl|3xl|4xl|full|\[[^\]\s]+\]))?(?![\w-])/g;
const SHADOW_UTIL = /(?<![\w-])shadow(?:-(none|2xs|xs|sm|md|lg|xl|2xl|inner|\[[^\]\s]+\]))?(?![\w/-])/g;
const TEXT_ARBITRARY = /(?<![\w-])text-\[(?:([\d.]+)(px|rem|em)|clamp\([^\]\s]*)\]/g;
const SPACE_ARBITRARY =
  /(?<![\w-])-?(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y|top|left|right|bottom|inset|inset-x|inset-y)-\[([^\]\s]+)\]/g;
const CSS_RADIUS = /(?:border(?:-[a-z]+)?-radius|border(?:Top|Bottom)?(?:Left|Right)?Radius)\s*:\s*['"]?([^;'",}\n]+)/g;
const CSS_SHADOW = /(?:box-shadow|boxShadow|shadowRadius)\s*:\s*['"]?([^;'"}\n]+)/g;
const CSS_FONT = /(?:font-size|fontSize)\s*:\s*['"]?([^;'",}\n]+)/g;
const COMPONENT_NAME =
  /(?:^|\n)\s*export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z]\w*?(?:Button|Badge|Chip|Pill|Tag|Card|Panel|Dialog|Modal|Sheet|Tooltip|Popover|Spinner|Skeleton|Loader|Banner|Notice|Callout|Alert|Input|Field|Select|Toggle|Switch|Tabs|Table))\b/g;

/** Un literal numérico que queda después de quitar `var(…)` y `env(…)`. */
const hasLiteralNumber = (value) => /(?<![\w.-])\d/.test(value.replace(/\b(?:var|env)\([^()]*(?:\([^()]*\)[^()]*)*\)/g, ""));

/** Las cadenas de una expresión de `class`: literales más constantes de texto resueltas por nombre. */
function classText(expression, constants) {
  const literals = [...expression.matchAll(/"([^"]*)"|'([^']*)'|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  const named = [...expression.matchAll(/\b([A-Za-z_]\w*)\b/g)].map((m) => constants.get(m[1])).filter(Boolean);
  return [...literals, ...named].join(" ");
}

/** La etiqueta de apertura que empieza en `start`, con llaves balanceadas. */
function openingTag(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0) return text.slice(start, i);
  }
  return text.slice(start);
}

function classOf(tag, constants) {
  const m = /\bclass(?:Name)?=(?:"([^"]*)"|'([^']*)'|\{)/.exec(tag);
  if (!m) return "";
  if (m[1] !== undefined || m[2] !== undefined) return m[1] ?? m[2];
  let depth = 1;
  let i = m.index + m[0].length;
  const from = i;
  for (; i < tag.length && depth > 0; i++) {
    if (tag[i] === "{") depth++;
    else if (tag[i] === "}") depth--;
  }
  return classText(tag.slice(from, i - 1), constants);
}

const classes = (text) => text.split(/\s+/).filter(Boolean).map((c) => c.replace(/^(?:[\w-]+:)*/, ""));
const BOX = /^(?:size|h|min-h|w)-(?:\d|\[)/;
/** Un `Pressable` se ve como botón con fondo (también al pasar), borde, sombra o caja fija; una fila (`w-full`, `text-left`) no. */
export function pressableLooksLikeButton(text) {
  const list = classes(text);
  if (list.some((c) => c === "w-full" || c === "text-left")) return false;
  return list.some(
    (c) =>
      (c.startsWith("bg-") && c !== "bg-transparent") ||
      /^border(?:-(?!0$|[trblxy](?:-|$)|solid$|none$|transparent$)[\w/-]+)?$/.test(c) ||
      (c.startsWith("shadow") && c !== "shadow-none") ||
      BOX.test(c),
  );
}

const TEXT_SIZES = /^text-(?:xs|sm|base|lg|xl|\dxl|2xs|caption|label|ui|body|lead|\[)/;
/** Un `class` de `<Button>` pisa el aspecto si cambia radio, fondo, alto, padding, tamaño de letra o sombra. */
export function buttonClassRestyles(text) {
  return classes(text).some(
    (c) => c.startsWith("rounded") || c.startsWith("bg-") || /^(?:h|min-h|size)-/.test(c) || /^p[xytblrse]?-/.test(c) || TEXT_SIZES.test(c) || c.startsWith("shadow-"),
  );
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** Las constantes de texto de un archivo: `const NOMBRE = "…"` o una plantilla sin interpolar. */
export function stringConstants(text) {
  const out = new Map();
  for (const m of text.matchAll(/\bconst\s+([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|`([^`$]*)`)/g)) out.set(m[1], m[2] ?? m[3] ?? m[4]);
  return out;
}

/**
 * Lo que caza en un archivo: `[{ metric, line, frag }]`. `ctx` trae los colores con token (`colors`), los escalones
 * de texto en píxeles (`textSteps`) y las constantes exportadas del árbol (`constants`).
 */
export function scanFile(path, source, ctx) {
  const hits = [];
  const add = (metric, text, index, frag) => hits.push({ metric, line: lineOf(text, index), frag: frag.slice(0, 80) });
  const css = path.endsWith(".css");
  const text = stripComments(source, css);
  const strings = css ? "" : stripComments(source, false, true);
  const mobile = path.startsWith(MOBILE);
  const library = inLibrary(path);
  const tailwind = !mobile;

  if (!isBrandArt(path)) {
    for (const m of text.matchAll(HEX)) {
      if (/^#\d+$/.test(m[0]) && !/['":(,=`\s]$/.test(text.slice(0, m.index).trimEnd().slice(-1) || " ")) continue;
      add("raw-color", text, m.index, m[0]);
    }
    for (const m of text.matchAll(FUNC_COLOR)) add("raw-color", text, m.index, text.slice(m.index, m.index + 30));
  }

  if (tailwind) {
    for (const m of strings.matchAll(COLOR_UTIL)) {
      const value = m[1];
      const arbitrary = value.startsWith("[") && COLOR_LITERAL.test(value.slice(1, -1));
      const palette = PALETTE_STEP.test(value) && !ctx.colors.has(value);
      if (arbitrary || palette || value === "white" || value === "black") add("non-token-color-class", strings, m.index, m[0]);
    }
    for (const m of strings.matchAll(RADIUS_UTIL)) {
      const v = m[1];
      const ok = v === "none" || v === "full" || v === "sm" || v === "md" || v === "lg" || v === "[inherit]" || /^\[var\(--radius-/.test(v ?? "");
      if (!ok) add("off-scale-radius", strings, m.index, m[0]);
    }
    for (const m of strings.matchAll(SHADOW_UTIL)) {
      const v = m[1];
      if (!(v === "none" || v === "sm" || v === "md" || v === "lg")) add("raw-shadow", strings, m.index, m[0]);
    }
    for (const m of strings.matchAll(TEXT_ARBITRARY)) add("raw-font-size", strings, m.index, m[0]);
    for (const m of strings.matchAll(SPACE_ARBITRARY)) if (/\d(?:px|rem|em)/.test(m[1]) && hasLiteralNumber(m[1])) add("arbitrary-spacing", strings, m.index, m[0]);
  }
  for (const [rx, metric] of [[CSS_RADIUS, "off-scale-radius"], [CSS_SHADOW, "raw-shadow"], [CSS_FONT, "raw-font-size"]]) {
    for (const m of text.matchAll(rx)) if (hasLiteralNumber(m[1]) && !/^var\(--(?:radius|shadow|text)-[\w-]+\)$/.test(m[1].trim())) add(metric, text, m.index, m[0]);
  }

  if (css) return hits;
  const constants = new Map([...ctx.constants, ...stringConstants(text)]);
  if (!library) {
    for (const m of text.matchAll(/<button\b/g)) add("raw-button", text, m.index, m[0]);
    if (!mobile) {
      for (const m of text.matchAll(/<Pressable\b/g)) {
        const cls = classOf(openingTag(text, m.index), constants);
        if (pressableLooksLikeButton(cls)) add("raw-button", text, m.index, `<Pressable class="${cls}"`);
      }
    }
    for (const m of text.matchAll(COMPONENT_NAME)) add("feature-component-name", text, m.index + m[0].indexOf(m[1]), m[1]);
  }
  if (!mobile && path !== "packages/ui/src/Button.tsx") {
    for (const m of text.matchAll(/<Button\b/g)) {
      const cls = classOf(openingTag(text, m.index), constants);
      if (buttonClassRestyles(cls)) add("button-restyle", text, m.index, `<Button class="${cls}"`);
    }
  }
  return hits;
}

/** Un `text-[…]` que ya tiene escalón en la escala se escribe con el escalón: no entra ni en la línea base. */
export function scaleMisses(path, source, textSteps) {
  if (path.startsWith(MOBILE) || path.endsWith(".css")) return [];
  const text = stripComments(source, false, true);
  const out = [];
  for (const m of text.matchAll(TEXT_ARBITRARY)) {
    if (!m[1]) continue;
    const px = Number(m[1]) * (m[2] === "px" ? 1 : 16);
    const step = textSteps.get(px);
    if (step && m[2] !== "em") out.push(`${path}:${lineOf(text, m.index)}: ${m[0]} es text-${step}`);
  }
  return out;
}

export const count = (hits) => {
  const out = {};
  for (const h of hits) out[h.metric] = (out[h.metric] ?? 0) + 1;
  return out;
};

/** Lo que subió (o es nuevo) y lo que bajó frente a la línea base. */
export function compare(counts, baseline) {
  const up = [];
  const down = [];
  for (const path of new Set([...Object.keys(counts), ...Object.keys(baseline)])) {
    for (const metric of METRICS) {
      const now = counts[path]?.[metric] ?? 0;
      const before = baseline[path]?.[metric] ?? 0;
      if (now > before) up.push({ path, metric, now, before });
      else if (now < before) down.push({ path, metric, now, before });
    }
  }
  const order = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : METRICS.indexOf(a.metric) - METRICS.indexOf(b.metric));
  return { up: up.sort(order), down: down.sort(order) };
}

class GitMissing extends Error {}

function trackedFiles() {
  const git = locateGit();
  if (!git.ok) throw new GitMissing(git.motivo);
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...SCOPE], {
    cwd: REPO,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ...git.entorno },
  });
  return [...new Set(out.toString("utf8").split("\0").filter(Boolean))]
    .filter((path) => EXTS.test(path) && !isExcluded(path) && existsSync(join(REPO, path)))
    .sort();
}

async function context() {
  const css = readFileSync(join(REPO, "packages/ui/src/styles/global.css"), "utf8");
  const colors = new Set([...css.matchAll(/--color-([\w-]+)\s*:/g)].map((m) => m[1]));
  const { TEXT } = await import(new URL("../../../../packages/ui/src/scale.ts", import.meta.url).href);
  const textSteps = new Map(Object.entries(TEXT).map(([name, px]) => [px, name]));
  return { colors, textSteps };
}

export async function scanTree() {
  const files = trackedFiles();
  const sources = new Map(files.map((path) => [path, readFileSync(join(REPO, path), "utf8")]));
  const ctx = await context();
  ctx.constants = new Map();
  for (const [path, source] of sources) {
    if (path.endsWith(".css")) continue;
    for (const m of stripComments(source).matchAll(/\bexport\s+const\s+([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|`([^`$]*)`)/g)) ctx.constants.set(m[1], m[2] ?? m[3]);
  }
  const hits = new Map();
  const misses = [];
  for (const [path, source] of sources) {
    const found = scanFile(path, source, ctx);
    if (found.length) hits.set(path, found);
    misses.push(...scaleMisses(path, source, ctx.textSteps));
  }
  return { hits, misses };
}

const toCounts = (hits) => Object.fromEntries([...hits].map(([path, found]) => [path, count(found)]));

function writeBaseline(counts) {
  const files = {};
  const totals = Object.fromEntries(METRICS.map((m) => [m, 0]));
  for (const path of Object.keys(counts).sort()) {
    files[path] = Object.fromEntries(METRICS.filter((m) => counts[path][m]).map((m) => [m, counts[path][m]]));
    for (const [m, n] of Object.entries(files[path])) totals[m] += n;
  }
  writeFileSync(BASELINE, `${JSON.stringify({ totals, files }, null, 2)}\n`);
  return totals;
}

const HOW =
  "Usa el átomo o la variante del catálogo (packages/ui/UI-CATALOG.md; Móvil: apps/mobile/src/ui/UI-CATALOG.md) y los tokens de" +
  " packages/ui/src/styles/global.css. Si falta una variante, añádela a la biblioteca en el mismo PR. Regla completa: skill" +
  " `reuse-ui-catalog` de danil-labs/danil-workspace. La línea base solo baja: no la subas para que pase.";

async function main(args) {
  let scan;
  try {
    scan = await scanTree();
  } catch (error) {
    if (!(error instanceof GitMissing)) throw error;
    console.error(`No hay metadata de git alcanzable desde este árbol.\n${error.message}\nEste guarda NO corrió: no es un verde.`);
    return SKIPPED_EXIT_CODE;
  }
  const counts = toCounts(scan.hits);
  const file = args.indexOf("--file");
  if (file !== -1) {
    const path = repoPath(resolve(process.cwd(), args[file + 1]));
    for (const h of scan.hits.get(path) ?? []) console.log(`${path}:${h.line}  ${h.metric}  ${h.frag}`);
    return 0;
  }
  if (args.includes("--list")) {
    const metric = args[args.indexOf("--list") + 1];
    const rows = Object.entries(counts)
      .map(([path, c]) => [path, METRICS.includes(metric) ? (c[metric] ?? 0) : Object.values(c).reduce((a, b) => a + b, 0)])
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1]);
    for (const [path, n] of rows) console.log(`${String(n).padStart(5)}  ${path}`);
    return 0;
  }
  if (scan.misses.length) {
    console.error(`${scan.misses.join("\n")}\n\nEse tamaño ya tiene escalón en packages/ui/src/scale.ts: escribe el token.`);
    return 1;
  }
  const base = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")).files : null;
  if (args.includes("--update")) {
    const { up } = base ? compare(counts, base) : { up: [] };
    if (up.length) {
      for (const r of up) console.error(`${r.path}: ${r.metric} ${r.before} → ${r.now}`);
      console.error("\nui-ratchet --update solo baja la línea base. Corrige lo que subió.");
      return 1;
    }
    const totals = writeBaseline(counts);
    console.log(`ui-ratchet: línea base fijada (${METRICS.map((m) => `${m}=${totals[m]}`).join(" ")}).`);
    return 0;
  }
  if (!base) {
    console.error(`Falta ${repoPath(BASELINE)}. Créala con: node scripts/guards/ui-ratchet.mjs --update`);
    return 1;
  }
  const { up, down } = compare(counts, base);
  if (up.length) {
    for (const r of up) {
      console.error(`${r.path}: ${r.metric} ${r.now} (línea base ${r.before})`);
      for (const h of (scan.hits.get(r.path) ?? []).filter((h) => h.metric === r.metric).slice(0, 6)) console.error(`    :${h.line}  ${h.frag}`);
    }
    console.error(`\n${HOW}`);
    return 1;
  }
  if (down.length) {
    for (const r of down) console.error(`${r.path}: ${r.metric} ${r.before} → ${r.now}`);
    console.error("\nBajó: fija el trinquete con `pnpm ui:ratchet --update` en este mismo PR.");
    return 1;
  }
  const totals = Object.fromEntries(METRICS.map((m) => [m, Object.values(counts).reduce((a, c) => a + (c[m] ?? 0), 0)]));
  console.log(`ui-ratchet: igual a la línea base (${METRICS.map((m) => `${m}=${totals[m]}`).join(" ")}).`);
  return 0;
}

if (isMain(import.meta.url)) process.exit(await main(process.argv.slice(2)));
