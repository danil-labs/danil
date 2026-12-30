import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NAMED_ERRORS } from "../../../../packages/features/machines/src/model/fleet/errors.ts";
import { SERVICE_KEYS } from "../../../../packages/features/machines/src/model/router-commands.ts";
import {
  ACTION_LABEL_KEY,
  CLASS_FALLBACK_MESSAGE_KEY,
  CLIENT_ONLY_STATUS_CODES,
  CONTRACT_STATUS_ACTIONS,
  STATUS_CATALOG,
  STATUS_CLASSES,
  codeOf,
  formatQuotaResume,
  formatStatusPhrase,
  statusOf,
  statusOfTurn,
  statusPresentation,
} from "../../../../packages/ui/src/lib/status/index.ts";
import { WORDS } from "../../../../packages/ui/src/words.ts";

const DESKTOP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const REPO_ROOT = join(DESKTOP_ROOT, "../..");

/** Archivos excluidos del trozo de arranque (`ARRANQUE` en `packages/ui/src/locales/catalogs.ts`). */
function isBootLocaleFile(filename: string): boolean {
  if (!filename.endsWith(".json") || filename === "manifiesto.json") return false;
  const base = filename.slice(0, -".json".length);
  if (
    base === "danil"
    || base === "work"
    || base === "settings"
    || base.startsWith("settings.")
    || base === "onboarding"
    || base.startsWith("onboarding.ai.")
    || base === "setup"
    || base === "workspaces.consent.free_models"
    || base === "chat.session_model"
    || base === "chat.handover.confirm"
  ) {
    return false;
  }
  return true;
}

function loadLocaleMap(lang: "es" | "en", bootOnly = false): Record<string, unknown> {
  const dir = join(DESKTOP_ROOT, `src/locales/${lang}`);
  const merged: Record<string, unknown> = {};
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json") || name === "manifiesto.json") continue;
    if (bootOnly && !isBootLocaleFile(name)) continue;
    Object.assign(merged, JSON.parse(readFileSync(join(dir, name), "utf8")));
  }
  return merged;
}

const ES = loadLocaleMap("es");
const BOOT_ES = loadLocaleMap("es", true);
const BOOT_EN = loadLocaleMap("en", true);

type StatusRegistryFile = {
  schema_version: number;
  status_classes: string[];
  actions: string[];
  codes: Record<string, { status_class: string; action?: string; retryable?: boolean }>;
};

const CONTRACT_REGISTRY: StatusRegistryFile = JSON.parse(
  readFileSync(join(REPO_ROOT, "contracts/status-class-v1/registry.json"), "utf8"),
);

// Claves de `chat.failure.*` que son etiquetas/sufijos de UI, no códigos de estado.
const NON_CODE_CHAT_FAILURE_KEYS = new Set([
  "prefix",
  "retry",
  "reconnect",
  "other_account",
  "top_up",
  "balance_left",
  "balance_left_one",
  "switch_lighter_model",
  "switched_model",
  "retries",
  "saved",
  "resumes_at",
  "resumes_today",
  "resumes_day",
  "back_at",
  "back_today",
  "back_day",
]);

const NON_CODE_WEB_MACHINE_KEYS = new Set([
  "create_on",
  "wake_action",
  "queued_progress",
  "none_for_workspace",
  "unavailable",
  "workspace_refused",
  "start_failed",
  "starting_read",
  "off_wakes",
]);

const NON_CODE_SHELL_SERVICE_KEYS = new Set([
  "machine_off",
  "machine_starting",
  "version",
]);

function extractContractCodes(): string[] {
  const contractDir = join(REPO_ROOT, "packages/platform-client/contract");
  const found = new Set<string>();
  const walkFiles = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walkFiles(full);
      else if (entry.name.endsWith(".json")) {
        const raw = readFileSync(full, "utf8");
        for (const m of raw.matchAll(/"code"\s*:\s*"([a-z][a-z0-9_]+)"/g)) found.add(m[1]);
        const json = JSON.parse(raw) as unknown;
        const walkJson = (node: unknown) => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) {
            for (const item of node) walkJson(item);
            return;
          }
          const rec = node as Record<string, unknown>;
          if (rec.code && typeof rec.code === "object") {
            const c = rec.code as Record<string, unknown>;
            if (typeof c.const === "string") found.add(c.const);
            if (Array.isArray(c.enum)) {
              for (const val of c.enum) if (typeof val === "string") found.add(val);
            }
          }
          for (const val of Object.values(rec)) walkJson(val);
        };
        walkJson(json);
      }
    }
  };
  walkFiles(contractDir);
  return [...found].sort();
}

