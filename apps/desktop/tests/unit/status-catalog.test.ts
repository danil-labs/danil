import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { NAMED_ERRORS } from "../../../../packages/features/machines/src/model/fleet/errors.ts";
import { SERVICE_KEYS } from "../../../../packages/features/machines/src/model/router-commands.ts";
import {
  ACTION_LABEL_KEY,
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

function loadLocaleMap(lang: "es" | "en"): Record<string, unknown> {
  const dir = join(DESKTOP_ROOT, `src/locales/${lang}`);
  const merged: Record<string, unknown> = {};
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json") || name === "manifiesto.json") continue;
    Object.assign(merged, JSON.parse(readFileSync(join(dir, name), "utf8")));
  }
  return merged;
}

const ES = loadLocaleMap("es");
const EN = loadLocaleMap("en");

// Claves de `chat.failure.*` que son etiquetas/sufijos de UI, no códigos de estado.
const NON_CODE_CHAT_FAILURE_KEYS = new Set([
  "prefix",
  "retry",
  "reconnect",
  "other_account",
  "top_up",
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

test("G1a: toda clave de fallo, NAMED_ERRORS, SERVICE_KEYS, cli.error.* y contrato tiene entrada en STATUS_CATALOG", () => {
  const catalogMessageKeys = new Set(Object.values(STATUS_CATALOG).map((e) => e.messageKey));

  // 1. `chat.failure.*` (tanto de `chat.json` como de `chat.failure.json`)
  const chatFailureCodes = Object.keys(ES)
    .filter((k) => k.startsWith("chat.failure."))
    .map((k) => k.slice("chat.failure.".length))
    .filter((code) => !NON_CODE_CHAT_FAILURE_KEYS.has(code));
  for (const code of chatFailureCodes) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `chat.failure.${code} falta en STATUS_CATALOG`);
  }

  // 2. `cli.error.*`
  const cliCodes = Object.keys(ES)
    .filter((k) => k.startsWith("cli.error."))
    .map((k) => k.slice("cli.error.".length));
  assert.ok(cliCodes.length >= 30, "debe leer el catálogo real de cli.json");
  for (const code of cliCodes) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `cli.error.${code} falta en STATUS_CATALOG`);
  }

  // 3. `web.machines.*` y `shell.service.*` cubiertos por entradas del catálogo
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

  // 5. Códigos literales del contrato OpenAPI / billing-v2 (si los declara)
  for (const code of extractContractCodes()) {
    assert.ok(Object.hasOwn(STATUS_CATALOG, code), `contract code "${code}" falta en STATUS_CATALOG`);
  }

  // 6. Todo `messageKey` del catálogo existe en `es` y `en`, y toda acción existe en `WORDS`
  for (const [code, entry] of Object.entries(STATUS_CATALOG)) {
    assert.ok(Object.hasOwn(ES, entry.messageKey), `STATUS_CATALOG.${code}.messageKey "${entry.messageKey}" falta en es`);
    assert.ok(Object.hasOwn(EN, entry.messageKey), `STATUS_CATALOG.${code}.messageKey "${entry.messageKey}" falta en en`);
  }
  for (const [action, key] of Object.entries(ACTION_LABEL_KEY)) {
    assert.ok(Object.hasOwn(WORDS.es, key), `ACTION_LABEL_KEY.${action} ("${key}") falta en WORDS.es`);
    assert.ok(Object.hasOwn(WORDS.en, key), `ACTION_LABEL_KEY.${action} ("${key}") falta en WORDS.en`);
  }
});

test("G1b: solo clase error lleva reportable:true y solo unknown es default", () => {
  const validClasses = new Set<string>(STATUS_CLASSES);
  for (const [code, entry] of Object.entries(STATUS_CATALOG)) {
    assert.ok(validClasses.has(entry.clase), `${code} tiene clase fuera del enum cerrado: ${entry.clase}`);
    assert.equal(
      entry.reportable,
      entry.clase === "error",
      `${code} (${entry.clase}) tiene reportable=${entry.reportable}`,
    );
  }

  // Un código desconocido cae únicamente a `unknown` → `error` reportable.
  const unknown = statusOf({ code: "never_seen_before_xyz" });
  assert.equal(unknown.code, "unknown");
  assert.equal(unknown.clase, "error");
  assert.equal(unknown.reportable, true);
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
  const now = new Date(2026, 11, 9, 10, 0).getTime(); // 9 dic 2026 10:00 local
  const sameDay = new Date(2026, 11, 9, 11, 54).getTime();
  const nextMonth = new Date(2027, 0, 2, 11, 54).getTime(); // 2 ene 2027 (dentro de 12 meses)
  const overYear = new Date(2028, 1, 15, 11, 54).getTime(); // 15 feb 2028 (> 12 meses)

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

test("primero manda el productor: status_class, action y retry_after_s del error prevalecen sobre el catálogo", () => {
  const now = 1_796_800_000_000;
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
  assert.equal(fromProducer.action, "other_account");
  assert.equal(fromProducer.resumesAt, now + 15_000);
  assert.equal(statusPresentation(fromProducer).role, "status");

  // Incluso si un código conocido en el catálogo recibe una clase explícita del productor, manda el productor.
  const overridden = statusOf({ code: "machine_timeout", status_class: "transient" });
  assert.equal(overridden.clase, "transient");
  assert.equal(overridden.reportable, false);
});

test("decisiones de producto: machine_starting es transient y sin_saldo siempre ofrece top_up", () => {
  const starting = statusOf({ code: "machine_off", detail: "machine_starting", canWake: true }, { machineName: "Nube", wakes: true });
  assert.equal(starting.code, "machine_starting");
  assert.equal(starting.clase, "transient");
  assert.equal(starting.autoRetry, "until_online");
  assert.equal(starting.reportable, false);
  assert.equal(formatStatusPhrase(starting, "es"), "Encendiendo Nube…");

  const noBalance = statusOfTurn({ clase: "sin_saldo", detail: "402" });
  assert.equal(noBalance.clase, "action_required");
  assert.equal(noBalance.action, "top_up");
  assert.equal(noBalance.secondaryAction, "other_account");
  assert.equal(noBalance.reportable, false);

  const noBalanceSingleAccount = statusOfTurn({ clase: "sin_saldo", detail: "402" }, { hasOtherAccount: false });
  assert.equal(noBalanceSingleAccount.action, "top_up");
  assert.equal(noBalanceSingleAccount.secondaryAction, undefined);

  // `codeOf` desenvuelve chunks, disco lleno, códigos anidados y cierres WS.
  assert.equal(codeOf(new TypeError("Failed to fetch dynamically imported module: https://app.danil.ai/assets/x.js")), "chunk_stale");
  assert.equal(codeOf({ code: "command_failed", detail: { code: "disk_full" } }), "disk_full");
  assert.equal(codeOf({ code: 4001 }), "ws_4001");
});
