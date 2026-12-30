#!/usr/bin/env node
/** Lanzar y seguir un turno: rama base, estado autoritativo, respuestas en vuelo e historia. */
import assert from "node:assert/strict";
import { sleep, waitFor } from "../../tests/helpers/jsdom-app.mjs";
import { TASK_AFTER_QUEUE, RESPONSES, boot, bootByFolder } from "../../tests/helpers/mount-guard.mjs";

const branchSubmissions = [];
let finishBranchRefresh;
let finishBranchDetails;
const localBranches = { selected: "refs/heads/dev", fetched_at: null, branches: [
  { reference: "refs/heads/dev", name: "dev", remote: false, commit: "abc", ahead: 1, behind: 0 },
  { reference: "refs/remotes/origin/dev", name: "origin/dev", remote: true, commit: "def", ahead: null, behind: null },
] };
const branchPicker = await bootByFolder("listo", "task-base-picker", {
  ...RESPONSES,
  list_projects: [{ id: "git-project", name: "Laboratorio", kind: "git", working_directory: "/lab", sources: [] }],
  list_live_sessions: TASK_AFTER_QUEUE.list_live_sessions,
  load_session: TASK_AFTER_QUEUE.load_session,
  load_queue: [],
  list_models: { ...RESPONSES.list_models, models: [
    ...RESPONSES.list_models.models,
    { id: "gpt-alternate", label: "GPT Alternate", gratis: null, note: null, efforts: ["low", "high"], default_effort: "low" },
  ] },
  project_base_branches: ({ refresh, details }) => details
    ? new Promise(resolve => { finishBranchDetails = () => resolve(localBranches); })
    : refresh
    ? new Promise(resolve => { finishBranchRefresh = () => resolve(localBranches); })
    : localBranches,
  send_message: args => { branchSubmissions.push(args); return "branch-task"; },
});
const branchDoc = branchPicker.w.document;
branchDoc.querySelector('[data-destino="git-project"] [data-folder-open]').click();
const newTaskHeaderBtn = await waitFor(
  () => [...branchDoc.querySelectorAll("header button")].find(b => b.textContent.trim() === "Nueva tarea"),
  { message: "header Nueva tarea button did not appear" },
);
newTaskHeaderBtn.click();
const branchButton = await waitFor(
  () => branchDoc.querySelector('button[aria-label="Rama base"]'),
  { message: "Rama base button did not appear" },
);
const projectButton = branchDoc.querySelector('button[aria-label="Proyecto"]');
assert.ok(projectButton.parentElement.contains(branchButton), "project and branch share the context row");
assert.equal(branchButton.closest("form"), null);
await waitFor(() => branchButton.textContent.trim() === "dev", { message: "default branch dev did not render" });
branchButton.click();
await waitFor(
  () => typeof finishBranchDetails === "function" && [...branchDoc.querySelectorAll("button")].some(button => button.textContent === "dev"),
  { message: "branch popover did not open" },
);
assert.equal(branchDoc.querySelector('button[aria-label="Rama base"]').textContent.trim(), "dev");
const mentionReads = branchPicker.commands.filter(command => command === "list_mentions").length;
const typingPrompt = branchDoc.querySelector("textarea");
for (let index = 0; index < 100; index += 1) {
  typingPrompt.value = `Texto ${index}`;
  typingPrompt.dispatchEvent(new branchPicker.w.Event("input", { bubbles: true }));
}
await sleep(30);
assert.equal(branchPicker.commands.filter(command => command === "list_mentions").length, mentionReads);
const refreshBranchesBtn = await waitFor(
  () => [...branchDoc.querySelectorAll("button")].find(button => button.textContent.includes("Actualizar ramas")),
  { message: "Actualizar ramas button not found" },
);
refreshBranchesBtn.click();
await waitFor(() => typeof finishBranchRefresh === "function", { message: "branch refresh did not start" });
assert.equal(branchDoc.querySelector('button[aria-label="Rama base"]').disabled, false);
(await waitFor(() => [...branchDoc.querySelectorAll("button")].find(b => b.textContent === "origin"), { message: "origin tab not found" })).click();
(await waitFor(() => [...branchDoc.querySelectorAll("button")].find(b => b.textContent === "origin/dev"), { message: "origin/dev option not found" })).click();
await waitFor(
  () => {
    const trigger = branchDoc.querySelector('button[aria-label="Rama base"]');
    return trigger?.textContent.trim() === "origin/dev"
      && branchDoc.activeElement === trigger
      && ![...branchDoc.querySelectorAll("button")].some(b => b.textContent.includes("Actualizar ramas"));
  },
  { message: "origin/dev not selected or branch popover did not restore focus" },
);
branchDoc.querySelector('button[aria-label^="Modelo: GPT-5.6"]').click();
(await waitFor(
  () => [...branchDoc.querySelectorAll('[role="option"]')].find(button => button.textContent.includes("GPT Alternate")),
  { message: "GPT Alternate option not found" },
)).click();
await waitFor(
  () => {
    const trigger = branchDoc.querySelector('button[aria-label^="Modelo: GPT Alternate"]');
    return trigger?.getAttribute("aria-expanded") !== "true"
      && !branchDoc.querySelector('[role="listbox"]');
  },
  { message: "GPT Alternate did not become active and close the model panel" },
);
// Elegir un modelo cierra el panel: la cápsula de razonamiento se abre desde la píldora y se mueve con el teclado.
const reasoningSlider = () => branchDoc.querySelector('[role="slider"][aria-label="Cuánto piensa antes de responder"]');
if (!reasoningSlider()) {
  branchDoc.querySelector('button[aria-label^="Modelo: GPT Alternate"]').click();
}
await waitFor(
  () => reasoningSlider() && branchDoc.querySelector('button[aria-label^="Modelo: GPT Alternate"]')?.getAttribute("aria-expanded") === "true",
  { message: "el panel del modelo trae la cápsula de razonamiento" },
);
for (let step = 0; step < 8 && !reasoningSlider().getAttribute("aria-valuetext").startsWith("Alto"); step++) {
  reasoningSlider().dispatchEvent(new branchPicker.w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  await sleep(30);
}
assert.match(reasoningSlider().getAttribute("aria-valuetext"), /^Alto/, "las flechas llevan la cápsula al nivel Alto");
branchDoc.querySelector('[data-sesion="s1"]').click();
await waitFor(() => branchDoc.querySelector('button[aria-label^="Modelo: GPT-5.6"]'), { message: "s1 model did not restore" });
branchDoc.querySelector('[data-destino="git-project"] button[title="Nueva tarea en Laboratorio"]').click();
await waitFor(
  () => branchDoc.querySelector("textarea")?.value === "Texto 99"
    && branchDoc.querySelector('button[aria-label="Rama base"]')?.textContent.trim() === "origin/dev"
    && branchDoc.querySelector('button[aria-label="Modelo: GPT Alternate. Razonamiento: Alto"]'),
  { message: "el razonamiento elegido sigue en la caja" },
);
const branchPrompt = branchDoc.querySelector("textarea");
finishBranchRefresh();
finishBranchDetails();
await sleep(30);
assert.equal(branchDoc.querySelector('button[aria-label="Rama base"]').textContent.trim(), "origin/dev");
branchPrompt.value = "Comprueba la rama";
branchPrompt.dispatchEvent(new branchPicker.w.Event("input", { bubbles: true }));
branchPrompt.closest("form").dispatchEvent(new branchPicker.w.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => branchSubmissions.length >= 1, { message: "branch submission did not fire" });
assert.equal(branchSubmissions[0]?.baseRef, "refs/remotes/origin/dev");
assert.equal(branchSubmissions[0]?.model, "gpt-alternate");
assert.equal(branchSubmissions[0]?.effort, "high");
branchDoc.querySelector('[data-destino="git-project"] [data-folder-open]').click();
(await waitFor(
  () => [...branchDoc.querySelectorAll("header button")].find(b => b.textContent.trim() === "Nueva tarea"),
  { message: "second Nueva tarea button did not appear" },
)).click();
await waitFor(() => branchDoc.querySelector('button[aria-label="Rama base"]')?.textContent.trim() === "dev", { message: "default branch dev did not reset" });
const defaultPrompt = branchDoc.querySelector("textarea");
defaultPrompt.value = "Usa la predeterminada del proyecto";
defaultPrompt.dispatchEvent(new branchPicker.w.Event("input", { bubbles: true }));
defaultPrompt.closest("form").dispatchEvent(new branchPicker.w.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => branchSubmissions.length >= 2, { message: "second branch submission did not fire" });
assert.equal(branchSubmissions[1]?.baseRef, null, "automatic default is resolved by the backend, not stored as a task override");
assert.deepEqual(branchPicker.failures, []);
const deadBase = { selected: "refs/heads/borrada", fetched_at: null, branches: [
  { reference: "refs/heads/dev", name: "dev", remote: false, commit: "abc", ahead: null, behind: null },
] };
const missingBase = await bootByFolder("listo", "task-base-missing", {
  ...RESPONSES,
  list_live_sessions: TASK_AFTER_QUEUE.list_live_sessions,
  list_projects: [{ id: "git-project", name: "Laboratorio", kind: "git", working_directory: "/lab", sources: [] }],
  project_base_branches: () => deadBase,
});
const missingDoc = missingBase.w.document;
missingDoc.querySelector('[data-destino="git-project"] [data-folder-open]').click();
(await waitFor(
  () => [...missingDoc.querySelectorAll("header button")].find(b => b.textContent.trim() === "Nueva tarea"),
  { message: "missingBase Nueva tarea button did not appear" },
)).click();
const missingButton = await waitFor(() => missingDoc.querySelector('button[aria-label="Rama base"]'), { message: "missingBase Rama base button did not appear" });
await waitFor(() => missingButton.textContent.trim() === "borrada", { message: "borrada branch label did not render" });
assert.ok(missingButton.className.includes("text-error-strong"), "a saved base that no longer exists is painted with the error token");
assert.ok([...missingDoc.querySelectorAll("span")].some(span => span.textContent === "La rama base ya no existe. Elige otra antes de iniciar la tarea."));
missingButton.click();
await waitFor(() => [...missingDoc.querySelectorAll("button")].some(button => button.textContent === "dev"), { message: "missingBase popover did not list dev" });
assert.deepEqual(missingBase.failures, []);
const fastTurn = await boot("listo", "done-before-ack", {
  ...RESPONSES,
  turn_authors: () => new Promise(() => {}),
  list_live_sessions: [{ ...TASK_AFTER_QUEUE.list_live_sessions[0], id: "fast-turn", project: null }],
  load_session: { ...TASK_AFTER_QUEUE.load_session, id: "fast-turn", turns: [
    { role: "assistant", text: "Respuesta terminada antes del acuse", when: 1, author: { kind: "codex", name: null, verified_by: null, account: null } },
  ] },
  send_message: () => {
    fastTurn.emit("chat", { workspace: "w", session: "fast-turn", kind: "done", text: "", ok: false });
    return "fast-turn";
  },
});
const fastPrompt = fastTurn.w.document.querySelector("textarea");
fastPrompt.value = "Prueba de cierre temprano";
fastPrompt.dispatchEvent(new fastTurn.w.Event("input", { bubbles: true }));
fastPrompt.closest("form").dispatchEvent(new fastTurn.w.Event("submit", { bubbles: true, cancelable: true }));
await sleep(100);
assert.equal(fastTurn.commands.includes("send_message"), true);
assert.equal(fastTurn.w.document.querySelector('button[aria-label="Detener turno"]'), null);
assert.ok(fastTurn.w.document.body.textContent.includes("Respuesta terminada antes del acuse"));
assert.deepEqual(fastTurn.failures, []);

// Lo que llega con el turno ya cerrado no se pinta bajo «Trabajando», y la
// fila vieja de que una tarea lanzada terminó ya no se pinta.
const lateNotice = await boot("listo", "late-notice", {
  ...TASK_AFTER_QUEUE,
  load_session: { ...TASK_AFTER_QUEUE.load_session, turns: [
    { role: "agent", id: "answer", text: "Revisé todo." },
    { role: "system", text: "Se guardó el árbol.", meta: null },
    { role: "system", text: "La tarea «Revisión» terminó: listo.", meta: "task_completed",
      from_task: { folder: "", task: "child", title: "Revisión", provider: "claude" } },
  ] },
});
const lateDoc = lateNotice.w.document;
lateDoc.querySelector('[data-sesion="s1"]').click();
await sleep(150);
assert.ok(lateDoc.body.textContent.includes("Revisé todo."));
assert.ok(!lateDoc.body.textContent.includes("La tarea «Revisión» terminó: listo."));
assert.equal(lateDoc.querySelector('button[aria-label="Abrir la tarea «Revisión»"]'), null);
lateNotice.emit("chat", { kind: "notice", session: "s1", workspace: "w", text: "La tarea «Otra» terminó." });
await sleep(100);
assert.doesNotMatch(lateDoc.body.textContent, /Trabajando/);
assert.deepEqual(lateNotice.failures, []);

// La fila que dejó un traspaso de CLI es un separador propio al reabrir, no un
// paso de sistema escondido dentro de «Work».
const handoverRow = await boot("listo", "provider-handover-row", {
  ...TASK_AFTER_QUEUE,
  load_session: { ...TASK_AFTER_QUEUE.load_session, turns: [
    { role: "agent", id: "before", text: "Antes." },
    { role: "system", id: "handover", meta: "provider_handover",
      text: "La tarea pasó de Claude a Codex. Codex abre una sesión nueva y recibe la conversación como texto." },
    { role: "agent", id: "after", text: "Después." },
  ] },
});
const handoverDoc = handoverRow.w.document;
handoverDoc.querySelector('[data-sesion="s1"]').click();
await sleep(150);
const handoverLine = handoverDoc.querySelector("[data-provider-handover]");
assert.ok(handoverLine, "la fila del traspaso se pinta al reabrir la tarea");
assert.ok(handoverLine.textContent.includes("pasó de Claude a Codex"));
assert.ok(handoverDoc.body.textContent.includes("Antes."));
assert.ok(handoverDoc.body.textContent.includes("Después."));
assert.deepEqual(handoverRow.failures, []);

// Un `!` con un traspaso confirmado corre y contesta con el CLI de la sesión;
// el pendiente no se gasta y el siguiente mensaje normal sí lo consiente.
const shellCalls = [];
const answerCalls = [];
const handoverCalls = [];
let shellApp;
let shellDoneSettled = false;
const shellWithPending = await boot("listo", "shell-with-handover", {
  ...TASK_AFTER_QUEUE,
  machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["provider_handoff_v1"] }],
  load_session: () => ({
    ...TASK_AFTER_QUEUE.load_session,
    can_hand_over: true,
    hand_over_blocked: null,
    turns: shellDoneSettled
      ? [...TASK_AFTER_QUEUE.load_session.turns, { role: "agent", id: "after-shell", text: "Salida lista" }]
      : TASK_AFTER_QUEUE.load_session.turns,
  }),
  list_surfaces: [
    { id: "codex", provider: "codex", label: "Codex", catalogo: "todo", usable: true, marca: null, porque: null },
    { id: "claude", provider: "claude", label: "Claude Code", catalogo: "todo", usable: true, marca: null, porque: null },
  ],
  set_session_provider: (args) => { handoverCalls.push(args); return null; },
  run_shell_command: (args) => {
    shellCalls.push(args);
    shellApp.emit("chat", { workspace: "w", session: "s1", kind: "shell_started", text: args.command, id: "shell-1", target: "/tmp" });
    return { session: "s1", turn: { role: "shell", id: "shell-turn", text: args.command } };
  },
  answer_shell_output: (args) => { answerCalls.push(args); return true; },
});
shellApp = shellWithPending;
const shellDoc = shellWithPending.w.document;
shellDoc.querySelector('[data-sesion="s1"]').click();
await waitFor(
  () => shellDoc.querySelector('[data-sesion="s1"][aria-current="true"]')
    && shellDoc.body.textContent.includes("Otra respuesta")
    && shellDoc.querySelector('button[aria-label^="Modelo:"]'),
  { message: "s1 did not finish loading in shellWithPending" },
);
shellDoc.querySelector('button[aria-label^="Modelo:"]').click();
(await waitFor(
  () => shellDoc.querySelector('nav[aria-label="Proveedores de modelos"] button[aria-label="Claude Code"]'),
  { message: "Claude Code provider button did not appear" },
)).click();
(await waitFor(
  () => shellDoc.querySelector('[role="listbox"] [role="group"][aria-label="Claude Code"] [role="option"]'),
  { message: "Claude Code model option did not appear" },
)).click();
const confirmHandover = await waitFor(
  () => [...shellDoc.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === "Cambiar"),
  { message: "la confirmación del traspaso se abre" },
);
confirmHandover.click();
await waitFor(() => !shellDoc.querySelector('[role="dialog"]'), { message: "handover dialog did not close" });
const shellInput = shellDoc.querySelector("textarea");
shellInput.value = "!echo hola";
shellInput.dispatchEvent(new shellWithPending.w.Event("input", { bubbles: true }));
shellInput.closest("form").dispatchEvent(new shellWithPending.w.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => shellCalls.length === 1, { message: "run_shell_command did not fire" });
assert.equal(shellCalls[0].provider, undefined, "un ! de una tarea abierta no manda provider");
shellWithPending.emit("chat", { workspace: "w", session: "s1", kind: "shell_done", id: "shell-1", text: "", meta: "0" });
await waitFor(
  () => answerCalls.length === 1 && shellDoc.querySelector('button[aria-label="Detener turno"]'),
  { message: "answer_shell_output did not start the follow-up turn" },
);
assert.equal(answerCalls[0].provider, "codex", "la salida del ! la contesta el CLI de la sesión");
assert.equal(answerCalls[0].model, "gpt-5.6", "la salida del ! usa el modelo de la sesión");
shellDoneSettled = true;
shellWithPending.emit("chat", { workspace: "w", session: "s1", kind: "done", text: "", ok: true });
await waitFor(
  () => !shellDoc.querySelector('button[aria-label="Detener turno"]')
    && shellDoc.querySelector('button[aria-label="Preguntar"]')
    && shellDoc.body.textContent.includes("Salida lista"),
  { message: "shell turn did not settle to Preguntar" },
);
const afterShell = shellDoc.querySelector("textarea");
afterShell.value = "Sigue";
afterShell.dispatchEvent(new shellWithPending.w.Event("input", { bubbles: true }));
afterShell.closest("form").dispatchEvent(new shellWithPending.w.Event("submit", { bubbles: true, cancelable: true }));
await waitFor(() => handoverCalls.length === 1, { message: "el pendiente sobrevive al !" });
assert.equal(handoverCalls[0].provider, "claude");
assert.deepEqual(shellWithPending.failures, []);