test("G4: paridad 100% entre STATUS_CATALOG y contracts/status-class-v1/registry.json", () => {
  assert.deepEqual([...STATUS_CLASSES], CONTRACT_REGISTRY.status_classes);
  assert.deepEqual([...CONTRACT_STATUS_ACTIONS], CONTRACT_REGISTRY.actions);

  const registryCodes = Object.entries(CONTRACT_REGISTRY.codes);
  assert.ok(registryCodes.length >= 170, "el registro vendorizado debe traer el catálogo completo");

  for (const [code, spec] of registryCodes) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `código del contrato "${code}" falta en STATUS_CATALOG`);
    const entry = STATUS_CATALOG[code];
    assert.equal(entry.clase, spec.status_class, `${code}: clase en catálogo (${entry.clase}) difiere del contrato (${spec.status_class})`);
    assert.equal(entry.retryable, Boolean(spec.retryable), `${code}: retryable difiere del contrato`);
    if (spec.action) {
      assert.equal(entry.action, spec.action, `${code}: action en catálogo (${entry.action}) difiere del contrato (${spec.action})`);
    }
  }

  for (const action of CONTRACT_REGISTRY.actions) {
    assert.ok(Object.hasOwn(ACTION_LABEL_KEY, action), `acción del contrato "${action}" falta en ACTION_LABEL_KEY`);
  }

  // Ningún código solo-cliente debe duplicar un código ya publicado en `registry.json`.
  for (const clientCode of Object.keys(CLIENT_ONLY_STATUS_CODES)) {
    assert.ok(
      !Object.hasOwn(CONTRACT_REGISTRY.codes, clientCode),
      `CLIENT_ONLY_STATUS_CODES.${clientCode} ya existe en registry.json: quitar código muerto`,
    );
  }
});

