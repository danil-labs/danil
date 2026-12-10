#!/usr/bin/env node
/**
 * Genera `packages/ui/src/lib/status/registry.ts` desde el contrato vendorizado
 * `contracts/status-class-v1/registry.json` (`danil-contracts`).
 *
 * Mantiene el archivo en TS puro para que funcione igual en Vite, Node
 * (`--experimental-strip-types`) y Metro/Expo (`@danil/design`) sin depender
 * de import attributes ni de watchFolders fuera de `packages/`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REGISTRY_JSON = fileURLToPath(
  new URL("../../../contracts/status-class-v1/registry.json", import.meta.url),
);
const PIN_FILE = fileURLToPath(
  new URL("../../../contracts/status-class-v1/PIN", import.meta.url),
);
const OUTPUT_TS = fileURLToPath(
  new URL("../src/lib/status/registry.ts", import.meta.url),
);

const registry = JSON.parse(readFileSync(REGISTRY_JSON, "utf8"));
const pin = readFileSync(PIN_FILE, "utf8").trim();

const formatKey = (key) => (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? key : JSON.stringify(key));

const lines = [
  "/**",
  ` * Generado desde \`contracts/status-class-v1/registry.json\` (danil-contracts @ ${pin.slice(0, 12)}).`,
  " * No editar a mano: regenerar con `node packages/ui/scripts/sync-status-registry.mjs`.",
  " */",
  "",
  `export const STATUS_CLASSES = ${JSON.stringify(registry.status_classes)} as const;`,
  "export type StatusClass = (typeof STATUS_CLASSES)[number];",
  "",
  `export const CONTRACT_STATUS_ACTIONS = ${JSON.stringify(registry.actions)} as const;`,
  "export type ContractStatusAction = (typeof CONTRACT_STATUS_ACTIONS)[number];",
  "",
  "export type ContractStatusSpec = {",
  "  readonly status_class: StatusClass;",
  "  readonly action?: ContractStatusAction;",
  "  readonly retryable: boolean;",
  "};",
  "",
  "export const CONTRACT_STATUS_CODES: Readonly<Record<string, ContractStatusSpec>> = {",
];

for (const code of Object.keys(registry.codes).sort()) {
  const spec = registry.codes[code];
  const fields = [`status_class: ${JSON.stringify(spec.status_class)}`];
  if (spec.action) fields.push(`action: ${JSON.stringify(spec.action)}`);
  fields.push(`retryable: ${Boolean(spec.retryable)}`);
  lines.push(`  ${formatKey(code)}: { ${fields.join(", ")} },`);
}

lines.push("};", "");

writeFileSync(OUTPUT_TS, lines.join("\n"));
console.log(`Generado ${OUTPUT_TS} con ${Object.keys(registry.codes).length} códigos (${pin.slice(0, 12)}).`);