// El chip guarda en la tarea el modelo que la persona elige del CLI de la
// sesión (`session_model_v1`), con su esfuerzo. Con un traspaso confirmado, el
// modelo del otro CLI no se guarda: lo guarda su primer turno.
const sessionModelCalls = [];
const chipApp = await boot("listo", "session-model-chip", {
  ...TASK_AFTER_QUEUE,
  machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["provider_handoff_v1", "session_model_v1"] }],
  load_session: { ...TASK_AFTER_QUEUE.load_session, can_hand_over: true, hand_over_blocked: null },
  list_models: { ...RESPONSES.list_models, models: [
    ...RESPONSES.list_models.models,
    { id: "gpt-alternate", label: "GPT Alternate", gratis: null, note: null, efforts: ["low", "high"], default_effort: "low" },
  ] },
  list_surfaces: [
    { id: "codex", provider: "codex", label: "Codex", catalogo: "todo", usable: true, marca: null, porque: null },
    { id: "claude", provider: "claude", label: "Claude Code", catalogo: "todo", usable: true, marca: null, porque: null },
  ],
  set_session_provider: () => null,
  set_session_model: (args) => { sessionModelCalls.push(args); return null; },
});
const chipDoc = chipApp.w.document;
const pickModel = async (label) => {
  (await waitFor(() => chipDoc.querySelector('button[aria-label^="Modelo:"]'), { message: "chip model trigger did not render" })).click();
  const option = await waitFor(
    () => [...chipDoc.querySelectorAll('[role="listbox"] [role="option"]')].find((o) => o.textContent.includes(label)),
    { message: `el chip ofrece ${label}` },
  );
  option.click();
  await waitFor(() => chipDoc.querySelector(`button[aria-label^="Modelo: ${label}"]`), { message: `chip did not update to ${label}` });
};
chipDoc.querySelector('[data-sesion="s1"]').click();
await waitFor(
  () => chipDoc.querySelector('[data-sesion="s1"][aria-current="true"]')
    && chipDoc.body.textContent.includes("Otra respuesta")
    && chipDoc.querySelector('button[aria-label^="Modelo:"]'),
  { message: "s1 did not finish loading in chipApp" },
);
await pickModel("GPT Alternate");
await waitFor(() => sessionModelCalls.length === 1, { message: "elegir un modelo del CLI de la tarea lo guarda" });
assert.equal(sessionModelCalls[0].id, "s1");
assert.equal(sessionModelCalls[0].model, "gpt-alternate");
assert.ok("effort" in sessionModelCalls[0], "modelo y esfuerzo viajan juntos");
await waitFor(() => !chipDoc.querySelector('[role="listbox"]'), { message: "model picker did not close after pickModel" });
chipDoc.querySelector('button[aria-label^="Modelo:"]').click();
(await waitFor(
  () => chipDoc.querySelector('nav[aria-label="Proveedores de modelos"] button[aria-label="Claude Code"]'),
  { message: "Claude Code provider tab did not appear in chipApp" },
)).click();
(await waitFor(
  () => chipDoc.querySelector('[role="listbox"] [role="group"][aria-label="Claude Code"] [role="option"]'),
  { message: "Claude Code option did not appear in chipApp" },
)).click();
const confirmChip = await waitFor(
  () => [...chipDoc.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === "Cambiar"),
  { message: "la confirmación del traspaso se abre" },
);
confirmChip.click();
await waitFor(() => !chipDoc.querySelector('[role="dialog"]'), { message: "chip handover dialog did not close" });
await pickModel("GPT Alternate");
await sleep(80);
assert.equal(sessionModelCalls.length, 1, "con un traspaso confirmado, el modelo del otro CLI no se guarda en la tarea");
assert.deepEqual(chipApp.failures, []);

