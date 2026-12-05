#!/usr/bin/env node
/**
 * Claves reactivas estables en SolidJS: una fuente que devuelve un valor nuevo en cada emisión
 * vuelve a pedir a la red aunque nada haya cambiado. La deuda vive en un trinquete que solo baja.
 *
 *   node scripts/guards/solid-reactive-keys.mjs            compara con solid-reactive-keys-baseline.json
 *   node scripts/guards/solid-reactive-keys.mjs --update   baja el cupo a lo que hay hoy (nunca lo sube)
 *
 * R1  `createResource(source, fetcher)` con `source` en línea que devuelve objeto, arreglo o `new`.
 * R2  `on(deps, fn)` dentro de `createEffect`/`createRenderEffect`/`createComputed` con `deps` en línea
 *     que devuelve objeto, arreglo, plantilla, `JSON.stringify(...)` o una concatenación con `+`.
 *     La clave primitiva va en un `createMemo` y `on` lee ese memo.
 * R3  Un componente con `<Popover open=…>` que lanza la misma lectura asíncrona (`void f()` o `await f()`)
 *     desde `onMount`/un efecto y desde `onOpenChange`: sale al montar y otra vez al abrir.
 *
 * Clave: `archivo::función::regla`, con cuántas veces aparece. Los sitios del incidente (ToolsMenu,
 * PlanNotice, OrganizationWorkspaceTooltip, session-mutations) no pueden estar nunca en el cupo.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { walkFiles } from "../git.mjs";

const APP = fileURLToPath(new URL("../..", import.meta.url));
const REPO = join(APP, "../..");
const BASELINE = join(import.meta.dirname, "solid-reactive-keys-baseline.json");
const EFFECTS = new Set(["createEffect", "createRenderEffect", "createComputed"]);
const MOUNTS = new Set(["onMount", ...EFFECTS]);
/** Sitios ya corregidos que no pueden volver a la deuda. */
export const NEVER_IN_BASELINE = ["ToolsMenu", "PlanNotice", "OrganizationWorkspaceTooltip", "session-mutations"];

const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node) || ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
};

/** Las expresiones que una función en línea puede devolver (cuerpo conciso o cada `return` propio). */
function returned(fn) {
  if (!ts.isBlock(fn.body)) return [fn.body];
  const out = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node) && node.expression) out.push(node.expression);
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(fn.body, visit);
  return out;
}

/** ¿Alguna rama de `expr` produce un valor nuevo en cada llamada? `kinds` dice cuáles cuentan. */
function fresh(expr, kinds) {
  const node = unwrap(expr);
  if (!node) return false;
  if (ts.isConditionalExpression(node)) return fresh(node.whenTrue, kinds) || fresh(node.whenFalse, kinds);
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return fresh(node.right, kinds);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return fresh(node.left, kinds) || fresh(node.right, kinds);
    if (op === ts.SyntaxKind.PlusToken) return kinds.concat;
    return false;
  }
  if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return true;
  if (ts.isNewExpression(node)) return kinds.construct;
  if (ts.isTemplateExpression(node)) return kinds.template;
  if (ts.isCallExpression(node) && kinds.stringify) {
    const callee = node.expression;
    return ts.isPropertyAccessExpression(callee) && callee.expression.getText() === "JSON" && callee.name.text === "stringify";
  }
  return false;
}

