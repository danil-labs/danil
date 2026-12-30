import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// El catálogo primero: sin él `t()` devuelve la clave, y lo que se afirmaría
// abajo son identificadores en vez de frases.
import "../helpers/catalog.ts";
import {
  gestoDelFallo as failureAction,
  prosaDelFallo as failureText,
  avisoDeEncargado as handlerNotice,
  lighterCreditsOption,
  mensajeDeFallo,
  prosaDelCambioPorCupo as quotaChangeText,
  cupoResuelveElFallo as quotaResolves,
  gestoDeLaFila as rowAction,
  statusDelHilo,
  threadStatusHandlers,
} from "../../../../packages/features/chat/src/model/failures.ts";
import {
  esFilaDeLaBandeja as isInboxRow,
  TOPE_DE_SALTOS as MAX_HOPS,
  idDeLaEntregaAntigua as oldDeliveryId,
  prosaDeLaFila as rowText,
} from "../../../../packages/features/chat/src/model/inboxRows.ts";
import { transcripcion as transcript } from "../../../../packages/features/chat/src/model/transcript.ts";
import { opcionesDeModelos } from "../../../../packages/ui/src/lib/models.ts";
import { formatStatusPhrase, statusPresentation } from "../../../../packages/ui/src/lib/status/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

test("el bloqueo de otra app se traduce al releer el fallo guardado", () => {
  assert.match(failureText({ text: "accounts.error.home_other_app" }), /Otra ventana de Danil/);
});

test("cada clase de fallo dice algo distinto", () => {
  const classes = [
    "sin_cupo",
    "sin_saldo",
    "saldo_incompleto",
    "sin_espacio",
    "max_tokens",
    "max_turn_requests",
    "respuesta_cortada",
    "tope_de_gasto",
    "credencial",
    "proveedor_caido",
    "sin_red",
    "contexto_lleno",
    "modelo_no_existe",
    "politica",
    "memoria_perdida",
  ];
  const texts = new Set<string>();
  for (const failureClass of classes) {
    const text = failureText({ text: "crudo", fallo: { clase: failureClass, detail: "429" } });
    assert.ok(
      !text.includes(`chat.failure.${failureClass}`),
      `«${failureClass}» se quedó con la clave a la vista: ${text}`,
    );
    assert.ok(!text.includes("crudo"), `«${failureClass}» no debe repetir el crudo: ${text}`);
    texts.add(text);
  }
  assert.equal(texts.size, classes.length, "dos clases dicen lo mismo");
});

test("un turno que acabó sin disco ofrece liberar espacio, y el hilo tiene quien lo atienda", () => {
  const status = statusDelHilo({ text: "crudo", meta: "fallo", fallo: { clase: "sin_espacio", detail: "os error 122" } });
  assert.equal(status.clase, "action_required");
  assert.equal(status.action, "reclaim_storage");
  const onLiberarEspacio = () => {};
  const handlers = threadStatusHandlers({ onLiberarEspacio });
  assert.equal(handlers.reclaim_storage, onLiberarEspacio, "sin manejador, StatusNote no pinta el botón");
});

test("workspace_forbidden ofrece elegir otro espacio y el hilo tiene manejador para abrir el selector", () => {
  const fila = mensajeDeFallo({ code: "workspace_forbidden" });
  const status = statusDelHilo({ text: fila.text, meta: "fallo", fallo: fila.fallo });
  assert.equal(status.clase, "action_required");
  assert.equal(status.action, "select_workspace");
  assert.match(fila.text, /No tienes acceso a este workspace/i);
  const onElegirEspacio = () => {};
  const handlers = threadStatusHandlers({ onElegirEspacio });
  assert.equal(handlers.select_workspace, onElegirEspacio, "sin manejador, StatusNote no pinta «Elegir workspace»");
  assert.equal(handlers.select_org, onElegirEspacio);
});

test("un fallo sin clase conserva el texto que ya se enseñaba", () => {
  const raw = "Claude no terminó este turno — salió con código 1: boom";
  assert.equal(failureText({ text: raw }), raw);
  assert.equal(
    failureText({ text: raw, fallo: { clase: "desconocido", detail: "código 1" } }),
    raw,
  );
});

