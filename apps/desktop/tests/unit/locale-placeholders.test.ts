import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

/**
 * Las variables de los catálogos de idioma se escriben `{nombre}` (ver `interpolar` en
 * `packages/ui/src/lib/i18n.ts`). Una `{{nombre}}` deja llaves a la vista («Conectar {Cloudflare}»),
 * y una variable que solo existe en un idioma se queda sin reemplazar en el otro.
 */
const LOCALES = join(import.meta.dirname, "../../src/locales");
const BASE = "es";

function catalog(lang: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith(".json"))) {
    const data = JSON.parse(readFileSync(join(LOCALES, lang, file), "utf8")) as Record<string, unknown>;
    for (const [key, value] of Object.entries(data)) if (typeof value === "string") out.set(key, value);
  }
  return out;
}

const languages = () => readdirSync(LOCALES).filter((l) => statSync(join(LOCALES, l)).isDirectory());
const variables = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("ninguna frase usa llaves dobles ni llaves sueltas que el intérprete no reemplaza", () => {
  const bad: string[] = [];
  for (const lang of languages()) {
    for (const [key, value] of catalog(lang)) {
      const sinVariables = value.replace(/\{\w+\}/g, "");
      if (/\{\{|\}\}/.test(value) || /[{}]/.test(sinVariables)) bad.push(`${lang} ${key}: ${value}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("cada idioma usa las mismas variables que el español en la misma clave", () => {
  const base = catalog(BASE);
  const bad: string[] = [];
  for (const lang of languages().filter((l) => l !== BASE)) {
    for (const [key, value] of catalog(lang)) {
      const original = base.get(key);
      if (original === undefined) continue;
      if (variables(original).join(",") !== variables(value).join(",")) bad.push(`${lang} ${key}: ${variables(value)} ≠ es ${variables(original)}`);
    }
  }
  assert.deepEqual(bad, []);
});