test("G1a: toda clave de fallo, NAMED_ERRORS, SERVICE_KEYS, cli.error.* y contrato tiene entrada disponible al arrancar", () => {
  const catalogMessageKeys = new Set(Object.values(STATUS_CATALOG).map((e) => e.messageKey));

  // 1. `chat.failure.*`
  const chatFailureCodes = Object.keys(ES)
    .filter((k) => k.startsWith("chat.failure."))
    .map((k) => k.slice("chat.failure.".length))
    .filter((code) => !NON_CODE_CHAT_FAILURE_KEYS.has(code));
  for (const code of chatFailureCodes) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `chat.failure.${code} falta en STATUS_CATALOG`);
  }

  // 2. `cli.error.*` (y debe estar en el trozo de arranque `BOOT_ES`/`BOOT_EN`)
  const cliCodes = Object.keys(ES)
    .filter((k) => k.startsWith("cli.error."))
    .map((k) => k.slice("cli.error.".length));
  assert.ok(cliCodes.length >= 30, "debe leer el catálogo real de cli.json");
  for (const code of cliCodes) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `cli.error.${code} falta en STATUS_CATALOG`);
    assert.ok(Object.hasOwn(BOOT_ES, `cli.error.${code}`), `cli.error.${code} debe viajar en el arranque (es)`);
    assert.ok(Object.hasOwn(BOOT_EN, `cli.error.${code}`), `cli.error.${code} debe viajar en el arranque (en)`);
  }

  // 3. `web.machines.*` y `shell.service.*`
  for (const key of Object.keys(ES).filter((k) => k.startsWith("web.machines."))) {
    const sub = key.slice("web.machines.".length);
    if (NON_CODE_WEB_MACHINE_KEYS.has(sub)) continue;
    assert.ok(catalogMessageKeys.has(key), `${key} no tiene entrada en STATUS_CATALOG`);
  }
  for (const key of Object.keys(ES).filter((k) => k.startsWith("shell.service."))) {
    const sub = key.slice("shell.service.".length);
    if (NON_CODE_SHELL_SERVICE_KEYS.has(sub)) continue;
    assert.ok(catalogMessageKeys.has(key), `${key} no tiene entrada en STATUS_CATALOG`);
  }

  // 4. `NAMED_ERRORS` y `SERVICE_KEYS`
  for (const code of NAMED_ERRORS) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `NAMED_ERRORS "${code}" falta en STATUS_CATALOG`);
  }
  for (const code of Object.keys(SERVICE_KEYS)) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `SERVICE_KEYS "${code}" falta en STATUS_CATALOG`);
  }

  // 5. Códigos literales del contrato OpenAPI / billing-v2
  for (const code of extractContractCodes()) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `contract code "${code}" falta en STATUS_CATALOG`);
  }

  // 6. Todo `messageKey` del catálogo y toda frase de respaldo existen EN EL ARRANQUE (`es` y `en`) o en `WORDS`.
  for (const [code, entry] of Object.entries(STATUS_CATALOG)) {
    const inBootEs = Object.hasOwn(BOOT_ES, entry.messageKey) || Object.hasOwn(WORDS.es, entry.messageKey);
    const inBootEn = Object.hasOwn(BOOT_EN, entry.messageKey) || Object.hasOwn(WORDS.en, entry.messageKey);
    assert.ok(inBootEs, `STATUS_CATALOG.${code}.messageKey "${entry.messageKey}" no está en el arranque (es) ni en WORDS`);
    assert.ok(inBootEn, `STATUS_CATALOG.${code}.messageKey "${entry.messageKey}" no está en el arranque (en) ni en WORDS`);
  }
  for (const [clase, key] of Object.entries(CLASS_FALLBACK_MESSAGE_KEY)) {
    assert.ok(Object.hasOwn(BOOT_ES, key) && Object.hasOwn(WORDS.es, key), `fallback ${clase} ("${key}") falta en arranque/WORDS es`);
    assert.ok(Object.hasOwn(BOOT_EN, key) && Object.hasOwn(WORDS.en, key), `fallback ${clase} ("${key}") falta en arranque/WORDS en`);
  }
  for (const [action, key] of Object.entries(ACTION_LABEL_KEY)) {
    assert.ok(Object.hasOwn(WORDS.es, key), `ACTION_LABEL_KEY.${action} ("${key}") falta en WORDS.es`);
    assert.ok(Object.hasOwn(WORDS.en, key), `ACTION_LABEL_KEY.${action} ("${key}") falta en WORDS.en`);
  }
});

test("G1b: solo clase error lleva reportable:true y no adivina códigos dentro de texto libre", () => {
  const validClasses = new Set<string>(STATUS_CLASSES);
  for (const [code, entry] of Object.entries(STATUS_CATALOG)) {
    assert.ok(validClasses.has(entry.clase), `${code} tiene clase fuera del enum cerrado: ${entry.clase}`);
    assert.equal(
      entry.reportable,
      entry.clase === "error",
      `${code} (${entry.clase}) tiene reportable=${entry.reportable}`,
    );
  }

  // Casos negativos obligatorios: texto libre con palabras del catálogo NUNCA se clasifica como estado calmo.
  const freeTextCases: unknown[] = [
    new Error("moving the attachment failed: EACCES"),
    new Error("the provider account is suspended"),
    new Error("permission revoked while writing file"),
    "moving the file failed",
    { code: "never_seen_before_xyz" },
  ];
  for (const input of freeTextCases) {
    const status = statusOf(input);
    assert.equal(status.code, "unknown", `no debe adivinar código en ${String(input)}`);
    assert.equal(status.clase, "error", `debe caer en error: ${String(input)}`);
    assert.equal(status.reportable, true);
  }

  // `Error.message` sí se lee SOLO cuando coincide exactamente con un código del catálogo (`new Error("machine_stopped")`).
  assert.equal(codeOf(new Error("machine_stopped")), "machine_stopped");
  assert.equal(codeOf(new Error("machine_lost")), "machine_lost");
  assert.equal(codeOf(new Error("moving the attachment failed: EACCES")), null);
  assert.equal(codeOf(new Error("machine_stopped while reading")), null);

  // `statusOfTurn` nunca clasifica usando `detail` (solo sirve como diagnóstico).
  for (const detail of ["stderr: moving to fallback model", "machine_starting", "suspended"]) {
    const turn = statusOfTurn({ clase: "nueva_clase_motor", detail });
    assert.equal(turn.code, "unknown");
    assert.equal(turn.clase, "error");
    assert.equal(turn.detail, detail);
  }
});