test("la hora de vuelta y los reintentos solo salen si los hubo", () => {
  const alone = failureText({ text: "", fallo: { clase: "sin_cupo", detail: "429" } });
  assert.ok(!/\d/.test(alone.replace(/[^\d]/g, "")), `sin datos no hay números: ${alone}`);

  const withData = failureText({
    text: "",
    fallo: {
      clase: "sin_cupo",
      detail: "429",
      // 2026-08-25T18:40:00Z — la hora se pinta en la zona de quien mira, así
      // que lo que se afirma es que hay una, no cuál.
      vuelve_en: 1_787_690_400_000,
      reintentos: 5,
    },
  });
  assert.match(withData, /\d{1,2}[:.]\d{2}/, `sin la hora de vuelta: ${withData}`);
  assert.match(withData, /5/, `sin el número de intentos: ${withData}`);
});

test("la hora de vuelta lleva día cuando no es hoy, omite el año dentro de 12 meses y nunca pone '..'", () => {
  const prose = (returnsAt: number) =>
    failureText({ text: "", fallo: { clase: "sin_cupo", detail: "429", vuelve_en: returnsAt } });

  const week = prose(Date.now() + 7 * 24 * 3_600_000);
  assert.match(week, /Vuelve el .+ a las /);
  assert.ok(!week.includes(".."), `doble punto en vuelta: ${week}`);
  assert.doesNotMatch(week, /\b20\d{2}\b/, `sobra el año dentro de 12 meses: ${week}`);

  const overYear = prose(Date.now() + 400 * 24 * 3_600_000);
  assert.match(overYear, /\b20\d{2}\b/, `falta el año cuando pasa de 12 meses: ${overYear}`);

  // Del final de hoy y no de `ahora + un minuto`: ese minuto cae en el día
  // siguiente durante el último minuto de cada día, y ahí la fecha sí sale.
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 0);
  const sameDay = prose(todayEnd.getTime());
  assert.match(sameDay, /Vuelve a las /);
  assert.doesNotMatch(sameDay, /\b20\d{2}\b/, `sobra el año el mismo día: ${sameDay}`);
});

test("un mensaje que no se pudo mandar ofrece reintentarlo, solo el vigente", () => {
  // `enviar` anota el rechazo sin clase: el envío ni llegó al proveedor.
  const rechazo = { meta: "fallo", text: "No hay conexión con la máquina." };
  assert.equal(rowAction(rechazo, true)?.accion, "reintentar");
  assert.equal(rowAction({ ...rechazo, fallo: { clase: "desconocido", detail: "exit 1" } }, true)?.accion, "reintentar");
  // En una fila vieja mandaría el último texto, no el que falló.
  assert.equal(rowAction(rechazo, false), null);
  assert.equal(rowAction({ ...rechazo, fallo: { clase: "proveedor_caido", detail: "503" } }, false), null);
  // Cambiar de cuenta sirve en cualquier fila.
  assert.equal(rowAction({ ...rechazo, fallo: { clase: "sin_cupo", detail: "429" } }, false)?.accion, "cuentas");
  // Las clases sin gesto siguen sin fingirlo.
  assert.equal(rowAction({ ...rechazo, fallo: { clase: "contexto_lleno", detail: "" } }, true), null);
  // El turno corrió y no se guardó: repetirlo haría el trabajo dos veces.
  assert.equal(rowAction({ ...rechazo, text: "chat.turn.unsaved" }, true), null);
  // Fallar al detener no ofrece reintentar el último prompt del usuario.
  const stopFailed = { meta: "fallo", text: "No se pudo detener el turno: sin conexión", fallo: { clase: "stop_failed", detail: "" } };
  assert.equal(rowAction(stopFailed, true), null);
  assert.equal(failureText(stopFailed), stopFailed.text);
  // Un aviso no es un fallo.
  assert.equal(rowAction({ meta: "aviso", text: "Hola" }, true), null);
});

test("cada clase ofrece el gesto que sirve, o ninguno", () => {
  assert.equal(failureAction("sin_cupo")?.accion, "cuentas");
  assert.equal(failureAction("sin_saldo")?.accion, "creditos");
  assert.equal(failureAction("credencial")?.accion, "cuentas");
  assert.equal(failureAction("proveedor_caido")?.accion, "reintentar");
  assert.equal(failureAction("sin_red")?.accion, "reintentar");

  // Y las que no tienen gesto no lo fingen: decir qué pasó ya es todo lo que
  // esta pantalla puede hacer por quien mira.
  for (const sin of [
    "tope_de_gasto",
    "contexto_lleno",
    "modelo_no_existe",
    "politica",
    "memoria_perdida",
    "desconocido",
    undefined,
  ]) {
    assert.equal(failureAction(sin), null, `«${sin}» ofrece un gesto que no sirve`);
  }
});

