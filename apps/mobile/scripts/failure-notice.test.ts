/**
 * La frase de un turno detenido (`src/lib/failureNotice.ts`), ahora delegada al
 * catálogo único de `@danil/design`.
 *
 *   node --test apps/mobile/scripts/failure-notice.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  failureGesture,
  failureSentence,
  failureStatus,
  latestFailureSentence,
  quotaResolves,
  retryTarget,
} from "../src/lib/failureNotice.ts";

const es: Record<string, string> = {
  "task.quota.switched": "Se acabó el cupo de {from}; la tarea siguió con {to}.",
  "task.quota.switched_until": "Se acabó el cupo de {from}; la tarea siguió con {to}. {from} vuelve a las {time}.",
  "task.quota.switched_until_day": "Se acabó el cupo de {from}; la tarea siguió con {to}. {from} vuelve el {time}.",
  "task.quota.resumed_account": "Volvió el cupo de {account}; la tarea sigue.",
  "task.quota.resumed": "Volvió el cupo; la tarea sigue.",
};

const say = (key: string, vars: Record<string, string | number> = {}) =>
  (es[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));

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