test("G1c: toda entrada con clase !== error usa role=status, sin prefijo ni detalle", () => {
  for (const [code, entry] of Object.entries(STATUS_CATALOG)) {
    const status = statusOf({ code, detail: "diagnostico-tecnico" }, { machineName: "Nube", wakes: true });
    const ui = statusPresentation(status);
    if (entry.clase !== "error") {
      assert.equal(ui.role, "status", `${code} (${entry.clase}) no debe usar role="alert"`);
      assert.equal(ui.showPrefix, false, `${code} (${entry.clase}) no debe llevar «Hubo un error:»`);
      assert.equal(ui.showDetail, false, `${code} (${entry.clase}) no debe mostrar detalle para reportar`);
    } else {
      assert.equal(ui.role, "alert", `${code} (error) debe usar role="alert"`);
      assert.equal(ui.showPrefix, true, `${code} (error) debe llevar prefijo de error`);
    }
  }
});

test("G1d: quota_limit con resumesAt nunca produce '..' ni 'a las <fecha>' ni año dentro de 12 meses", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const sameDay = new Date(2026, 11, 9, 11, 54).getTime();
  const nextMonth = new Date(2027, 0, 2, 11, 54).getTime();
  const overYear = new Date(2028, 1, 15, 11, 54).getTime();

  for (const locale of ["es-MX", "es-ES"]) {
    const sSame = formatStatusPhrase(
      statusOfTurn({ clase: "sin_cupo", detail: "429", resumes_at: sameDay }, { now }),
      "es",
      { now, locale },
    );
    assert.ok(!sSame.includes(".."), `doble punto en mismo día (${locale}): ${sSame}`);
    assert.match(sSame, /^Se acabó el cupo de esta cuenta\. Sigue sola a las /);
    assert.doesNotMatch(sSame, /2026|2027/, `sobra el año el mismo día: ${sSame}`);

    const sNext = formatStatusPhrase(
      statusOfTurn({ clase: "sin_cupo", detail: "429", resumes_at: nextMonth }, { now }),
      "es",
      { now, locale },
    );
    assert.ok(!sNext.includes(".."), `doble punto en otro día (${locale}): ${sNext}`);
    assert.doesNotMatch(sNext, /a las \d+ [a-z]/i, `«a las <fecha>» en (${locale}): ${sNext}`);
    assert.doesNotMatch(sNext, /2027/, `sobra el año dentro de 12 meses (${locale}): ${sNext}`);
    assert.match(sNext, /^Se acabó el cupo de esta cuenta\. Sigue sola el .+ a las /);

    const sFar = formatQuotaResume(overYear, "es", { now, locale });
    assert.ok(!sFar.includes(".."), `doble punto >12 meses (${locale}): ${sFar}`);
    assert.match(sFar, /2028/, `falta el año cuando pasa de 12 meses (${locale}): ${sFar}`);
  }

  const sEn = formatStatusPhrase(
    statusOfTurn({ clase: "sin_cupo", detail: "429", resumes_at: nextMonth }, { now }),
    "en",
    { now, locale: "en-US" },
  );
  assert.ok(!sEn.includes(".."), `double dot in en-US: ${sEn}`);
  assert.doesNotMatch(sEn, /2027/, `year should be omitted within 12 months in en-US: ${sEn}`);
  assert.match(sEn, /^This account is out of quota\. Resumes on its own on .+ at /);
});