test("el gesto nombra una clave que el catálogo define", () => {
  const es = JSON.parse(
    readFileSync(join(root, "src/locales/es/chat.json"), "utf8"),
  ) as Record<string, unknown>;
  for (const failureClass of ["sin_cupo", "sin_saldo", "credencial", "proveedor_caido", "sin_red"]) {
    const key = failureAction(failureClass)!.clave;
    assert.ok(es[key], `«${key}» no está en el catálogo`);
  }
});

test("un cupo en espera dice cuándo sigue solo, no cuándo vuelve", () => {
  const returnsAt = new Date(2026, 8, 25, 7, 0).getTime();
  const continuesAt = new Date(2026, 8, 25, 9, 30).getTime();
  const text = failureText({
    text: "crudo",
    fallo: { clase: "sin_cupo", detail: "429", vuelve_en: returnsAt, resumes_at: continuesAt },
  });
  assert.match(text, /Sigue sola/);
  assert.match(text, /9:30/);
  assert.doesNotMatch(text, /Vuelve a las/);
  assert.ok(!text.includes(".."), `doble punto en cupo: ${text}`);
});

test("la línea del cupo dice a qué cuenta pasó y por qué", () => {
  const until = new Date(2026, 8, 25, 7, 0).getTime();
  const change = quotaChangeText({ from: "Cuenta 1", to: "Cuenta 2", until: until });
  assert.match(
    change,
    /^Se acabó el cupo de Cuenta 1; la tarea siguió con Cuenta 2\. Cuenta 1 vuelve el .*7:00/,
  );
  assert.ok(!change.includes(".."), `doble punto en cambio de cupo: ${change}`);
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 0, 0);
  const today = quotaChangeText({ from: "Cuenta 1", to: "Cuenta 2", until: todayEnd.getTime() });
  assert.match(today, /Cuenta 1 vuelve a las .*11:59|Cuenta 1 vuelve a las .*23:59/);
  assert.doesNotMatch(today, /\d{4}/, `sobra la fecha: ${today}`);
  assert.equal(
    quotaChangeText({ from: "Cuenta 1", to: "Cuenta 2" }),
    "Límite alcanzado en Cuenta 1 · continuó con Cuenta 2",
  );
  assert.equal(
    quotaChangeText({ from: "Cuenta 1" }),
    "Volvió el cupo de Cuenta 1; la tarea sigue.",
  );
  assert.equal(quotaChangeText({}), "Volvió el cupo; la tarea sigue.");
});

test("solo el cupo y el saldo agotados quedan resueltos por la línea del cupo", () => {
  assert.ok(quotaResolves("sin_cupo"));
  assert.ok(quotaResolves("sin_saldo"));
  for (const other of ["credencial", "proveedor_caido", "tope_de_gasto", "desconocido", undefined]) {
    assert.ok(!quotaResolves(other), `«${other}» no lo resuelve otra cuenta`);
  }
});

test("las filas de la Bandeja antigua sobreviven a reabrir su historial", () => {
  const sender = { folder: "p", task: "h1", title: "Revisión", provider: "claude" };
  const msgs = transcript([
    { role: "system", text: "Revisé el módulo.", meta: "task_finished", from_task: sender, hops: 1 },
    { role: "system", text: "", meta: "task_finished_read", from_task: sender, hops: 1 },
    { role: "system", text: "", meta: "task_chain_limit", from_task: sender, hops: 4 },
    { role: "system", text: "", meta: "woke_by_tasks", woke_by: ["h1", "h2"], hops: 1 },
    { role: "system", text: "", meta: "woke_by_tasks" },
  ]);
  assert.deepEqual(
    msgs.map((m) => m.meta),
    ["task_finished", "task_finished_read", "task_chain_limit", "woke_by_tasks", "woke_by_tasks"],
  );
  assert.equal(msgs[0].fromTask?.title, "Revisión");
  assert.deepEqual(msgs[3].woke_by, ["h1", "h2"]);
  assert.equal(msgs[4].woke_by, undefined);
  assert.ok(msgs.every((m) => isInboxRow(m.meta)));
});

