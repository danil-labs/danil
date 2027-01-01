/**
 * La frase de un turno detenido (`src/lib/failureNotice.ts`), ahora delegada al
 * catálogo único de `@danil/design`.
 *
 *   node --test apps/mobile/scripts/failure-notice.test.ts
 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test } from "node:test";
import { STATUS_CATALOG, WORDS, formatStatusPhrase, statusOf } from "@danil/design";
import {
  failureGesture,
  failureSentence,
  failureStatus,
  latestFailureSentence,
  mobileErrorStatus,
  noteAfterRead,
  quotaResolves,
  retryTarget,
  retryable,
} from "../src/lib/failureNotice.ts";
import { subtaskNotice } from "../../../packages/features/chat/src/queries/subtask-send.ts";

let mockedLocale = "es";
const expoLocalizationHook = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "expo-localization") {
      return {
        url: "data:text/javascript,export function getLocales() { return [{ languageCode: globalThis.__DANIL_TEST_LOCALE__ ?? 'es' }]; }",
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
after(() => expoLocalizationHook.deregister());

type MobileI18n = typeof import("../src/lib/i18n.ts");

async function loadMobileI18n(locale: "es" | "en"): Promise<MobileI18n> {
  mockedLocale = locale;
  (globalThis as Record<string, unknown>).__DANIL_TEST_LOCALE__ = mockedLocale;
  return (await import(`../src/lib/i18n.ts?test_lang=${locale}`)) as MobileI18n;
}

const es: Record<string, string> = {
  "task.quota.switched": "Se acabó el cupo de {from}; la tarea siguió con {to}.",
  "task.quota.switched_until": "Se acabó el cupo de {from}; la tarea siguió con {to}. {from} vuelve a las {time}.",
  "task.quota.switched_until_day": "Se acabó el cupo de {from}; la tarea siguió con {to}. {from} vuelve el {time}.",
  "task.quota.resumed_account": "Volvió el cupo de {account}; la tarea sigue.",
  "task.quota.resumed": "Volvió el cupo; la tarea sigue.",
};

const say = (key: string, vars: Record<string, string | number> = {}) =>
  (es[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));

test("un turno cortado por límite, pasos, respuesta cortada o disco dice su causa y no la frase genérica", () => {
  for (const clase of ["max_tokens", "max_turn_requests", "respuesta_cortada", "sin_espacio"]) {
    const said = failureSentence({ text: "crudo", meta: "fallo", fallo: { clase, detail: "x" } }, say, 0);
    assert.equal(said, WORDS.es[`chat.failure.${clase}` as keyof typeof WORDS.es], clase);
    assert.ok(said, clase);
  }
  assert.equal(
    failureSentence({ text: "crudo", meta: "fallo", fallo: { clase: "respuesta_cortada", detail: "x" } }, say, 0, "en"),
    "The answer was cut off before it finished.",
  );
  assert.equal(retryable({ meta: "fallo", fallo: { clase: "respuesta_cortada", detail: "x" } }), true);

  // Saldo insuficiente para esta respuesta (clase sin_saldo + motivo aditivo): frase + saldo restante en es y en; saldo cero sigue igual.
  assert.equal(
    failureSentence(
      {
        text: "crudo",
        meta: "fallo",
        fallo: {
          clase: "sin_saldo",
          motivo: "insufficient_funds_for_request",
          detail: "402",
          available_mxn_micro: "2500000",
        },
      },
      say,
      0,
      "es",
    ),
    "Tu saldo no alcanza para esta respuesta. Te quedan 2.5 créditos.",
  );
  assert.equal(
    failureSentence(
      {
        text: "crudo",
        meta: "fallo",
        fallo: {
          clase: "sin_saldo",
          motivo: "insufficient_funds_for_request",
          detail: "402",
          available_mxn_micro: "1000000",
        },
      },
      say,
      0,
      "en",
    ),
    "Your balance isn't enough for this answer. You have 1 credit left.",
  );
  assert.equal(
    failureSentence(
      {
        text: "crudo",
        meta: "fallo",
        fallo: {
          clase: "sin_saldo",
          motivo: "insufficient_credits",
          detail: "402",
          available_mxn_micro: "0",
        },
      },
      say,
      0,
      "es",
    ),
    "Se acabó el saldo de esta cuenta.",
  );
});

test("el cupo agotado dice la frase aprobada, sin '..' ni año <12m, y cuándo sigue sola", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const alone = failureSentence({ text: "crudo", meta: "fallo", fallo: { clase: "sin_cupo", detail: "429" } }, say, now);
  assert.equal(alone, "Se acabó el cupo de esta cuenta.");

  const continuesAt = new Date(2027, 0, 2, 11, 54).getTime();
  const waiting = failureSentence(
    { text: "crudo", meta: "fallo", fallo: { clase: "sin_cupo", detail: "429", vuelve_en: continuesAt - 60_000, resumes_at: continuesAt, reintentos: 5 } },
    say,
    now,
  );
  assert.match(waiting ?? "", /^Se acabó el cupo de esta cuenta\. Sigue sola el .+ a las /);
  assert.doesNotMatch(waiting ?? "", /\.\./);
  assert.doesNotMatch(waiting ?? "", /2027/);
  assert.match(waiting ?? "", /5/);
  assert.doesNotMatch(waiting ?? "", /Vuelve a las/);
  assert.doesNotMatch(waiting ?? "", /crudo/);
});

test("un fallo sin clase conserva el texto; una interrupción es info y no error del proveedor", () => {
  const raw = "Claude no terminó este turno — salió con código 1: boom";
  assert.equal(failureSentence({ text: raw, meta: "fallo" }, say), raw);
  assert.equal(failureSentence({ text: raw, meta: "fallo", fallo: { clase: "desconocido", detail: "código 1" } }, say), raw);
  const interrupted = failureStatus({ text: "Turno interrumpido. Quedó a medias.", meta: "fallo", role: "system" });
  assert.equal(interrupted?.clase, "info");
  assert.equal(failureSentence({ text: "Turno interrumpido. Quedó a medias.", meta: "fallo", role: "system" }, say), "Interrumpido.");
  assert.equal(failureSentence({ text: "hola" }, say), null);
});

test("la hora de otro día lleva día, omite el año dentro de 12 meses y lo muestra >12 meses", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const prose = (at: number) => failureSentence({ meta: "fallo", fallo: { clase: "sin_cupo", detail: "429", vuelve_en: at } }, say, now) ?? "";
  const week = prose(new Date(2026, 11, 16, 11, 0).getTime());
  assert.match(week, /Vuelve el .+ a las /);
  assert.doesNotMatch(week, /2026/);
  const overYear = prose(new Date(2028, 1, 15, 11, 0).getTime());
  assert.match(overYear, /2028/);
  const sameDay = prose(new Date(2026, 11, 9, 23, 50).getTime());
  assert.match(sameDay, /Vuelve a las /);
  assert.doesNotMatch(sameDay, /2026/);
});

test("el gesto del cupo es otra cuenta, sin_saldo es comprar créditos y reintentar no se ofrece", () => {
  assert.deepEqual(failureGesture("sin_cupo"), { action: "switch_account", key: "chat.failure.other_account" });
  assert.deepEqual(failureGesture("sin_saldo"), { action: "top_up", key: "chat.failure.top_up" });
  assert.deepEqual(failureGesture("saldo_incompleto"), { action: "top_up", key: "chat.failure.top_up" });
  assert.equal(
    failureSentence({ text: "crudo", meta: "fallo", fallo: { clase: "saldo_incompleto", detail: "x" } }, say, 0, "es"),
    "Tu saldo no alcanzó para la respuesta completa.",
  );
  assert.equal(
    failureSentence({ text: "crudo", meta: "fallo", fallo: { clase: "saldo_incompleto", detail: "x" } }, say, 0, "en"),
    "Your balance wasn't enough for the full answer.",
  );
  assert.deepEqual(failureGesture("credencial"), { action: "reauth", key: "chat.failure.reconnect" });
  for (const clase of ["proveedor_caido", "sin_red", "tope_de_gasto", "desconocido", undefined]) {
    assert.equal(failureGesture(clase), null);
  }
  assert.equal(quotaResolves("sin_cupo"), true);
  assert.equal(quotaResolves("credencial"), false);
});

test("la línea del cupo dice con qué cuenta siguió", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  assert.equal(
    failureSentence({ meta: "cupo", quota: { from: "Cuenta 1", to: "Cuenta 2" } }, say, now),
    "Se acabó el cupo de Cuenta 1; la tarea siguió con Cuenta 2.",
  );
  assert.equal(failureSentence({ meta: "cupo", quota: { from: "Cuenta 1" } }, say, now), "Volvió el cupo de Cuenta 1; la tarea sigue.");
  const today = failureSentence({ meta: "cupo", quota: { from: "Cuenta 1", to: "Cuenta 2", until: new Date(2026, 11, 9, 23, 50).getTime() } }, say, now) ?? "";
  assert.match(today, /vuelve a las/);
  assert.doesNotMatch(today, /\.\./);
});

test("el aviso usa el fallo más reciente", () => {
  assert.equal(
    latestFailureSentence(
      [
        { meta: "fallo", fallo: { clase: "sin_red", detail: "dns" } },
        { meta: "fallo", fallo: { clase: "sin_cupo", detail: "429" } },
      ],
      say,
    ),
    "Se acabó el cupo de esta cuenta.",
  );
});

test("«Reintentar» solo en el fallo vigente con clase error, y reenvía el último texto", () => {
  const lines = [
    { key: "u1", kind: "message", role: "user", text: "primer intento" },
    { key: "f1", kind: "message", role: "system", meta: "fallo", text: "boom" },
  ];
  assert.deepEqual(retryTarget(lines), { key: "f1", prompt: "primer intento" });
  assert.equal(
    retryTarget([
      ...lines,
      { key: "u2", kind: "message", role: "user", text: "segundo" },
      { key: "f2", kind: "message", role: "system", meta: "fallo", fallo: { clase: "sin_cupo", detail: "429" } },
    ]),
    null,
  );
});

test("regresión real i18n: turno interrumpido con status_class='info' resuelve sin lanzar en es y en", async () => {
  const failingTurn = { role: "system", meta: "fallo", status_class: "info", text: "Interrumpido." };
  const now = new Date(2026, 11, 9, 10, 0).getTime();

  for (const [locale, expected] of [
    ["es", "Interrumpido."],
    ["en", "Interrupted."],
  ] as const) {
    const i18n = await loadMobileI18n(locale);
    assert.equal(i18n.lang, locale);
    assert.equal(failureSentence(failingTurn, i18n.sayPhrase, now, locale), expected);
    assert.equal(latestFailureSentence([failingTurn], i18n.sayPhrase, now, locale), expected);
    // Incluso si alguien pasara `t` directamente, nunca lanza por clave ausente en `catalog`.
    assert.equal(
      failureSentence(failingTurn, (k, vars) => i18n.t(k as Parameters<typeof i18n.t>[0], vars), now, locale),
      expected,
    );
  }
});

test("regresión real i18n: todos los códigos de STATUS_CATALOG resuelven sin lanzar en es y en", async () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const entries = Object.entries(STATUS_CATALOG);
  assert.ok(entries.length > 0, "STATUS_CATALOG no debe estar vacío");

  for (const locale of ["es", "en"] as const) {
    const i18n = await loadMobileI18n(locale);
    for (const [code, entry] of entries) {
      const fromTurn = failureSentence(
        { role: "system", meta: "fallo", fallo: { clase: code, detail: "" } },
        i18n.sayPhrase,
        now,
        locale,
      );
      assert.equal(typeof fromTurn, "string", `${locale}/${code}: failureSentence debe devolver string`);
      assert.ok((fromTurn ?? "").length > 0, `${locale}/${code}: failureSentence no debe estar vacío`);

      const status = statusOf({ code }, { lang: locale, machineName: "Nube" });
      const formatted = formatStatusPhrase(status, locale, { say: i18n.sayPhrase, now });
      assert.equal(typeof formatted, "string", `${locale}/${code}: formatStatusPhrase debe devolver string`);
      assert.ok(formatted.length > 0, `${locale}/${code}: formatStatusPhrase no debe estar vacío`);

      const directT = i18n.t(entry.messageKey as Parameters<typeof i18n.t>[0]);
      assert.equal(typeof directT, "string", `${locale}/${code}: t(${entry.messageKey}) no debe lanzar`);
      assert.ok(directT.length > 0, `${locale}/${code}: t(${entry.messageKey}) no debe estar vacío`);
    }
  }
});

test("regresión real i18n: t() cae a WORDS y a la clave desconocida sin lanzar, y sayPhrase cumple el contrato de lookupWord", async () => {
  for (const locale of ["es", "en"] as const) {
    const i18n = await loadMobileI18n(locale);
    // Clave presente solo en WORDS (no en el catálogo local móvil).
    assert.equal(i18n.hasKey("chat.failure.interrupted"), false);
    assert.equal(
      i18n.t("chat.failure.interrupted" as Parameters<typeof i18n.t>[0]),
      WORDS[locale]["chat.failure.interrupted"],
    );
    assert.equal(
      i18n.t("chat.failure.sin_cupo" as Parameters<typeof i18n.t>[0]),
      WORDS[locale]["chat.failure.sin_cupo"],
    );
    // `sayPhrase` devuelve la clave tal cual cuando no está en `catalog`, para que `lookupWord` resuelva `WORDS[lang]`.
    assert.equal(i18n.sayPhrase("chat.failure.interrupted"), "chat.failure.interrupted");
    // Clave en el catálogo móvil: `sayPhrase` la traduce con variables.
    assert.equal(i18n.hasKey("task.quota.switched"), true);
    assert.equal(
      i18n.sayPhrase("task.quota.switched", { from: "A", to: "B" }),
      locale === "es"
        ? "Límite alcanzado en A · continuó con B"
        : "Limit reached on A · continued with B",
    );
    // Clave desconocida (ni en `catalog` ni en `WORDS`): nunca lanza y devuelve la clave.
    const unknownKey = "unknown.nonexistent.key";
    assert.equal(i18n.hasKey(unknownKey), false);
    assert.equal(i18n.t(unknownKey as Parameters<typeof i18n.t>[0]), unknownKey);
    assert.equal(i18n.sayPhrase(unknownKey), unknownKey);
    // Claves del RootErrorBoundary presentes en ambos idiomas.
    for (const key of [
      "error_boundary.title",
      "error_boundary.detail",
      "error_boundary.retry",
      "error_boundary.home",
    ] as const) {
      assert.equal(i18n.hasKey(key), true, `${locale}: falta ${key}`);
      assert.ok(i18n.t(key).length > 0, `${locale}: ${key} vacío`);
    }
  }
});

test("/m/ no enseña JSON, pilas ni códigos: una frase, y lo crudo al detalle", async () => {
  const { mobileErrorStatus } = await import("../src/lib/failureNotice.ts");
  const opts = { hasKey: () => false, translate: (key: string, vars?: Record<string, string | number>) => `${key}|${vars?.detail ?? ""}` };
  const thrown = Object.assign(new Error('nuevo_codigo: {"trace":"x"}'), { code: "nuevo_codigo", detail: "executor_other_thing" });
  const status = mobileErrorStatus(thrown, { lang: "es" }, opts);
  assert.doesNotMatch(formatStatusPhrase(status, "es"), /[{}]|executor_|nuevo_codigo/);
  assert.match(status.detail, /executor_other_thing/);
  assert.equal(mobileErrorStatus(new Error("No hay red en este momento"), { lang: "es" }, opts).what, "task.error|No hay red en este momento");
  const line = failureStatus({ text: '{"code":"x"}', meta: "fallo" })!;
  assert.doesNotMatch(formatStatusPhrase(line, "es"), /[{}]/);
  assert.equal(line.detail, '{"code":"x"}');
});

test("fallos permanentes de reanudación (chat.resume.home_changed / missing) nunca ofrecen Reintentar en /m/", () => {
  for (const code of ["chat.resume.home_changed", "chat.resume.missing"] as const) {
    for (const msg of [
      { text: code, meta: "fallo", status_class: "error" as const },
      { text: code, meta: "fallo" },
      { text: WORDS.es[code], meta: "fallo", status_class: "error" as const },
      { text: WORDS.en[code], meta: "fallo", status_class: "error" as const },
      { text: code, meta: "fallo", status_class: "error" as const, fallo: { clase: "desconocido", detail: "" } },
    ]) {
      const st = failureStatus(msg, { lang: "es" });
      assert.ok(st, code);
      assert.equal(st.code, code);
      assert.equal(st.clase, "action_required");
      assert.equal(st.action, "new_task");
      assert.equal(st.reportable, false);
      assert.equal(retryable(msg), false);
    }
  }
});

test("leer la conversación no borra el aviso de una subtarea que no recibió el mensaje", () => {
  const status = (error: unknown) => mobileErrorStatus(error, { lang: "es" }, { hasKey: (key) => key in WORDS.es, translate: (key) => key });
  for (const kind of ["saved", "unknown"] as const) {
    const note = status(subtaskNotice(kind));
    assert.notEqual(note.clase, "error");
    assert.equal(noteAfterRead(note, true), note, kind);
    assert.equal(noteAfterRead(note, false), null, "la primera lectura empieza sin avisos");
  }
  const off = status({ code: "machine_off" });
  assert.notEqual(off.clase, "error");
  assert.equal(noteAfterRead(off, true), null, "el de la máquina se resuelve al leerla");
  const failed = status({ code: "command_failed", detail: "x" });
  assert.equal(failed.clase, "error");
  assert.equal(noteAfterRead(failed, true), failed);
});