let activeTurns = [];
let finishPendingTurn;
let registeredTurns = [];
let hiddenTurnOutcome = null;
const realDateNowTurns = Date.now;
let virtualNowTurns = realDateNowTurns();
Date.now = () => virtualNowTurns;
const focusWithReturn = (app) => {
  virtualNowTurns += 31_000;
  app.w.dispatchEvent(new app.w.Event("focus"));
};
try {
const pendingTurnApp = await boot("listo", "reconcile-during-inflight-send", {
  ...TASK_AFTER_QUEUE,
  list_live_sessions: () => [{ ...TASK_AFTER_QUEUE.list_live_sessions[0], outcome: hiddenTurnOutcome }, { ...TASK_AFTER_QUEUE.list_live_sessions[0], id: "s2", title: "Otra tarea" }],
  load_session: ({ id }) => ({ ...TASK_AFTER_QUEUE.load_session, id }),
  list_active_turns: () => registeredTurns,
  list_live_turns: () => registeredTurns.map(session => ({ session, project: "" })),
  send_message: () => new Promise(resolve => { finishPendingTurn = resolve; }),
});
const pendingDoc = pendingTurnApp.w.document;
pendingDoc.querySelector('[data-sesion="s1"]').click();
await sleep(80);
const pendingInput = pendingDoc.querySelector("textarea");
pendingInput.value = "Trabaja un rato";
pendingInput.dispatchEvent(new pendingTurnApp.w.Event("input", { bubbles: true }));
pendingInput.closest("form").dispatchEvent(new pendingTurnApp.w.Event("submit", { bubbles: true, cancelable: true }));
await sleep(50);
assert.equal(typeof finishPendingTurn, "function");
focusWithReturn(pendingTurnApp);
await sleep(50);
assert.ok(pendingDoc.querySelector('button[aria-label="Detener turno"]'), "preparation must not look finished before registration");
registeredTurns = ["s1", "s2"];
focusWithReturn(pendingTurnApp);
await sleep(50);
pendingDoc.querySelector('[data-sesion="s2"]').click();
await sleep(80);
assert.ok(pendingDoc.querySelector('button[aria-label="Detener turno"]'), "recover another live task while send_message remains pending");
registeredTurns = ["s1"];
focusWithReturn(pendingTurnApp);
await sleep(80);
assert.equal(pendingDoc.querySelector('button[aria-label="Detener turno"]'), null, "recover a missed finish while another send remains pending");
finishPendingTurn("s1");
await sleep(80);
const hiddenRow = () => pendingDoc.querySelector('[data-sesion="s1"]');
assert.ok(hiddenRow().querySelector('[aria-label$="Está trabajando"]'));
pendingTurnApp.emit("chat", { kind: "delta", session: "s1", workspace: "w", text: "Respuesta parcial" });
focusWithReturn(pendingTurnApp);
await sleep(80);
assert.ok(hiddenRow().querySelector('[aria-label$="Está trabajando"]'), "streaming and reconciliation preserve activity in a hidden task");
hiddenTurnOutcome = "delivered";
registeredTurns = [];
focusWithReturn(pendingTurnApp);
await sleep(80);
// Entregada y vista, la tarea se queda donde estaba, entre las «Tareas».
assert.equal(pendingDoc.querySelector('[data-sidebar-section="settled"]'), null, "no hay sección «Asentadas»");
assert.equal(hiddenRow().querySelector('[aria-label$="Está trabajando"]'), null);
// En la tarjeta del riel una entregada no lleva ícono: vista se apaga, sin ver lleva el punto verde.
assert.ok(hiddenRow().dataset.apagada === "true" || hiddenRow().querySelector('[aria-label="Terminó y no la has abierto"]'), "recovering a missed done refreshes the hidden task result");
assert.deepEqual(pendingTurnApp.failures, []);
pendingTurnApp.w.close();

let finishTranscript;
let finishActiveRead;
const liveReplies = {
  ...TASK_AFTER_QUEUE,
  list_active_turns: () => activeTurns,
  list_live_turns: () => activeTurns.map(session => ({ session, project: "" })),
  stop_turn: null,
};
const liveState = await boot("listo", "authoritative-turn-state", liveReplies);
const liveDoc = liveState.w.document;
liveDoc.querySelector('[data-sesion="s1"]').click();
await sleep(80);
activeTurns = ["s1"];
liveState.emit("chat", { kind: "started", session: "s1", workspace: "w" });
await sleep(30);
assert.ok(liveDoc.querySelector('button[aria-label="Detener turno"]'));
liveState.emit("chat", { kind: "tool", session: "s1", workspace: "w", id: "sin-cierre", text: "Bash", target: "pnpm verify" });
await sleep(30);
assert.match(liveDoc.body.textContent, /Ejecutando pnpm verify/);
liveState.emit("chat", { kind: "delta", session: "s1", workspace: "w", text: "Respuesta final" });
await sleep(30);
assert.match(liveDoc.body.textContent, /Respondiendo…/);
liveReplies.load_session = () => new Promise(resolve => { finishTranscript = resolve; });
activeTurns = [];
liveState.emit("chat", { kind: "done", session: "s1", workspace: "w", ok: true });
await sleep(30);
assert.equal(liveDoc.querySelector('button[aria-label="Detener turno"]'), null, "done stops activity before transcript loads");
assert.doesNotMatch(liveDoc.body.textContent, /Ejecutando/, "a finished turn cannot keep a tool running while its transcript loads");
assert.match(liveDoc.body.textContent, /Trabajo/);
finishTranscript(TASK_AFTER_QUEUE.load_session);
await sleep(30);
liveReplies.load_session = TASK_AFTER_QUEUE.load_session;
activeTurns = ["s1"];
liveState.emit("chat", { kind: "started", session: "s1", workspace: "w" });
await sleep(30);
activeTurns = [];
focusWithReturn(liveState);
await sleep(50);
assert.equal(liveDoc.querySelector('button[aria-label="Detener turno"]'), null, "authoritative registry recovers a lost done event");
liveReplies.list_active_turns = () => new Promise(resolve => { finishActiveRead = resolve; });
liveReplies.list_live_turns = () => new Promise(resolve => { finishActiveRead = (ids) => resolve(ids.map(session => ({ session, project: "" }))); });
focusWithReturn(liveState);
await sleep(20);
activeTurns = ["s1"];
liveState.emit("chat", { kind: "started", session: "s1", workspace: "w" });
finishActiveRead([]);
await sleep(30);
assert.ok(liveDoc.querySelector('button[aria-label="Detener turno"]'), "an old snapshot cannot stop a newly started turn");
liveReplies.list_active_turns = () => [];
liveReplies.list_live_turns = () => [];
liveDoc.querySelector('button[aria-label="Detener turno"]').click();
await sleep(60);
assert.equal(liveDoc.querySelector('button[aria-label="Detener turno"]'), null);
assert.ok(!liveDoc.body.textContent.includes("No se pudo detener"));
assert.deepEqual(liveState.failures, []);

// El registro ve el cierre antes que el done: la ventana no despacha sola la cola;
// al llegar done relee load_queue (sincroniza con motores con chat_queue_dispatch_v1)
// y sin ese rasgo la persona la suelta con «Enviar».
{
  let activeIds = [];
  const sends = [];
  let savedQueue = [];
  let queueReads = 0;
  const app = await boot("listo", "late-done-releases-queue", {
    ...TASK_AFTER_QUEUE,
    list_active_turns: () => activeIds,
    list_live_turns: () => activeIds.map(session => ({ session, project: "" })),
    save_queue: ({ queued }) => { savedQueue = structuredClone(queued); return null; },
    load_queue: () => { queueReads += 1; return structuredClone(savedQueue); },
    queue_ready: false,
    send_message: (args) => { sends.push(args.prompt); return "s1"; },
  });
  const doc = app.w.document;
  doc.querySelector('[data-sesion="s1"]').click();
  await sleep(80);
  activeIds = ["s1"];
  app.emit("chat", { kind: "started", session: "s1", workspace: "w" });
  await sleep(30);
  const inputField = doc.querySelector("textarea");
  inputField.value = "Pendiente";
  inputField.dispatchEvent(new app.w.Event("input", { bubbles: true }));
  inputField.closest("form").dispatchEvent(new app.w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(50);
  activeIds = [];
  focusWithReturn(app);
  await sleep(80);
  assert.equal(sends.length, 0, "a turn closed without its outcome keeps the queue");
  const readsBeforeDone = queueReads;
  app.emit("chat", { kind: "done", session: "s1", workspace: "w", ok: true });
  await sleep(200);
  assert.ok(queueReads > readsBeforeDone, "late done re-reads load_queue to sync with the engine");
  assert.equal(sends.length, 0, "window does not auto-dispatch queue without explicit user send");
  const sendQueueButton = [...doc.querySelectorAll("button")].find((b) => b.textContent?.trim() === "mandar");
  assert.ok(sendQueueButton, "manual send button is available for held queue");
  sendQueueButton.click();
  await sleep(100);
  assert.deepEqual(sends, ["Pendiente"], "clicking mandar dispatches the queued message");
  assert.deepEqual(app.failures, []);
  app.w.close();
}
// Y si la sesión vuelve a verse viva, el done ok es de otro turno: la cola sigue retenida.
{
  let activeIds = [];
  const sends = [];
  const app = await boot("listo", "later-turn-keeps-draft", {
    ...TASK_AFTER_QUEUE,
    list_active_turns: () => activeIds,
    list_live_turns: () => activeIds.map(session => ({ session, project: "" })),
    save_queue: null,
    load_queue: [],
    queue_ready: false,
    send_message: (args) => { sends.push(args.prompt); return "s1"; },
  });
  const doc = app.w.document;
  doc.querySelector('[data-sesion="s1"]').click();
  await sleep(80);
  activeIds = ["s1"];
  app.emit("chat", { kind: "started", session: "s1", workspace: "w" });
  await sleep(30);
  const inputField = doc.querySelector("textarea");
  inputField.value = "Pendiente";
  inputField.dispatchEvent(new app.w.Event("input", { bubbles: true }));
  inputField.closest("form").dispatchEvent(new app.w.Event("submit", { bubbles: true, cancelable: true }));
  await sleep(50);
  activeIds = [];
  focusWithReturn(app);
  await sleep(80);
  activeIds = ["s1"];
  focusWithReturn(app);
  await sleep(80);
  activeIds = [];
  app.emit("chat", { kind: "done", session: "s1", workspace: "w", ok: true });
  await sleep(200);
  assert.deepEqual(sends, [], "a later turn's done does not release the draft of one that closed without outcome");
  assert.deepEqual(app.failures, []);
  app.w.close();
}
} finally {
  Date.now = realDateNowTurns;
}

{
  for (const child of [false, true]) {
    const stops = [];
    const escapeApp = await boot("listo", `escape-${child}`, {
      ...TASK_AFTER_QUEUE,
      load_session: { ...TASK_AFTER_QUEUE.load_session, subagent: child ? "native-child" : null, parent: child ? "parent" : null },
      stop_turn: (args) => { stops.push(args); },
      list_active_turns: ["s1"],
      list_live_turns: [{ session: "s1", project: "" }],
    });
    const document = escapeApp.w.document;
    document.querySelector('[data-sesion="s1"]').click();
    await sleep(80);
    escapeApp.emit("chat", { kind: "started", session: "s1", workspace: "w" });
    await sleep(30);
    const input = document.querySelector("textarea");
    input.focus();
    input.dispatchEvent(new escapeApp.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(50);
    assert.deepEqual(stops, [{ project: "", session: "s1" }], "Escape reaches the viewed task");
    assert.deepEqual(escapeApp.failures, []);
    escapeApp.w.close();
  }
}

for (const attachment of ["/tmp/Captura México.png", "/tmp/notes.pdf"]) {
  let accept;
  let reject;
  const calls = [];
  const queued = { id: "attached", text: "", provider: "codex", model: null, effort: null, attachments: [attachment] };
  const app = await boot("listo", `steer-attachment-${attachment}`, {
    ...TASK_AFTER_QUEUE, load_queue: [queued], save_queue: null, queue_ready: false,
    list_active_turns: ["s1"],
    list_live_turns: [{ session: "s1", project: "" }],
    inject_message: (args) => { calls.push(args); return new Promise((resolve, fail) => { accept = resolve; reject = fail; }); },
  });
  const doc = app.w.document;
  doc.querySelector('[data-sesion="s1"]').click();
  await sleep(100);
  app.emit("chat", { kind: "started", session: "s1", workspace: "w" });
  app.emit("chat", { kind: "tool", session: "s1", workspace: "w", id: "build", text: "Bash", target: "build" });
  await sleep(50);
  const button = () => doc.querySelector('button[title="Interrumpir y enviar"]');
  assert.ok(button(), "queued attachment exposes stop-and-send while a tool runs");
  app.emit("chat", { kind: "background", session: "s1", workspace: "w" });
  await sleep(50);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].attachments, [attachment]);
  assert.equal(calls[0].prompt, "");
  assert.equal(button().disabled, true);
  reject("chat.steer.unconfirmed");
  await sleep(50);
  assert.ok(button(), "failed delivery keeps the attachment queued for retry");
  assert.equal(button().disabled, false);
  app.emit("chat", { kind: "background", session: "s1", workspace: "w" });
  await sleep(50);
  accept(null);
  await sleep(80);
  assert.equal(button(), null, "confirmed delivery removes the attachment from the queue");
  assert.equal(calls.length, 2);
  assert.deepEqual(app.failures, []);
  app.w.close();
}