test("cada fila histórica de la Bandeja dice algo distinto y sin la clave a la vista", () => {
  const texts = [
    rowText("task_finished", "Revisión", 0),
    rowText("task_finished_read", "Revisión", 0),
    rowText("task_chain_limit", "Revisión", 0),
    rowText("woke_by_tasks", null, 2),
    rowText("woke_by_tasks", null, 1),
    rowText("woke_by_tasks", null, 0),
    rowText("task_finished", null, 0),
  ];
  for (const text of texts) assert.ok(!/chat\.inbox|\{/.test(text), text);
  assert.equal(new Set(texts).size, texts.length);
  assert.match(texts[0], /Revisión/);
  assert.match(texts[2], new RegExp(String(MAX_HOPS)));
  assert.match(texts[3], /2/);
  assert.ok(!/\d/.test(texts[5]), `sin ids no se inventa cuántas: ${texts[5]}`);
});

// Rust abre el turno que contesta a la terminal con una línea sin texto; sin
// ella, al reabrir la tarea la respuesta del agente parece llegar de la nada.
test("la línea con que el agente contesta a la terminal sobrevive a reabrir la tarea", () => {
  const msgs = transcript([
    { role: "shell", text: "pnpm test", shell: { cwd: "/p", output: "ok", exit_code: 0, duration_ms: 1200, truncated: false } },
    { role: "system", text: "", meta: "shell_reply" },
    { role: "agent", text: "Pasaron todas." },
  ]);
  assert.deepEqual(msgs.map((m) => m.meta ?? m.role), ["usó", "shell_reply", "agent"]);
  assert.equal(msgs[0].shell?.duration_ms, 1200);
});

test("la respuesta entregada es una fila de sistema con el título, también la guardada antes", () => {
  const recipient = { folder: "p", task: "mfpbwsj1", title: "Revisión del contrato", provider: "claude" };
  const [current, old] = transcript([
    { role: "system", text: "", meta: "respondido", from_task: recipient, hops: 2 },
    { role: "system", text: "Respuesta entregada a la tarea «mfpbwsj1». Salto 2.", meta: "respondido" },
  ]);
  assert.ok(isInboxRow(current.meta) && isInboxRow(old.meta), "cae en «Trabajo»");
  const text = rowText("respondido", current.fromTask?.title ?? null, 0);
  assert.match(text, /Revisión del contrato/);
  const said = rowText("respondido", old.fromTask?.title ?? null, 0);
  for (const frase of [text, said]) {
    assert.ok(!/chat\.|\{|mfpbwsj1|Salto/.test(frase), frase);
  }
  assert.notEqual(said, rowText("task_finished", null, 0));
});

test("la entrega guardada antes nombra su tarea por el id de su prosa", () => {
  assert.equal(oldDeliveryId("Respuesta entregada a la tarea «mfpbwsj1». Salto 2."), "mfpbwsj1");
  assert.equal(oldDeliveryId("Respuesta entregada."), null);
  assert.equal(oldDeliveryId(""), null);
});


test("un fallo antes de arrancar conserva el diagnóstico y ofrece instrucciones", () => {
  const message = mensajeDeFallo({ code: "launch_failed", message: "spawn failed" });
  assert.match(failureText(message), /No se pudo completar la acción/);
  assert.match(failureText(message), /Inténtalo de nuevo/);
  assert.doesNotMatch(failureText(message), /soporte/i);
  assert.match(message.fallo.detail, /launch_failed/);
  assert.match(message.fallo.detail, /spawn failed/);
  assert.doesNotMatch(failureText(message), /object Object/);
});

test("el historial con object Object ofrece una salida al volver a abrirlo", () => {
  for (const fallo of [undefined, { clase: "desconocido", detail: "" }, { clase: "future_class", detail: "" }]) {
    const text = failureText({ text: "[object Object]", fallo });
    assert.match(text, /Inténtalo de nuevo/);
    assert.doesNotMatch(text, /soporte/i);
    assert.doesNotMatch(text, /object Object/);
  }
});

test("a handler limit preserves its explanation and structured diagnostic", () => {
  const error = {
    code: "handler_limit_unenforceable",
    message_key: "cli.error.handler_limit_unenforceable",
    detail: { provider: "codex", reason: "permissions_ceiling", alternatives: ["claude"] },
  };
  const message = mensajeDeFallo(error);
  assert.match(message.text, /l\u00edmites del encargado/);
  assert.match(message.fallo.detail, /permissions_ceiling/);
  assert.match(message.fallo.detail, /claude/);
  assert.doesNotMatch(message.text, /object Object|cli\.error/);
});

test("handler notices remain translated when history is reloaded", () => {
  for (const meta of ["handler_definition_modified", "handler_memory_in_doubt", "handler_memory_unavailable", "handler_memory_legacy", "handler_requires_tool_missing"]) {
    const text = failureText({ text: meta, meta });
    assert.doesNotMatch(text, /handler_|chat\.notice/);
    assert.ok(text.length > 20);
  }
});


test("a handler notice saved with engine prose uses the window catalog and keeps the tool", () => {
  const saved = { text: "El encargado pide la herramienta `danil-lab-missing-tool` y no está en el PATH de este turno.", meta: "handler_requires_tool_missing" };
  assert.equal(handlerNotice(saved), failureText(saved));
  assert.match(handlerNotice(saved) ?? "", /\(danil-lab-missing-tool\)$/);
  assert.notEqual(handlerNotice(saved), saved.text);
  assert.equal(handlerNotice({ text: "otro aviso", meta: "aviso" }), null);
});

test("a notice the engine saves as a catalog key reads as its phrase", () => {
  assert.doesNotMatch(failureText({ text: "chat.mentions.in_code" }), /chat\.mentions/);
  assert.match(failureText({ text: "chat.mentions.in_code" }), /código/);
});

import { handlerMutation, pendingHandlerOperation, resumeHandlerOperation, staleReason } from "../../../../packages/features/projects/src/queries/handlerOperations.ts";

test("an uncertain handler mutation survives scope switches and resumes without repeating", async () => {
  let mutations = 0;
  const unknown = { detail: { detail: { operation: "op-7" } } };
  await assert.rejects(handlerMutation("workspace-a/folder/handler", "approve", async () => { mutations++; throw unknown; }));
  await handlerMutation("workspace-b/folder/handler", "revoke", async () => true);
  assert.equal(pendingHandlerOperation("workspace-a/folder/handler")?.operation, "op-7");
  await assert.rejects(handlerMutation("workspace-a/folder/handler", "release", async () => { mutations++; }));
  await assert.rejects(resumeHandlerOperation("workspace-a/folder/handler", async id => { assert.equal(id, "op-7"); throw new Error("offline"); }));
  assert.ok(pendingHandlerOperation("workspace-a/folder/handler"));
  await resumeHandlerOperation("workspace-a/folder/handler", async id => { assert.equal(id, "op-7"); return {}; });
  assert.equal(pendingHandlerOperation("workspace-a/folder/handler"), undefined);
  assert.equal(mutations, 1);
});
test("a terminal handler receipt releases the mutation lock and retains its error", async () => {
  await assert.rejects(handlerMutation("terminal-scope", "approve", async () => { throw { detail: { detail: { operation: "op-8" } } }; }));
  const terminal = { detail: { detail: { operation: "op-8", settled: true, detail: { read_tools: ["read"] } } } };
  await assert.rejects(resumeHandlerOperation("terminal-scope", async () => { throw terminal; }), e => e === terminal);
  assert.equal(pendingHandlerOperation("terminal-scope"), undefined);
});

test("a stale approval reads its reason as a phrase, never the engine code", () => {
  const approval = { digest: "sha256:a", at: 1, by: "person", revoked_at: null };
  const revoked = staleReason({ approval: { ...approval, revoked_at: 2 }, dirty: false });
  const changed = staleReason({ approval, dirty: false });
  assert.ok(revoked.length > 5 && changed.length > 5 && revoked !== changed);
  assert.doesNotMatch(revoked + changed, /revoked|settings\.handler|sha256/);
  assert.equal(staleReason({ approval, dirty: true }), "");
});

test("un trozo que ya no existe se dice como versión nueva, con «Recargar» y sin el TypeError", () => {
  // El chunk de `handoverSend` de un despliegue anterior, al enviar.
  const error = new TypeError("Failed to fetch dynamically imported module: https://app.danil.ai/assets/handoverSend-B1x.js");
  const fila = { role: "system", meta: "fallo", ...mensajeDeFallo(error) };
  assert.equal(fila.text, "Hay una versión nueva de Danil. Recarga la página.");
  assert.deepEqual(fila.fallo, { clase: "nueva_version", status_class: "action_required", detail: "", action: "reload" }, "nada técnico que reportar");
  assert.equal(failureText(fila), "Hay una versión nueva de Danil. Recarga la página.");
  assert.deepEqual(rowAction(fila, true), { accion: "recargar", clave: "common.failure.reload" });
  const es = JSON.parse(readFileSync(join(root, "src/locales/es/common.json"), "utf8")) as Record<string, string>;
  assert.equal(es["common.failure.reload"], "Recargar");
  // Otro TypeError sigue su camino de siempre, con su detalle.
  const otro = mensajeDeFallo(new TypeError("Cannot read properties of undefined (reading 'x')"));
  assert.equal(otro.fallo.clase, "desconocido");
  assert.match(otro.fallo.detail, /Cannot read properties/);
});

test("respuesta_cortada muestra frase limpia en es y en, sin spinner y con «Reintentar»", () => {
  const row = {
    role: "system",
    meta: "fallo",
    text: "crudo",
    fallo: {
      clase: "respuesta_cortada",
      status_class: "error" as const,
      action: "retry",
      detail: "x",
    },
  };
  const st = statusDelHilo(row);
  assert.equal(st.code, "respuesta_cortada");
  assert.equal(st.clase, "error");
  assert.equal(st.action, "retry");
  assert.equal(statusPresentation(st).icon, "none");
  assert.equal(failureText(row), "La respuesta se cortó antes de terminar.");
  assert.deepEqual(rowAction(row, true), { accion: "reintentar", clave: "chat.failure.retry" });
  const es = JSON.parse(readFileSync(join(root, "src/locales/es/chat.json"), "utf8")) as Record<string, string>;
  const en = JSON.parse(readFileSync(join(root, "src/locales/en/chat.json"), "utf8")) as Record<string, string>;
  assert.equal(es["chat.failure.respuesta_cortada"], "La respuesta se cortó antes de terminar.");
  assert.equal(en["chat.failure.respuesta_cortada"], "The answer was cut off before it finished.");
});

test("insufficient_funds_for_request muestra saldo restante en es y en, acción de compra y conserva el modelo usado", () => {
  // Forma aditiva del motor: mantiene clase="sin_saldo" para compatibilidad con apps publicadas
  // y manda el motivo exacto + saldo + modelo en campos aditivos.
  const row = {
    role: "system",
    meta: "fallo",
    text: "crudo",
    fallo: {
      clase: "sin_saldo",
      motivo: "insufficient_funds_for_request",
      status_class: "action_required" as const,
      action: "top_up",
      detail: "x",
      available_mxn_micro: "3500000",
      model: "danil-credits/danil/avanzado",
    },
  };
  const st = statusDelHilo(row);
  assert.equal(st.code, "insufficient_funds_for_request");
  assert.equal(st.clase, "action_required");
  assert.equal(st.action, "top_up");
  assert.equal(st.availableMxnMicro, "3500000");
  assert.equal(st.model, "danil-credits/danil/avanzado");
  assert.equal(
    failureText(row),
    "Tu saldo no alcanza para esta respuesta. Te quedan 3.5 créditos.",
  );
  assert.deepEqual(rowAction(row, true), { accion: "creditos", clave: "chat.failure.top_up" });

  // Saldo cero (clase="sin_saldo" + motivo="insufficient_credits") mantiene la frase habitual.
  const zeroRow = {
    role: "system",
    meta: "fallo",
    text: "crudo",
    fallo: {
      clase: "sin_saldo",
      motivo: "insufficient_credits",
      status_class: "action_required" as const,
      action: "top_up",
      detail: "x",
      available_mxn_micro: "0",
    },
  };
  assert.equal(statusDelHilo(zeroRow).code, "sin_saldo");
  assert.equal(failureText(zeroRow), "Se acabó el saldo de esta cuenta.");

  const es = JSON.parse(readFileSync(join(root, "src/locales/es/chat.json"), "utf8")) as Record<string, string>;
  const en = JSON.parse(readFileSync(join(root, "src/locales/en/chat.json"), "utf8")) as Record<string, string>;
  assert.equal(es["chat.failure.insufficient_funds_for_request"], "Tu saldo no alcanza para esta respuesta.");
  assert.equal(en["chat.failure.insufficient_funds_for_request"], "Your balance isn't enough for this answer.");
  assert.equal(es["chat.failure.balance_left"], "Te quedan {count} créditos.");
  assert.equal(en["chat.failure.balance_left"], "You have {count} credits left.");

  // Singular, inglés y ausencia de saldo (la pantalla nunca adivina).
  const oneCreditStatus = statusDelHilo({
    meta: "fallo",
    text: "",
    fallo: {
      clase: "sin_saldo",
      motivo: "insufficient_funds_for_request",
      detail: "402",
      available_mxn_micro: "1000000",
    },
  });
  assert.equal(formatStatusPhrase(oneCreditStatus, "es"), "Tu saldo no alcanza para esta respuesta. Te queda 1 crédito.");
  assert.equal(formatStatusPhrase(oneCreditStatus, "en"), "Your balance isn't enough for this answer. You have 1 credit left.");
  assert.equal(formatStatusPhrase(st, "en"), "Your balance isn't enough for this answer. You have 3.5 credits left.");

  const noBalanceStatus = statusDelHilo({
    meta: "fallo",
    text: "",
    fallo: { clase: "sin_saldo", motivo: "insufficient_funds_for_request", detail: "402" },
  });
  assert.equal(formatStatusPhrase(noBalanceStatus, "es"), "Tu saldo no alcanza para esta respuesta.");
  assert.equal(formatStatusPhrase(noBalanceStatus, "en"), "Your balance isn't enough for this answer.");

  // Botón de modelo más ligero: solo aparece cuando el servidor manda `affordable_model`
  // válido por forma (`^danil/[a-z0-9-]{1,40}$`), existe en la lista de modelos de la app
  // y no es igual ni más capaz que el actual. La app nunca fija nombres ni deduce niveles.
  const rowWithAffordable = {
    role: "system",
    meta: "fallo",
    text: "crudo",
    fallo: {
      clase: "sin_saldo",
      motivo: "insufficient_funds_for_request",
      status_class: "action_required" as const,
      action: "top_up",
      detail: "402",
      available_mxn_micro: "1200000",
      model: "danil-credits/danil/avanzado",
      affordable_model: "danil/ligero",
    },
  };
  assert.equal(statusDelHilo(rowWithAffordable).affordableModel, "danil/ligero");
  assert.equal(statusDelHilo(row).affordableModel, undefined);
  // Nivel futuro con forma válida pasa sin lista fija en código.
  const rowWithFutureTier = {
    ...rowWithAffordable,
    fallo: { ...rowWithAffordable.fallo, affordable_model: "danil/rapido" },
  };
  assert.equal(statusDelHilo(rowWithFutureTier).affordableModel, "danil/rapido");
  // Valor mal formado se ignora sin romper el mensaje de error.
  const rowWithMalformed = {
    ...rowWithAffordable,
    fallo: { ...rowWithAffordable.fallo, affordable_model: "otro/modelo" },
  };
  assert.equal(statusDelHilo(rowWithMalformed).affordableModel, undefined);
  assert.equal(statusDelHilo(rowWithMalformed).code, "insufficient_funds_for_request");
  assert.match(failureText(rowWithMalformed), /1\.2/);
  assert.equal(
    statusDelHilo({
      ...rowWithAffordable,
      fallo: { ...rowWithAffordable.fallo, affordable_model: "danil/MAYUS" },
    }).affordableModel,
    undefined,
  );
  assert.equal(
    statusDelHilo({
      ...rowWithAffordable,
      fallo: { ...rowWithAffordable.fallo, affordable_model: `danil/${"a".repeat(41)}` },
    }).affordableModel,
    undefined,
  );

  const creditsClaudeSurface = {
    id: "danil-credits-claude",
    provider: "claude",
    label: "Danil Credits",
    catalogo: "de_pago" as const,
    usable: true,
    marca: null,
    porque: null,
  };
  const claudeCatalog = (models: { id: string; label: string; gratis?: boolean }[]) => ({
    claude: {
      provider: "claude",
      fallback: false,
      models: models.map((m) => ({
        id: m.id,
        label: m.label,
        note: null,
        efforts: [],
        default_effort: null,
        gratis: m.gratis ?? false,
      })),
    },
  });
  const options = opcionesDeModelos(
    [creditsClaudeSurface],
    claudeCatalog([
      { id: "danil-credits/danil/ligero", label: "Ligero" },
      { id: "danil-credits/danil/equilibrado", label: "Equilibrado" },
      { id: "danil-credits/danil/avanzado", label: "Avanzado" },
    ]),
  );
  assert.equal(options.length, 3);
  // 1) Alcanza para Ligero y no para Equilibrado: ofrece Ligero directamente (salta Equilibrado).
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    })?.model.id,
    "danil-credits/danil/ligero",
  );
  // Alcanza para Equilibrado desde Avanzado -> ofrece Equilibrado.
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/equilibrado",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    })?.model.id,
    "danil-credits/danil/equilibrado",
  );
  // Alcanza para Ligero desde Equilibrado -> ofrece Ligero.
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/equilibrado",
      currentSurface: "danil-credits-claude",
      options,
    })?.model.id,
    "danil-credits/danil/ligero",
  );
  // 2) No alcanza para ninguno (servidor omite `affordable_model`) -> sin botón, solo «Comprar créditos».
  assert.equal(
    lighterCreditsOption({
      affordableModel: null,
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  // 3) Sin campo `affordable_model` -> nunca deduce un nivel más ligero.
  assert.equal(
    lighterCreditsOption({
      affordableModel: undefined,
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: undefined,
      currentModel: "danil-credits/danil/equilibrado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  // 4) Modelo actual igual o menos capaz que el sugerido -> sin botón.
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/equilibrado",
      currentModel: "danil-credits/danil/equilibrado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/equilibrado",
      currentModel: "danil-credits/danil/ligero",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/ligero",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "opencode-go/kimi",
      currentSurface: "opencode",
      options,
    }),
    null,
  );
  // 5) Si currentModel no está en `sameSurface` (orden no demostrable, p. ej. retirado del
  //    catálogo o renombrado), falla cerrado y nunca ofrece un nivel que podría ser más capaz.
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/avanzado",
      currentModel: "danil-credits/danil/ultra-ligero",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/retirado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  // 6) Nivel futuro que llega por el catálogo real pasando por `opcionesDeModelos()` (no a mano)
  //    se conserva y se ofrece con su nombre de catálogo; el id de piloto retirado sigue descartado.
  const futureOptions = opcionesDeModelos(
    [creditsClaudeSurface],
    claudeCatalog([
      { id: "danil-credits/danil/rapido", label: "Rápido" },
      { id: "danil-credits/danil/ligero", label: "Ligero" },
      { id: "danil-credits/danil/equilibrado", label: "Equilibrado" },
      { id: "danil-credits/danil/avanzado", label: "Avanzado" },
      { id: "danil-credits/deepseek/deepseek-v4.1-flash", label: "Retirado" },
    ]),
  );
  assert.deepEqual(
    futureOptions.map((o) => o.model.id),
    [
      "danil-credits/danil/rapido",
      "danil-credits/danil/ligero",
      "danil-credits/danil/equilibrado",
      "danil-credits/danil/avanzado",
    ],
  );
  const futureHit = lighterCreditsOption({
    affordableModel: "danil/rapido",
    currentModel: "danil-credits/danil/avanzado",
    currentSurface: "danil-credits-claude",
    options: futureOptions,
  });
  assert.equal(futureHit?.model.id, "danil-credits/danil/rapido");
  assert.equal(futureHit?.model.label, "Rápido");

  // Nivel con forma válida pero ausente de la lista de modelos de la app -> sin botón y sin romper error.
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/fantasma",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/avanzado",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil-credits/danil/ligero",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
    }),
    null,
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options,
      modelLocked: true,
    }),
    null,
  );
  const unusableOptions = opcionesDeModelos(
    [{ ...creditsClaudeSurface, usable: false }],
    claudeCatalog([
      { id: "danil-credits/danil/ligero", label: "Ligero" },
      { id: "danil-credits/danil/avanzado", label: "Avanzado" },
    ]),
  );
  assert.equal(
    lighterCreditsOption({
      affordableModel: "danil/ligero",
      currentModel: "danil-credits/danil/avanzado",
      currentSurface: "danil-credits-claude",
      options: unusableOptions,
    }),
    null,
  );
});

