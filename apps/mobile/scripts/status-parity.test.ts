/**
 * G5: paridad de estados entre Móvil (`/m/`) y el catálogo único de `@danil/design`.
 *
 *   node --test apps/mobile/scripts/status-parity.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { statusOf, statusOfTurn, statusPresentation } from "@danil/design";
import { noticer } from "../src/lib/engine.ts";
import {
  failureGesture,
  failureSentence,
  failureStatus,
  mobileErrorStatus,
  retryable,
} from "../src/lib/failureNotice.ts";
import { linesOfTurn } from "../src/lib/steps.ts";

const passthrough = (key: string) => key;

test("G5a: Móvil clasifica igual que Desk/Web para machine_starting, sin_cupo, sin_saldo y free_router_*", () => {
  const starting = mobileErrorStatus(
    { code: "machine_off", detail: "machine_starting", canWake: true },
    { lang: "es", machineName: "Nube", wakes: true },
    { hasKey: () => false, translate: passthrough },
  );
  assert.equal(starting.code, "machine_starting");
  assert.equal(starting.clase, "transient");
  assert.equal(starting.reportable, false);
  assert.equal(statusPresentation(starting).role, "status");

  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const nextMonth = new Date(2027, 0, 2, 11, 54).getTime();
  const quotaRow = { meta: "fallo", fallo: { clase: "sin_cupo", detail: "429", resumes_at: nextMonth } };
  const quotaStatus = failureStatus(quotaRow, { now, lang: "es" });
  assert.equal(quotaStatus?.clase, "quota_limit");
  assert.equal(quotaStatus?.action, "switch_account");
  assert.equal(retryable(quotaRow), false);
  const quotaText = failureSentence(quotaRow, passthrough, now, "es") ?? "";
  assert.match(quotaText, /^Se acabó el cupo de esta cuenta\. Sigue sola el .+ a las /);
  assert.doesNotMatch(quotaText, /\.\.|2027/);

  const noBalance = failureStatus({ meta: "fallo", fallo: { clase: "sin_saldo", detail: "402" } }, { lang: "es" });
  assert.equal(noBalance?.clase, "action_required");
  assert.equal(noBalance?.action, "top_up");
  assert.equal(noBalance?.secondaryAction, undefined);
  assert.deepEqual(failureGesture("sin_saldo"), { action: "top_up", key: "chat.failure.top_up" });

  const noBalanceMulti = failureStatus(
    { meta: "fallo", fallo: { clase: "sin_saldo", detail: "402" } },
    { lang: "es", hasOtherAccount: true },
  );
  assert.equal(noBalanceMulti?.action, "top_up");
  assert.equal(noBalanceMulti?.secondaryAction, "switch_account");

  // Clases de Router IA gratis que antes faltaban en `KNOWN` de Móvil ahora salen traducidas.
  for (const code of [
    "free_router_stopped",
    "free_router_mcp_credentials",
    "free_router_model_only",
    "local_models_removed",
  ]) {
    const direct = statusOfTurn({ clase: code, detail: "router" });
    const mobile = failureStatus({ meta: "fallo", fallo: { clase: code, detail: "router" } });
    assert.equal(mobile?.clase, direct.clase, `${code} debe coincidir con statusOfTurn`);
    const text = failureSentence({ meta: "fallo", fallo: { clase: code, detail: "router" } }, passthrough);
    assert.ok(text && !text.includes(code), `${code} no debe caer a clave cruda en Móvil: ${text}`);
  }

  // `statusOf` directo también coincide con `mobileErrorStatus` para códigos de máquina.
  const directSuspended = statusOf({ code: "machine_suspended" }, { machineName: "Nube" });
  const mobileSuspended = mobileErrorStatus(
    { code: "machine_suspended" },
    { machineName: "Nube" },
    { hasKey: () => false, translate: passthrough },
  );
  assert.equal(mobileSuspended.clase, directSuspended.clase);
  assert.equal(mobileSuspended.action, "manage_plan");
  // `meta: "interrupted"` futuro y `meta: "fallo"` con `status_class: "info"` se clasifican como aviso calmo.
  const interruptedNew = failureStatus({ meta: "interrupted", text: "Interrumpido." });
  assert.equal(interruptedNew?.clase, "info");
  assert.equal(retryable({ meta: "interrupted", text: "Interrumpido." }), false);

  const interruptedAdditive = failureStatus({
    meta: "fallo",
    text: "Interrumpido.",
    fallo: { clase: "interrupted", status_class: "info", detail: "" },
  });
  assert.equal(interruptedAdditive?.clase, "info");
  assert.equal(retryable({ meta: "fallo", text: "Interrumpido.", fallo: { clase: "interrupted", status_class: "info" } }), false);
});

test("G5b: apps/mobile no duplica la lista KNOWN ni las frases task.failure.*", () => {
  const noticeSrc = readFileSync(new URL("../src/lib/failureNotice.ts", import.meta.url), "utf8");
  assert.ok(!/\bconst\s+KNOWN\s*=\s*new\s+Set\b/.test(noticeSrc), "failureNotice.ts no debe redefinir KNOWN");

  const i18nSrc = readFileSync(new URL("../src/lib/i18n.ts", import.meta.url), "utf8");
  assert.ok(!/"task\.failure\./.test(i18nSrc), "i18n.ts no debe duplicar claves task.failure.*");
});

test("G5c: noticer notifica 'finished' con done+ok y status_class vacía o 'info', pero no con quota_limit/transient/action_required/error", () => {
  const n = noticer("vm-1");
  const done = (status_class?: string) =>
    n.take({
      name: "chat",
      payload: { kind: "done", ok: true, workspace: "ws-1", session: "s-1", ...(status_class ? { status_class } : {}) },
    });

  assert.equal(done().length, 1);
  assert.equal(done()[0]?.state, "finished");
  assert.equal(done("info").length, 1);
  assert.equal(done("info")[0]?.state, "finished");

  for (const blocked of ["quota_limit", "transient", "action_required", "error"]) {
    assert.deepEqual(done(blocked), [], `done con status_class=${blocked} no debe notificar finished`);
  }

  // Contrato aditivo SinCupo: `ok: false` + `status_class: "quota_limit"` + `retry_at` tampoco notifica finished.
  assert.deepEqual(
    n.take({
      name: "chat",
      payload: {
        kind: "done",
        ok: false,
        status_class: "quota_limit",
        retry_at: Date.now() + 3_600_000,
        workspace: "ws-1",
        session: "s-1",
      },
    }),
    [],
  );
});

test("G5d: contrato aditivo Turn.status_class en Móvil manda sobre meta='fallo' sin fallo", () => {
  const infoLines = linesOfTurn(
    { role: "system", text: "Interrumpido por reinicio", meta: "fallo", status_class: "info" },
    "t1",
    [],
  );
  const infoLine = infoLines[0];
  assert.equal(infoLine.kind, "message");
  assert.equal(infoLine.status_class, "info");
  assert.equal(failureStatus(infoLine)?.clase, "info");
  assert.equal(retryable(infoLine), false);

  const transientLines = linesOfTurn(
    { role: "system", text: "Interrumpido.", meta: "fallo", status_class: "transient" },
    "t2",
    [],
  );
  const transientLine = transientLines[0];
  assert.equal(transientLine.kind, "message");
  assert.equal(transientLine.status_class, "transient");
  assert.equal(failureStatus(transientLine)?.clase, "transient");
  assert.equal(retryable(transientLine), false);
});