let acknowledgeSteer;
let injections = 0;
const steerReplies = { ...TASK_AFTER_QUEUE, load_queue: [], save_queue: null, queue_ready: true,
  list_live_sessions: [TASK_AFTER_QUEUE.list_live_sessions[0], { ...TASK_AFTER_QUEUE.list_live_sessions[0], id: "s2", title: "Segunda tarea" }],
  load_session: ({ id }) => ({ ...TASK_AFTER_QUEUE.load_session, id }),
  list_active_turns: ["s1"],
  list_live_turns: [{ session: "s1", project: "" }],
  inject_message: () => { injections++; return new Promise(resolve => { acknowledgeSteer = resolve; }); },
};
const steerState = await boot("listo", "pending-steer", steerReplies);
steerState.w.document.querySelector('[data-sesion="s1"]')?.click();
await sleep(150);
steerState.emit("chat", { kind: "started", session: "s1", workspace: "w" });
steerState.emit("chat", { kind: "tool", session: "s1", workspace: "w", id: "steer-command", text: "Bash", target: "sleep 30" });
await sleep(50);
const steerStatus = steerState.w.document.querySelector('[data-conversacion]');
assert.match(steerStatus?.textContent ?? "", /Ejecutando sleep 30/);
const steerInput = steerState.w.document.querySelector("textarea");
steerInput.value = "Corrige durante el turno";
steerInput.dispatchEvent(new steerState.w.Event("input", { bubbles: true }));
steerInput.closest("form").dispatchEvent(new steerState.w.Event("submit", { bubbles: true, cancelable: true }));
await sleep(100);
const sendNow = steerState.w.document.querySelector('button[title="Interrumpir y enviar"]');
assert.ok(sendNow);
assert.equal(steerInput.disabled, false, "tool execution keeps the composer editable");
assert.equal(sendNow.disabled, false, "tool execution allows stop-and-send before the command finishes");
steerState.emit("chat", { kind: "background", session: "s1", workspace: "w" });
steerState.emit("chat", { kind: "background", session: "s1", workspace: "w" });
await sleep(50);
assert.equal(injections, 1, "repeated background signals must not inject the queued message twice");
assert.equal(sendNow.disabled, true);
const pendingRow = sendNow.closest("li");
assert.ok([...pendingRow.querySelectorAll("button")].every(button => button.disabled));
steerState.w.document.querySelector('[data-sesion="s2"]').click();
await sleep(100);
steerReplies.list_active_turns = [];
steerReplies.list_live_turns = [];
steerState.emit("chat", { kind: "done", session: "s1", workspace: "w", ok: true });
await sleep(150);
assert.equal(steerState.commands.filter(command => command === "send_message").length, 0, "done before steering ACK must not dispatch the same message");
acknowledgeSteer(null);
await sleep(100);
steerState.w.document.querySelector('[data-sesion="s1"]').click();
await sleep(150);
assert.equal(steerState.w.document.querySelector('button[title="Interrumpir y enviar"]'), null);
assert.equal(steerState.commands.filter(command => command === "send_message").length, 0);
assert.deepEqual(steerState.failures, []);