test("saldo_incompleto muestra frase limpia en es y en, sin prefijo de error ni spinner, con «Comprar créditos»", () => {
  const row = {
    role: "system",
    meta: "fallo",
    text: "crudo",
    fallo: {
      clase: "saldo_incompleto",
      status_class: "action_required" as const,
      action: "top_up",
      detail: "x",
    },
  };
  const st = statusDelHilo(row);
  assert.equal(st.code, "saldo_incompleto");
  assert.equal(st.clase, "action_required");
  assert.equal(st.action, "top_up");
  const ui = statusPresentation(st);
  assert.equal(ui.icon, "none");
  assert.equal(ui.showPrefix, false);
  assert.equal(failureText(row), "Tu saldo no alcanzó para la respuesta completa.");
  assert.deepEqual(rowAction(row, true), { accion: "creditos", clave: "chat.failure.top_up" });
  const es = JSON.parse(readFileSync(join(root, "src/locales/es/chat.json"), "utf8")) as Record<string, string>;
  const en = JSON.parse(readFileSync(join(root, "src/locales/en/chat.json"), "utf8")) as Record<string, string>;
  assert.equal(es["chat.failure.saldo_incompleto"], "Tu saldo no alcanzó para la respuesta completa.");
  assert.equal(en["chat.failure.saldo_incompleto"], "Your balance wasn't enough for the full answer.");
});