const inline = (node) => {
  const n = unwrap(node);
  return n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) ? n : null;
};
const calleeName = (call) => {
  const callee = unwrap(call.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
};

/** El nombre de la función que contiene `node`: declaración, variable, método o propiedad; `<module>` si no hay. */
function owner(node, { component = false } = {}) {
  let fallback = null;
  for (let p = node.parent; p; p = p.parent) {
    let name = null;
    if ((ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name) name = p.name.getText();
    else if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && p.parent) {
      if (ts.isVariableDeclaration(p.parent) || ts.isPropertyAssignment(p.parent) || ts.isPropertyDeclaration(p.parent)) name = p.parent.name.getText();
    }
    if (!name) continue;
    if (!component || /^[A-Z]/.test(name)) return name;
    fallback ??= name;
  }
  return fallback ?? "<module>";
}

/** ¿`node` va como argumento de un efecto (`createEffect(on(...))`) sin cruzar otra función? */
function insideEffectArgument(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p)) {
      const name = calleeName(p);
      if (name && EFFECTS.has(name)) return true;
      continue;
    }
    if (ts.isFunctionLike(p) || ts.isBlock(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

/**
 * Las lecturas asíncronas que se lanzan dentro de `node`: `void load()` o `await store.load()` → `load`.
 * Una llamada síncrona (cerrar, ocultar, un setter) no es una petición repetida.
 */
function calledNames(node) {
  const names = new Set();
  const visit = (n) => {
    if ((ts.isVoidExpression(n) || ts.isAwaitExpression(n)) && ts.isCallExpression(unwrap(n.expression))) {
      const name = calleeName(unwrap(n.expression));
      if (name) names.add(name);
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return names;
}

const jsxName = (n) => (ts.isJsxElement(n) ? n.openingElement.tagName.getText() : ts.isJsxSelfClosingElement(n) ? n.tagName.getText() : null);
const jsxAttributes = (n) => (ts.isJsxElement(n) ? n.openingElement.attributes : n.attributes).properties;

/** Hallazgos de un archivo: `[{ rule, fn, line }]`. Puro: la autoprueba lo usa con código inventado. */
export function scan(text, fileName = "file.tsx") {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const at = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  /** Por componente: lo que llama al montar/en efectos y lo que llama `onOpenChange` de un `<Popover open>`. */
  const popovers = new Map();
  const slot = (name) => {
    let s = popovers.get(name);
    if (!s) popovers.set(name, (s = { mounted: new Set(), opened: new Set(), line: 0 }));
    return s;
  };

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name === "createResource" && node.arguments.length >= 2) {
        const src = inline(node.arguments[0]);
        if (src && returned(src).some((e) => fresh(e, { construct: true }))) found.push({ rule: "R1", fn: owner(node), line: at(node) });
      }
      if (name === "on" && node.arguments.length >= 2 && insideEffectArgument(node)) {
        const deps = inline(node.arguments[0]);
        if (deps && returned(deps).some((e) => fresh(e, { template: true, stringify: true, concat: true }))) found.push({ rule: "R2", fn: owner(node), line: at(node) });
      }
      if (name && MOUNTS.has(name)) for (const arg of node.arguments) for (const called of calledNames(arg)) slot(owner(node, { component: true })).mounted.add(called);
    }
    if (jsxName(node) === "Popover") {
      const attrs = jsxAttributes(node).filter(ts.isJsxAttribute);
      if (attrs.some((a) => a.name.getText() === "open")) {
        const s = slot(owner(node, { component: true }));
        s.line ||= at(node);
        for (const a of attrs) if (a.name.getText() === "onOpenChange" && a.initializer) for (const called of calledNames(a.initializer)) s.opened.add(called);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  for (const [fn, s] of popovers) {
    if (!s.line) continue;
    const both = [...s.opened].filter((n) => s.mounted.has(n));
    if (both.length) found.push({ rule: "R3", fn, line: s.line, detail: both.join(", ") });
  }
  return found;
}

/** `packages/**\/src` y `apps/desktop/src`, sin pruebas ni declaraciones. */
export function files(repo = REPO) {
  const roots = [join(repo, "apps/desktop/src"), join(repo, "packages")];
  const out = [];
  for (const r of roots) {
    for (const f of walkFiles(r, [".ts", ".tsx"])) {
      const rel = relative(repo, f).split(sep).join("/");
      if (rel.startsWith("packages/") && !/\/src\//.test(rel)) continue;
      if (/\.d\.ts$|\.test\.tsx?$|(^|\/)(tests?|__tests__)\//.test(rel) || rel.includes("/node_modules/")) continue;
      out.push([f, rel]);
    }
  }
  return out;
}

export function count(repo = REPO) {
  const counts = {};
  const where = {};
  for (const [f, rel] of files(repo)) {
    for (const hit of scan(readFileSync(f, "utf8"), f)) {
      const key = `${rel}::${hit.fn}::${hit.rule}`;
      counts[key] = (counts[key] ?? 0) + 1;
      (where[key] ??= []).push(`${rel}:${hit.line}${hit.detail ? ` (${hit.detail})` : ""}`);
    }
  }
  return { counts, where };
}

/** Lo que sube contra el cupo, y las claves prohibidas que alguien haya metido en el cupo. */
export function regressions(counts, baseline) {
  const up = Object.entries(counts).filter(([k, n]) => n > (baseline[k] ?? 0)).map(([k, n]) => `${k}: ${n} > ${baseline[k] ?? 0}`);
  const forbidden = Object.keys(baseline).filter((k) => NEVER_IN_BASELINE.some((name) => k.split("::").some((part) => part.includes(name))));
  return [...up, ...forbidden.map((k) => `${k}: incident site cannot be in the baseline`)];
}

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

function main() {
  const { counts, where } = count();
  const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
  if (process.argv.includes("--update")) {
    // Solo baja: lo que hoy supera el cupo no entra con --update.
    const next = Object.fromEntries(Object.entries(counts).filter(([k, n]) => n <= (baseline[k] ?? 0)).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`Cupo: ${sum(next)} claves reactivas inestables.`);
    const left = regressions(counts, next);
    if (left.length) process.exitCode = 1;
    return;
  }
  const failed = regressions(counts, baseline);
  if (!failed.length) {
    console.log(`Claves reactivas estables: ${sum(counts)} conocidas en el cupo (${sum(baseline)}).`);
    if (sum(counts) < sum(baseline)) console.log("Bajaron: fija el trinquete con `node scripts/guards/solid-reactive-keys.mjs --update`.");
    return;
  }
  console.error("\n  Clave reactiva que cambia en cada emisión:\n");
  for (const line of failed) {
    console.error(`    ${line}`);
    for (const loc of where[line.split(": ")[0]] ?? []) console.error(`      ${loc}`);
  }
  console.error("\n  Lleva la clave a un createMemo con valor primitivo (o con `equals`) y haz que");
  console.error("  createResource/on lean ese memo. En un Popover, lee al abrir o al montar, no en ambos.\n");
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