// El menú del proyecto no ofrece un historial de tareas, y nadie pide las
// archivadas por proyecto.
const historyApp = await bootByFolder("listo", 6, {
  ...TASK_AFTER_QUEUE,
  list_projects: [{ id: "p1", name: "Laboratorio", node: null, sources: [], working_directory: "/lab", created_at: 1, updated_at: 1, sessions: 1, kind: "folder" }],
});
historyApp.w.document.querySelector('button[aria-label="Acciones del proyecto «Laboratorio»"]')?.click();
const actions = await waitFor(
  () => {
    const items = [...historyApp.w.document.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent?.trim());
    return items.length > 0 ? items : null;
  },
  { message: "el menú del proyecto se abre" },
);
assert.equal(actions.includes("Historial de tareas"), false, "el menú del proyecto ya no ofrece el historial");
await sleep(150);
assert.equal(historyApp.commands.includes("list_archived"), false, "la ventana no pide las archivadas por proyecto");
assert.equal(historyApp.commands.includes("list_sessions"), false, "la ventana no pide la lista completa");
assert.deepEqual(historyApp.failures, []);
let archivedOnDisk = false;
const liveQuestion = { ...TASK_AFTER_QUEUE.list_live_sessions[0], archived: false };
const archiveApp = await boot("listo", "archivar-cierra", {
  ...TASK_AFTER_QUEUE,
  list_live_sessions: ({ open }) => [
    ...(!archivedOnDisk ? [liveQuestion] : open?.includes("s1") ? [{ ...liveQuestion, archived: true }] : []),
    { ...liveQuestion, id: "s2", title: "Segunda tarea" },
  ],
});
const activeRailTask = () => archiveApp.w.document.querySelector('[data-sesion][aria-current="true"]')?.getAttribute("data-sesion") ?? null;
archiveApp.w.document.querySelector('[data-sesion="s1"]').click();
await waitFor(() => activeRailTask() === "s1", { message: "s1 did not become active in archiveApp" });
archivedOnDisk = true;
archiveApp.emit("session", { project: "", session: "s1", workspace: "w" });
await waitFor(() => activeRailTask() === null, { message: "archivar la tarea activa la deja en borrador" });
assert.ok(archiveApp.w.document.querySelector('[data-sesion="s2"]'), "la otra tarea sigue en el riel");
assert.equal(archiveApp.commands.includes("list_sessions"), false);
assert.deepEqual(archiveApp.failures, []);
const removedFromMenu = new Set();
const menuActions = [];
const fromAnotherTask = await boot("listo", "actions-from-another-task", {
  ...TASK_AFTER_QUEUE,
  list_live_sessions: () => ["s1", "s2", "s3"]
    .filter(id => !removedFromMenu.has(id))
    .map(id => ({ ...liveQuestion, id, title: `Tarea ${id}` })),
  task_blockers: () => ({ unsaved: [], not_finished: false }),
  set_task_archived: args => { menuActions.push(["archive", args]); removedFromMenu.add(args.id); },
  machine_list: [{ id: "local", local: true, active: true, on: true, hosts: true, features: ["task_lifecycle_v1"] }],
  task_lifecycle_preview: args => ({ members: [{ project: args.project, id: args.id, title: `Tarea ${args.id}`, working: false, files: [], inspection: { status: "complete" } }], consent: "reviewed-menu-family" }),
  task_lifecycle_apply: args => {
    menuActions.push(["delete", args]);
    removedFromMenu.add(args.id);
    return { status: "complete", applied: [{ project: args.project, id: args.id }], failures: [] };
  },
});
const menuDoc = fromAnotherTask.w.document;
const selectedTask = () => menuDoc.querySelector('[data-sesion][aria-current="true"]')?.getAttribute("data-sesion");
const menuItem = label => [...menuDoc.querySelectorAll('[role="menuitem"]')].find(el => el.textContent.trim() === label);
const openTaskMenu = id => menuDoc.querySelector(`[data-sesion="${id}"] [aria-haspopup="menu"]`).click();
menuDoc.querySelector('[data-sesion="s1"]').click();
await waitFor(() => selectedTask() === "s1", { message: "s1 did not become selected" });
openTaskMenu("s2");
(await waitFor(() => menuItem("Archivar tarea"), { message: "Archivar tarea menu item did not open" })).click();
await waitFor(() => menuActions.length >= 1, { message: "archive action did not fire" });
assert.equal(selectedTask(), "s1", "archivar desde el menú no abre la tarea archivada");
assert.deepEqual(menuActions[0], ["archive", { project: "", id: "s2", archived: true }]);
openTaskMenu("s3");
(await waitFor(() => menuItem("Borrar la tarea"), { message: "Borrar la tarea menu item did not open" })).click();
const confirmDeleteBtn = await waitFor(
  () => menuDoc.querySelector('[role="alertdialog"] button'),
  { message: "delete confirmation alertdialog did not open" },
);
assert.equal(selectedTask(), "s1", "pedir el borrado no abre la tarea elegida");
confirmDeleteBtn.click();
await waitFor(() => menuActions.length >= 2 && !menuDoc.querySelector('[role="alertdialog"]'), { message: "delete action did not complete" });
assert.equal(selectedTask(), "s1", "confirmar el borrado conserva la tarea abierta");
assert.equal(menuDoc.querySelector('[role="dialog"]'), null, "a task without losses opens no second window");
assert.equal(selectedTask(), "s1", "the direct deletion preserves the open task");
assert.deepEqual(menuActions[1], ["delete", { project: "", id: "s3", action: "delete", consent: "reviewed-menu-family", discard: false }]);
assert.deepEqual(fromAnotherTask.failures, []);
let recreated = false;
let rejectRecreation = true;
const resumeCalls = [];
const retired = await boot("listo", "retired-worktree", {
  ...TASK_AFTER_QUEUE,
  task_history: () => ({ ...TASK_AFTER_QUEUE.task_history, available: recreated, recreatable: !recreated }),
  recreate_task_work: (args) => {
    resumeCalls.push(args);
    if (rejectRecreation) return Promise.reject(new Error("repository unavailable"));
    recreated = true;
  },
});
retired.w.document.querySelector('[data-sesion="s1"]').click();
const resumeButton = () => [...retired.w.document.querySelectorAll("button")].find(b => b.textContent === "Volver a escribir");
await waitFor(() => resumeButton(), { message: "Volver a escribir button did not render" });
assert.equal(retired.w.document.querySelector("textarea"), null);
assert.equal(resumeCalls.length, 0);
resumeButton().click();
await waitFor(() => resumeCalls.length === 1, { message: "first recreate_task_work did not run" });
await sleep(50);
assert.equal(retired.w.document.querySelector("textarea"), null);
assert.ok(resumeButton());
rejectRecreation = false;
resumeButton().click();
await waitFor(() => retired.w.document.querySelector("textarea"), { message: "textarea did not return after worktree recreation" });
assert.deepEqual(resumeCalls, [{ project: "", id: "s1" }, { project: "", id: "s1" }]);
assert.equal(retired.commands.includes("send_message"), false);
assert.deepEqual(retired.failures, []);

// Los árboles montados conservan sus relojes: el proceso no termina solo.
process.exit(0);
