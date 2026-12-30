import assert from "node:assert/strict";
import test from "node:test";

import "../helpers/catalog.ts";
import { createActivityProjection } from "../../../../packages/features/chat/src/model/activity.ts";
import { createChatBlocksCache } from "../../../../packages/features/chat/src/model/chatBlocksCache.ts";
import {
  doneOutcome,
  esFalloReal,
  esInterrupcionDelHilo,
  filaDeRechazo,
  gestoDeLaFila,
  prosaDelFallo,
  reportarRechazo,
  statusDelHilo,
} from "../../../../packages/features/chat/src/model/failures.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import { transcripcion } from "../../../../packages/features/chat/src/model/transcript-render.ts";
import { queueUnsent } from "../../../../packages/features/chat/src/queries/send-outbox.ts";
import { FleetError } from "../../../../packages/features/machines/src/model/fleet/errors.ts";
import { chunkReloadGuard } from "../../../../packages/shell/src/web/chunk-reload.ts";
import { imagenLocal } from "../../../../packages/ui/src/lib/chat/links.ts";
import { asFailure } from "../../../../packages/ui/src/lib/failure.ts";
import { pasoDe } from "../../../../packages/ui/src/lib/steps.ts";
import {
  isChunkReloading,
  notifyChunkFailure,
  registerChunkReloadHook,
} from "../../../../packages/ui/src/lib/new-version.ts";
import {
  classifyLazyError,
  formatStatusPhrase,
  statusOf,
  statusPresentation,
} from "../../../../packages/ui/src/lib/status/index.ts";

const mcpNoticeLabels = { "chat.notice.free_router_mcp_unavailable": "mcp", "chat.notice.mcp_reserved_env": "mcp" };

const blockHelpers = {
  isInterruption: (m: Msg) => esInterrupcionDelHilo(m),
  systemStep: (m: Msg) => pasoDe(m.text),
};

