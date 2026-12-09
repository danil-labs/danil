import assert from "node:assert/strict";
import test from "node:test";

import "../helpers/catalog.ts";
import {
  filaDeRechazo,
  gestoDeLaFila,
  prosaDelFallo,
  reportarRechazo,
  statusDelHilo,
} from "../../../../packages/features/chat/src/model/failures.ts";
import { FleetError } from "../../../../packages/features/machines/src/model/fleet/errors.ts";
import { asFailure } from "../../../../packages/ui/src/lib/failure.ts";
import {
  formatStatusPhrase,
  statusOf,
  statusPresentation,
} from "../../../../packages/ui/src/lib/status/index.ts";

test("G2 Caso 1: machine_starting nunca produce meta='fallo', prefijo de error, role='alert' ni 'Reintentar'", () => {
  const variants: unknown[] = [
    new FleetError("machine_off", "mch_1", "machine_starting", true),
    { code: "machine_starting", detail: "machine_starting" },
    { what: "Encendiendo Nube…", detail: "machine_starting", code: "machine_starting", clase: "transient" },
    { code: "operation_in_progress", detail: "wake" },
    { code: "vm_starting", status_class: "transient", retry_after_s: 2 },
  ];

  for (const err of variants) {
    const appended: ReturnType<typeof filaDeRechazo>[] = [];
    const threads = {
      appendLive: (_session: string, rows: ReturnType<typeof filaDeRechazo>[]) => {
        appended.push(...rows);
      },
    };
    const row = reportarRechazo(threads, "s1", err);
    assert.equal(appended.length, 1);
    assert.equal(row.meta, "progreso", "machine_starting nunca debe marcarse meta='fallo'");
    assert.notEqual(row.fallo.clase, "desconocido", "debe conservar el código real en lugar de 'desconocido'");

    const status = statusDelHilo(row);
    assert.equal(status.clase, "transient");
    assert.equal(status.reportable, false);

    const ui = statusPresentation(status);
    assert.equal(ui.role, "status");
    assert.equal(ui.icon, "spinner");
    assert.equal(ui.showPrefix, false);
    assert.equal(ui.showDetail, false);

    // Nunca ofrece «Reintentar» sobre una máquina encendiéndose.
    assert.equal(gestoDeLaFila(row, true), null);

    // `asFailure` también conserva clase y código sin perderlos.
    const failure = asFailure(err);
    assert.equal(failure.clase, "transient");
  }
});

test("G2 Caso 2: sin_cupo con resumes_at es quota_limit neutro, sin 'Hubo un error', sin '..' y sin año en <12m", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const resumesAt = new Date(2027, 0, 2, 11, 54).getTime();
  const row = {
    role: "system" as const,
    meta: "fallo",
    text: "crudo del motor",
    fallo: { clase: "sin_cupo", detail: "429 rate_limit_exceeded", resumes_at: resumesAt },
  };

  const status = statusDelHilo(row);
  assert.equal(status.clase, "quota_limit");
  assert.equal(status.action, "switch_account");
  assert.equal(status.reportable, false);

  const ui = statusPresentation(status);
  assert.equal(ui.role, "status");
  assert.equal(ui.icon, "quota");
  assert.equal(ui.tone, "neutral");
  assert.equal(ui.showPrefix, false);
  assert.equal(ui.showDetail, false);

  const phrase = formatStatusPhrase(status, "es", { now, locale: "es-MX" });
  assert.match(phrase, /^Se acabó el cupo de esta cuenta\. Sigue sola el .+ a las /);
  assert.ok(!phrase.includes(".."), `doble punto en cupo: ${phrase}`);
  assert.doesNotMatch(phrase, /2027/, `sobra el año dentro de 12 meses: ${phrase}`);
  assert.doesNotMatch(phrase, /Hubo un error/);
  assert.doesNotMatch(phrase, /a las \d+ [a-z]/i);

  const gesto = gestoDeLaFila(row, false);
  assert.equal(gesto?.accion, "cuentas");
  assert.equal(gesto?.clave, "chat.failure.other_account");
});

test("G2 sin_saldo es action_required y siempre ofrece Comprar créditos (top_up)", () => {
  const row = {
    role: "system" as const,
    meta: "fallo",
    text: "",
    fallo: { clase: "sin_saldo", detail: "402 insufficient_funds" },
  };
  const status = statusDelHilo(row);
  assert.equal(status.clase, "action_required");
  assert.equal(status.action, "top_up");
  assert.equal(status.secondaryAction, undefined);
  assert.equal(status.reportable, false);

  const ui = statusPresentation(status);
  assert.equal(ui.role, "status");
  assert.equal(ui.showPrefix, false);
  assert.equal(ui.showDetail, false);

  assert.equal(prosaDelFallo(row), "Se acabó el saldo de esta cuenta.");
  assert.deepEqual(gestoDeLaFila(row, true), { accion: "creditos", clave: "chat.failure.top_up" });
});

test("G2 chunk perdido tras despliegue se clasifica action_required con Recargar y sin alerta ni detalle", () => {
  const err = new TypeError("Failed to fetch dynamically imported module: https://app.danil.ai/assets/ArtifactDrawer-abc.js");
  const row = filaDeRechazo(err);
  assert.equal(row.meta, "accion");
  assert.equal(row.fallo.clase, "nueva_version");
  assert.equal(row.fallo.detail, "");

  const status = statusDelHilo(row);
  assert.equal(status.clase, "action_required");
  assert.equal(status.action, "reload");
  assert.equal(status.autoRetry, "reload");

  const ui = statusPresentation(status);
  assert.equal(ui.role, "status");
  assert.equal(ui.showPrefix, false);
  assert.equal(ui.showDetail, false);
});

test("G2 errores reales conservan role='alert', prefijo de error, detalle y Reintentar solo si vigente", () => {
  const row = filaDeRechazo({ code: "start_failed", detail: "host timeout" });
  assert.equal(row.meta, "fallo");
  const status = statusDelHilo(row);
  assert.equal(status.clase, "error");
  assert.equal(status.reportable, true);

  const ui = statusPresentation(status);
  assert.equal(ui.role, "alert");
  assert.equal(ui.showPrefix, true);
  assert.equal(ui.showDetail, true);

  assert.equal(gestoDeLaFila(row, true)?.accion, "reintentar");
  assert.equal(gestoDeLaFila(row, false), null);

  // `statusOf` con un fallo desconocido también es error reportable.
  const unknown = statusOf(new Error("boom"));
  assert.equal(unknown.clase, "error");
  assert.equal(statusPresentation(unknown).role, "alert");
});