test("primero manda el productor y un código desconocido con clase calma usa frase de esa clase", () => {
  const now = 1_796_800_000_000;
  for (const calmClass of ["transient", "quota_limit", "info", "action_required"] as const) {
    const unknownCalm = statusOf({ code: "brand_new_code", status_class: calmClass }, { now });
    assert.equal(unknownCalm.clase, calmClass);
    assert.equal(unknownCalm.reportable, false);
    assert.equal(unknownCalm.action, undefined);
    assert.deepEqual(unknownCalm.what, { clave: CLASS_FALLBACK_MESSAGE_KEY[calmClass] });
    const phraseEs = formatStatusPhrase(unknownCalm, "es");
    assert.doesNotMatch(phraseEs, /soporte|No se pudo completar/i, `frase de error en ${calmClass}: ${phraseEs}`);
  }

  const fromProducer = statusOf(
    {
      code: "future_producer_code",
      status_class: "transient",
      action: "switch_account",
      retry_after_s: 15,
    },
    { now },
  );
  assert.equal(fromProducer.clase, "transient");
  assert.equal(fromProducer.reportable, false);
  assert.equal(fromProducer.action, "switch_account");
  assert.equal(fromProducer.resumesAt, now + 15_000);
  assert.equal(statusPresentation(fromProducer).role, "status");

  const overridden = statusOf({ code: "machine_timeout", status_class: "transient" });
  assert.equal(overridden.clase, "transient");
  assert.equal(overridden.reportable, false);
});

test("decisiones de producto: machine_starting es transient y sin_saldo ofrece top_up (+ switch_account solo si hay otra cuenta)", () => {
  const starting = statusOf({ code: "machine_off", detail: "machine_starting", canWake: true }, { machineName: "Nube", wakes: true });
  assert.equal(starting.code, "machine_starting");
  assert.equal(starting.clase, "transient");
  assert.equal(starting.autoRetry, "until_online");
  assert.equal(starting.reportable, false);
  assert.equal(formatStatusPhrase(starting, "es"), "Encendiendo Nube…");

  const noBalanceUnknownAccounts = statusOfTurn({ clase: "sin_saldo", detail: "402" });
  assert.equal(noBalanceUnknownAccounts.clase, "action_required");
  assert.equal(noBalanceUnknownAccounts.action, "top_up");
  assert.equal(noBalanceUnknownAccounts.secondaryAction, undefined);
  assert.equal(noBalanceUnknownAccounts.reportable, false);

  const noBalanceSingleAccount = statusOfTurn({ clase: "sin_saldo", detail: "402" }, { hasOtherAccount: false });
  assert.equal(noBalanceSingleAccount.action, "top_up");
  assert.equal(noBalanceSingleAccount.secondaryAction, undefined);

  const noBalanceMultiAccount = statusOfTurn({ clase: "sin_saldo", detail: "402" }, { hasOtherAccount: true });
  assert.equal(noBalanceMultiAccount.action, "top_up");
  assert.equal(noBalanceMultiAccount.secondaryAction, "switch_account");

  // `codeOf` desenvuelve chunks, disco lleno, códigos anidados y cierres WS con el nombre del contrato.
  assert.equal(codeOf(new TypeError("Failed to fetch dynamically imported module: https://app.danil.ai/assets/x.js")), "chunk_stale");
  assert.equal(codeOf({ code: "command_failed", detail: { code: "disk_full" } }), "disk_full");
  assert.equal(codeOf({ code: 4001 }), "ws_close_4001");
  assert.equal(codeOf("ws_4001"), "ws_close_4001");
  assert.equal(codeOf("history.error.busy"), "history_busy");

  // `workspace_forbidden` explica falta de acceso al espacio sin afirmar que la organización no tiene workspace listo.
  const wsForbidden = statusOf({ code: "workspace_forbidden" });
  assert.equal(wsForbidden.clase, "action_required");
  assert.equal(wsForbidden.action, "select_workspace");
  assert.equal(
    formatStatusPhrase(wsForbidden, "es"),
    "No tienes acceso a este workspace. Elige otro o pide acceso a quien administra tu organización.",
  );
  assert.equal(
    formatStatusPhrase(wsForbidden, "en"),
    "You don't have access to this workspace. Choose another one or ask your organization admin for access.",
  );
  const wsSelect = statusOf({ code: "workspace_selection_required" });
  assert.equal(typeof wsSelect.what === "object" ? wsSelect.what.clave : "", "web.billing_v2.error_org_not_ready");
});