test("G2 Caso 1: machine_starting entra a la cola en tarea existente y nunca produce bloque de error ni pasos", () => {
  const variants: unknown[] = [
    new FleetError("machine_off", "mch_1", "machine_starting", true),
    { code: "machine_starting", detail: "machine_starting" },
    { what: "Encendiendo Nube…", detail: "machine_starting", code: "machine_starting", clase: "transient" },
    { code: "operation_in_progress", detail: "wake" },
  ];

  for (const err of variants) {
    const row = filaDeRechazo(err);
    assert.equal(row.meta, "fallo", "contrato aditivo opción B conserva meta='fallo'");
    assert.equal(row.fallo.status_class, "transient");
    assert.equal(esFalloReal(row), false, "machine_starting no es fallo real");

    const status = statusDelHilo(row);
    assert.equal(status.clase, "transient");
    assert.equal(status.reportable, false);

    const ui = statusPresentation(status);
    assert.equal(ui.role, "status");
    assert.equal(ui.icon, "spinner");
    assert.equal(ui.showPrefix, false);
    assert.equal(ui.showDetail, false);
    assert.equal(gestoDeLaFila(row, true), null, "sin fallbackRetry no ofrece Reintentar");

    const phrase = prosaDelFallo(row);
    assert.doesNotMatch(phrase, /Hubo un error/i);
  }

  // En una tarea abierta (`abierta` + `intento`), `machine_starting` y `machine_stopped` van directo a la cola de salida.
  for (const err of [
    new FleetError("machine_off", "mch_1", "machine_starting", true),
    { code: "machine_stopped", detail: "machine_off" },
  ]) {
    const enqueued: unknown[] = [];
    const rejected: Msg[] = [];
    let quiet: string | null = null;
    const turnoPropio: Msg = { role: "user", text: "hola" };
    const queued = queueUnsent(
      {
        threads: {
          outboxEnqueue: (entry) => {
            enqueued.push(entry);
            return entry;
          },
          rejectOptimistic: (_session, rows) => {
            rejected.push(...rows);
          },
        },
        marcarQuieta: (s) => {
          quiet = s;
        },
      },
      {
        error: err,
        intento: { args: { prompt: "hola" }, machine: "mch_1" },
        abierta: "t_1",
        respuestas: false,
        enviado: false,
        clientMessageId: "cm_1",
        proyecto: "p_1",
        clave: "t_1",
        text: "hola",
        turnoPropio,
        entrando: [],
      },
    );
    assert.equal(queued, true, "debe entrar a la cola de salida en vez de pintar fila de error");
    assert.equal(enqueued.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(quiet, "t_1");
  }

  // Camino sin cola (p. ej. tarea nueva): `fallbackRetry` evita un spinner fijo sin salida.
  const appended: { role: "system"; text: string; fallo: unknown; meta: string }[] = [];
  const row = reportarRechazo(
    { appendLive: (_s, rows) => appended.push(...rows) },
    "t_new",
    asFailure({ code: "machine_starting", detail: "booting" }),
    undefined,
    { fallbackRetry: true },
  );
  assert.equal(appended.length, 1);
  assert.equal(row.meta, "fallo");
  assert.equal(statusDelHilo(row).clase, "transient");
  assert.equal(statusDelHilo(row).action, "retry");
});

test("G2 camino completo chatBlocksCache + activity: toda clase sale como bloque 'msg' y clases calmas no marcan error", () => {
  const cases: { name: string; err: unknown; expectedClass: string; realFailure: boolean }[] = [
    { name: "machine_starting", err: { code: "machine_starting" }, expectedClass: "transient", realFailure: false },
    { name: "insufficient_capacity", err: { code: "insufficient_capacity" }, expectedClass: "transient", realFailure: false },
    { name: "queue_full", err: { code: "queue_full" }, expectedClass: "quota_limit", realFailure: false },
    { name: "workspace_mismatch", err: { code: "workspace_mismatch" }, expectedClass: "action_required", realFailure: false },
    { name: "sin_cupo", err: { code: "sin_cupo" }, expectedClass: "quota_limit", realFailure: false },
    { name: "interrupted", err: { code: "interrupted" }, expectedClass: "info", realFailure: false },
    { name: "start_timeout", err: { code: "start_timeout" }, expectedClass: "error", realFailure: true },
  ];

  for (const c of cases) {
    const cache = createChatBlocksCache();
    const row = filaDeRechazo(c.err);
    const msgs: Msg[] = [
      { role: "user", text: "prueba" },
      { role: "system", meta: "usó", text: "read_file", paso: pasoDe("read_file", "a.ts") },
      row,
    ];
    const blocks = cache.build(
      {
        msgs,
        activities: [],
        activityOwners: new Map(),
        busy: false,
        hasHandoff: false,
        mcpNoticeLabels,
        helpers: blockHelpers,
      },
      undefined,
    );
    assert.equal(blocks.at(-1)?.tipo, "msg", `${c.name}: debe llegar a HitoDelHilo como bloque 'msg', no 'pasos'`);
    const stepsBlock = blocks.find((b) => b.tipo === "pasos");
    assert.equal(
      stepsBlock?.tipo === "pasos" && stepsBlock.activity?.outcome === "failed",
      c.realFailure,
      `${c.name}: pasos.activity.outcome === 'failed' debe ser ${c.realFailure}`,
    );
    assert.equal(statusDelHilo(row).clase, c.expectedClass);
    assert.equal(esFalloReal(row), c.realFailure);

    // `activity.ts` tampoco marca el turno como `failed` si la clase es calma.
    const proj = createActivityProjection();
    proj.begin("w1", "s1", 1000, []);
    proj.observe("w1", "s1", [], msgs);
    proj.finish("w1", "s1", "done");
    const projected = proj.project("w1", "s1", msgs);
    assert.equal(
      projected.at(-1)?.outcome === "failed",
      c.realFailure,
      `${c.name}: activity outcome failed debe ser ${c.realFailure}`,
    );
  }

  // `meta: "interrupted"` futuro también sale como bloque `msg` y no como fallo real.
  const cache = createChatBlocksCache();
  const futureInterrupted: Msg = { role: "system", meta: "interrupted", text: "Interrumpido." };
  const blocks = cache.build(
    {
      msgs: [{ role: "user", text: "x" }, futureInterrupted],
      activities: [],
      activityOwners: new Map(),
      busy: false,
      hasHandoff: false,
      mcpNoticeLabels,
      helpers: blockHelpers,
    },
    undefined,
  );
  assert.equal(blocks.at(-1)?.tipo, "msg");
  assert.equal(esInterrupcionDelHilo(futureInterrupted), true);
  assert.equal(esFalloReal(futureInterrupted), false);

  // Motores viejos que guardaron la interrupción con `fallo: { clase: "desconocido" }` tampoco pintan «Hubo un error».
  const legacyInterrupted: Msg = {
    role: "system",
    meta: "fallo",
    text: "Interrumpido.",
    fallo: { clase: "desconocido", detail: "" },
  };
  assert.equal(esInterrupcionDelHilo(legacyInterrupted), true);
  assert.equal(statusDelHilo(legacyInterrupted).clase, "info");
  assert.equal(esFalloReal(legacyInterrupted), false);
});

test("G2 Caso 2: sin_cupo con resumes_at es quota_limit neutro, sin 'Hubo un error', sin '..' y sin año en <12m", () => {
  const now = new Date(2026, 11, 9, 10, 0).getTime();
  const resumesAt = new Date(2027, 0, 2, 11, 54).getTime();
  const row = {
    role: "system" as const,
    meta: "fallo",
    text: "",
    fallo: { clase: "sin_cupo", detail: "429 rate_limit", resumes_at: resumesAt },
  };
  const status = statusDelHilo(row);
  assert.equal(status.clase, "quota_limit");
  assert.equal(status.action, "switch_account");
  assert.equal(status.reportable, false);
  assert.equal(esFalloReal(row), false);

  const ui = statusPresentation(status);
  assert.equal(ui.role, "status");
  assert.equal(ui.tone, "neutral");
  assert.equal(ui.icon, "quota");
  assert.equal(ui.showPrefix, false);
  assert.equal(ui.showDetail, false);

  const phraseEsMx = formatStatusPhrase(status, "es", { now, locale: "es-MX" });
  assert.match(phraseEsMx, /^Se acabó el cupo de esta cuenta\. Sigue sola el .+ a las /);
  assert.doesNotMatch(phraseEsMx, /\.\./);
  assert.doesNotMatch(phraseEsMx, /2027/);
  assert.doesNotMatch(phraseEsMx, /Hubo un error/i);

  const gesto = gestoDeLaFila(row, true);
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
  assert.equal(esFalloReal(row), false);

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
  assert.equal(row.meta, "fallo");
  assert.equal(row.fallo.clase, "nueva_version");
  assert.equal(row.fallo.status_class, "action_required");
  assert.equal(row.fallo.detail, "");
  assert.equal(esFalloReal(row), false);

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
  assert.equal(esFalloReal(row), true);
  const status = statusDelHilo(row);
  assert.equal(status.clase, "error");
  assert.equal(status.reportable, true);

  const ui = statusPresentation(status);
  assert.equal(ui.role, "alert");
  assert.equal(ui.showPrefix, true);
  assert.equal(ui.showDetail, true);

  assert.equal(gestoDeLaFila(row, true)?.accion, "reintentar");
  assert.equal(gestoDeLaFila(row, false), null);

  const unknown = statusOf(new Error("boom"));
  assert.equal(unknown.clase, "error");
  assert.equal(statusPresentation(unknown).role, "alert");
});

test("G2 Caso 3: LazyPart clasifica chunk viejo como recarga/acción neutra y avisa al guard sin pintarlo en rojo", () => {
  const err = new TypeError("Failed to fetch dynamically imported module: https://app.danil.ai/assets/RemoteImage-deadbeef.js");

  // Sin recarga automática en curso: `action_required` neutro con «Recargar», sin `role="alert"` ni detalle.
  const stale = classifyLazyError(err, false);
  assert.equal(stale.code, "chunk_stale");
  assert.equal(stale.clase, "action_required");
  assert.equal(stale.action, "reload");
  assert.equal(stale.detail, "");
  assert.equal(stale.reportable, false);
  const uiStale = statusPresentation(stale);
  assert.equal(uiStale.role, "status");
  assert.equal(uiStale.tone, "neutral");
  assert.equal(uiStale.showPrefix, false);
  assert.equal(uiStale.showDetail, false);

  // Con recarga automática en curso: `transient` (progreso), sin botón redundante.
  const reloading = classifyLazyError(err, true);
  assert.equal(reloading.clase, "transient");
  assert.equal(reloading.action, undefined);
  assert.equal(statusPresentation(reloading).icon, "spinner");

  // Un error real de render dentro de `LazyPart` sigue siendo `error` con «Reintentar».
  const realCrash = classifyLazyError(new Error("render crash"), false);
  assert.equal(realCrash.clase, "error");
  assert.equal(realCrash.action, "retry");
  assert.equal(realCrash.reportable, true);
  assert.equal(statusPresentation(realCrash).role, "alert");

  // Integración `notifyChunkFailure` → `chunkReloadGuard` dispara recarga automática una sola vez.
  const storeData = new Map<string, string>();
  const store = {
    getItem: (k: string) => storeData.get(k) ?? null,
    setItem: (k: string, v: string) => void storeData.set(k, v),
    removeItem: (k: string) => void storeData.delete(k),
  };
  let reloads = 0;
  let queued: (() => void) | null = null;
  const guard = chunkReloadGuard({
    store: () => store,
    now: () => 1_796_800_000_000,
    reload: () => { reloads += 1; },
    build: "https://app.danil.ai/assets/main-v1.js",
    later: (run) => { queued = run; },
  });
  guard.bootSucceeded();
  registerChunkReloadHook({
    notifyFailed: (e) => { guard.chunkFailed(e); },
    reloading: () => guard.reloading(),
  });
  try {
    notifyChunkFailure(err);
    assert.ok(queued, "debe agendar recarga automática tras el asentamiento");
    (queued as () => void)();
    assert.equal(reloads, 1);
    assert.equal(isChunkReloading(), true);
    assert.equal(classifyLazyError(err).clase, "transient");
  } finally {
    registerChunkReloadHook(null);
  }

  // Ruta local en Markdown (`![x](/home/vm/a.png)`) sigue reconociéndose como imagen local.
  assert.equal(imagenLocal("/home/vm/a.png"), "/home/vm/a.png");
});

test("reconcileMachineWaits limpia «Encendiendo…» al recibir online del relay sin esperar a send_message", async () => {
  const { createThreadsCore, isMachineReadyForWait } = await import("../../../../packages/features/chat/src/queries/threads-store-core.ts");
  const core = createThreadsCore({
    scope: { workspace: () => "ws_1", generation: () => 1, paged: () => false },
    activeSession: () => "s_1",
    project: () => "p_1",
    invoke: async () => ({}) as never,
    route: () => undefined,
    liveThreads: () => new Set(),
  });
  try {
    core.markMachineWait("s_1", { machine: "vm_1", phase: "waking" });
    core.markMachineWait("s_2", { machine: "vm_2", phase: "connecting" });

    // Mientras sigue arrancando o con conexión desconocida, las esperas permanecen.
    core.reconcileMachineWaits([
      { id: "vm_1", local: false, on: false, connection: "starting" },
      { id: "vm_2", local: false, on: true, connection: "unknown" },
    ]);
    assert.equal(core.machineWaits().s_1?.phase, "waking");
    assert.equal(core.machineWaits().s_2?.phase, "connecting");
    assert.equal(isMachineReadyForWait("vm_1", [{ id: "vm_1", local: false, on: false, connection: "starting" }]), false);

    // En cuanto el relay empuja `state: "online"`, `machineWaits` se limpia sin esperar a `send_message`.
    const onlineRows = [
      { id: "vm_1", local: false, on: true, connection: "online" },
      { id: "vm_2", local: false, on: true, connection: "unknown" },
    ];
    core.reconcileMachineWaits(onlineRows);
    assert.equal(core.machineWaits().s_1, undefined, "la espera de vm_1 se limpia al pasar a online");
    assert.equal(core.machineWaits().s_2?.phase, "connecting", "vm_2 en connection=unknown sigue esperando");
    assert.equal(isMachineReadyForWait("vm_1", onlineRows), true);
  } finally {
    core.dispose();
  }
});

test("G2 contrato aditivo: Turn.status_class y ChatEvent.status_class mandan siempre sobre meta y ok", () => {
  // 1. Interrupción aditiva del motor: `meta: "fallo"` + `Turn.status_class: "info"` sin `fallo`.
  const msgsInfo = transcripcion([
    { role: "user", text: "hola" },
    { role: "system", meta: "fallo", status_class: "info", text: "Interrumpido por reinicio" },
  ]);
  const infoRow = msgsInfo.at(-1)!;
  assert.equal(infoRow.status_class, "info");
  assert.equal(statusDelHilo(infoRow).clase, "info");
  assert.equal(statusDelHilo(infoRow).reportable, false);
  assert.equal(esFalloReal(infoRow), false);
  assert.equal(gestoDeLaFila(infoRow, true), null);

  // 2. Interrupción transitoria aditiva: `meta: "fallo"` + `Turn.status_class: "transient"` (incluso con texto de interrupción).
  const msgsTransient = transcripcion([
    { role: "user", text: "hola" },
    { role: "system", meta: "fallo", status_class: "transient", text: "Interrumpido." },
  ]);
  const transientRow = msgsTransient.at(-1)!;
  assert.equal(transientRow.status_class, "transient");
  assert.equal(esInterrupcionDelHilo(transientRow), false, "status_class='transient' manda sobre texto de interrupción");
  assert.equal(statusDelHilo(transientRow).clase, "transient");
  assert.equal(esFalloReal(transientRow), false);
  assert.equal(gestoDeLaFila(transientRow, true), null);

  // 3. Turno con `status_class` sin `meta` (y con `text: ""`) también sale como bloque `msg` y respeta la clase.
  const msgsNoMeta = transcripcion([
    { role: "user", text: "hola" },
    { role: "system", status_class: "quota_limit", text: "" },
  ]);
  const quotaRow = msgsNoMeta.at(-1)!;
  assert.equal(quotaRow.role, "system", "un turno con status_class y texto vacío no se descarta en transcripcion()");
  const cache = createChatBlocksCache();
  const blocks = cache.build(
    {
      msgs: msgsNoMeta,
      activities: [],
      activityOwners: new Map(),
      busy: false,
      hasHandoff: false,
      mcpNoticeLabels,
      helpers: blockHelpers,
    },
    undefined,
  );
  assert.equal(blocks.at(-1)?.tipo, "msg");
  assert.equal(statusDelHilo(quotaRow).clase, "quota_limit");
  assert.equal(esFalloReal(quotaRow), false);

  // 4. `ChatEvent(done)` aditivo: `status_class` manda sobre `ok: false` (p. ej. SinCupo con `ok: false` + `status_class: "quota_limit"`).
  assert.equal(doneOutcome(false, "quota_limit"), "done");
  assert.equal(doneOutcome(false, "transient"), "done");
  assert.equal(doneOutcome(false, "action_required"), "done");
  assert.equal(doneOutcome(false, "info"), "interrupted");
  assert.equal(doneOutcome(true, "info"), "done");
  assert.equal(doneOutcome(true, "error"), "failed");
  assert.equal(doneOutcome(false, "error"), "failed");
  // Respaldo con motores viejos sin `status_class`:
  assert.equal(doneOutcome(false, undefined), "failed");
  assert.equal(doneOutcome(true, undefined), "done");
  assert.equal(doneOutcome(null, null), "done");

  // 5. Proyección de actividad cerrada con `doneOutcome(false, "quota_limit")` + fila `sin_cupo` no marca `failed`.
  const proj = createActivityProjection();
  const quotaTurnMsgs = transcripcion([
    { role: "user", text: "hola" },
    { role: "system", meta: "usó", text: "read_file" },
    {
      role: "system",
      meta: "fallo",
      status_class: "quota_limit",
      text: "",
      fallo: { clase: "sin_cupo", detail: "429", retry_at: Date.now() + 3_600_000 },
    },
  ]);
  proj.begin("w1", "s1", 1000, []);
  proj.observe("w1", "s1", [], quotaTurnMsgs);
  proj.finish("w1", "s1", doneOutcome(false, "quota_limit"));
  const projected = proj.project("w1", "s1", quotaTurnMsgs);
  assert.notEqual(projected.at(-1)?.outcome, "failed");
});

test("Fallos permanentes de reanudación (chat.resume.home_changed / missing) nunca ofrecen Reintentar y sí Continuar en nueva tarea", async () => {
  const { threadStatusHandlers } = await import(
    "../../../../packages/features/chat/src/model/failures-actions.ts"
  );
  const { RESUME_FAILURE_PHRASES } = await import(
    "../../../../packages/ui/src/lib/status/resume-phrases.ts"
  );

  for (const code of ["chat.resume.home_changed", "chat.resume.missing"] as const) {
    for (const row of [
      { role: "system" as const, meta: "fallo", status_class: "error", text: code },
      { role: "system" as const, meta: "fallo", text: code },
      { role: "system" as const, meta: "fallo", status_class: "error", text: RESUME_FAILURE_PHRASES.es[code] },
      { role: "system" as const, meta: "fallo", status_class: "error", text: RESUME_FAILURE_PHRASES.en[code] },
      { role: "system" as const, meta: "fallo", status_class: "error", text: code, fallo: { clase: "desconocido", detail: "" } },
      { role: "system" as const, meta: "fallo", text: code, fallo: { clase: code, detail: "" } },
    ]) {
      const st = statusDelHilo(row);
      assert.equal(st.code, code);
      assert.equal(st.clase, "action_required");
      assert.equal(st.action, "new_task");
      assert.equal(st.reportable, false);
      assert.equal(esFalloReal(row), false);

      const gesto = gestoDeLaFila(row, true);
      assert.deepEqual(gesto, { accion: "nueva_tarea", clave: "chat.resume.continue_new_task" });
      assert.notEqual(gesto?.accion, "reintentar");
      assert.ok(prosaDelFallo(row).length > 0);
    }
  }

  let called = 0;
  const handlers = threadStatusHandlers({
    onNuevaTarea: () => {
      called += 1;
    },
  });
  handlers.new_task?.();
  assert.equal(called, 1);
});
