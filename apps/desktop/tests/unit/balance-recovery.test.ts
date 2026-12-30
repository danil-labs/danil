import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRoot, createSignal } from "solid-js";

import {
  balanceFailureToRestore,
  createBalanceDraftRecovery,
  createSwitchModelAndRetry,
} from "../../../../packages/features/chat/src/model/balance-recovery.ts";
import { resolveModelSelection } from "../../../../packages/features/chat/src/model/handover.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/queries/store.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import type { Turn } from "../../../../packages/features/chat/src/model/transcript.ts";
import type { OpcionDeModelo } from "../../../../packages/ui/src/lib/models.ts";
import { DANIL_CREDITS_CLAUDE_SURFACE } from "../../../../packages/ui/src/lib/tasks/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const mkOpt = (id: string, label: string, agent = "claude", usable = true): OpcionDeModelo => ({
  agent,
  agentLabel: agent === "claude" ? "Claude Code" : "Codex",
  superficie: agent === "claude" ? DANIL_CREDITS_CLAUDE_SURFACE : "codex",
  superficieLabel: "Danil Credits",
  model: { id, label, razonamiento: [], defectivo: null },
  usable,
});

const OPT_AVANZADO = mkOpt("danil-credits/danil/avanzado", "Avanzado");
const OPT_EQUILIBRADO = mkOpt("danil-credits/danil/equilibrado", "Equilibrado");
const OPT_LIGERO = mkOpt("danil-credits/danil/ligero", "Ligero");
const OPT_CODEX = mkOpt("danil-credits/danil/equilibrado", "Equilibrado", "codex");
const CATALOG = [OPT_AVANZADO, OPT_EQUILIBRADO, OPT_LIGERO];

function draftFixture(session = "s1") {
  let dispose!: () => void;
  const store = createRoot((d) => {
    dispose = d;
    return createDraftsStore({
      key: () => session,
      workspace: () => "ws1",
      generation: () => 1,
      project: () => "p1",
      projects: () => [],
      sources: () => [],
      prepareAttachments: async (paths) => paths,
      keep: null,
    });
  });
  return { store, dispose: () => { store.dispose(); dispose(); } };
}

function handoverFixture(opts: {
  session?: string | null;
  initialAgent?: string;
  initialModel?: string;
  canHandover?: boolean;
}) {
  const [agent, setAgent] = createSignal(opts.initialAgent ?? "claude");
  const [model, setModel] = createSignal(opts.initialModel ?? "danil-credits/danil/avanzado");
  const [traspasoPendiente, setTraspasoPendiente] = createSignal<{ opcion: OpcionDeModelo } | null>(null);
  const session = opts.session === undefined ? "s1" : opts.session;
  const sessionProvider = opts.initialAgent ?? "claude";
  const drafts = draftFixture(session ?? "borrador:p1");

  const elegirModelo = (opcion: OpcionDeModelo): boolean => {
    const outcome = resolveModelSelection({
      session,
      agentChat: false,
      chosenAgent: opcion.agent,
      currentDraftAgent: agent(),
      sessionProvider,
      canHandOver: Boolean(session && (opts.canHandover ?? true)),
    });
    if (outcome === "blocked") return false;
    if (outcome === "confirm_handover") {
      setTraspasoPendiente({ opcion });
      return false;
    }
    setAgent(opcion.agent);
    setModel(opcion.model.id);
    return true;
  };

  return {
    elegirModelo,
    agent,
    model,
    traspasoPendiente,
    drafts: drafts.store,
    dispose: () => drafts.dispose(),
  };
}

// --- Requirement 1: «Cambiar a <nivel>» switches model AND resends last user message ---

test("Req 1a: cambiar a nivel más ligero aplica el modelo y reenvía el último mensaje del usuario con el modelo nuevo", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  const sent: Array<{ text: string; provider: string; model: string | null; task_mentions?: unknown; recipients?: unknown }> = [];
  const msgs: Msg[] = [
    {
      role: "user",
      text: "Resume el contrato @tarea",
      task_mentions: [{ task_id: "t9", project_id: "p1", start: 19, end: 25, text: "@tarea" }],
      recipients: [{ kind: "agent", name: "finanzas", start: 0, end: 0, text: "" }],
    },
    {
      role: "system",
      meta: "fallo",
      text: "",
      clave: "t2:0",
      fallo: {
        clase: "sin_saldo",
        motivo: "insufficient_funds_for_request",
        affordable_model: "danil/equilibrado",
        detail: "402",
      },
    },
  ];

  const switchAndRetry = createSwitchModelAndRetry({
    applyModel: h.elegirModelo,
    msgs: () => msgs,
    sessionKey: () => "s1",
    isBusy: () => false,
    currentSendConfig: () => ({
      provider: h.agent(),
      model: h.model() || null,
      effort: null,
      permission_mode: "default",
    }),
    sendDirect: async (m) => {
      sent.push({
        text: m.text,
        provider: m.provider,
        model: m.model,
        task_mentions: m.task_mentions,
        recipients: m.recipients,
      });
      return true;
    },
  });

  const ok = await switchAndRetry(OPT_EQUILIBRADO, msgs[1]);
  assert.equal(ok, true);
  assert.equal(h.model(), "danil-credits/danil/equilibrado");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Resume el contrato @tarea");
  assert.equal(sent[0].model, "danil-credits/danil/equilibrado");
  assert.equal(sent[0].provider, "claude");
  assert.deepEqual(sent[0].task_mentions, msgs[0].task_mentions);
  assert.deepEqual(sent[0].recipients, msgs[0].recipients);
  h.dispose();
});

test("Req 1b: si elegirModelo abre confirmación de traspaso, NO reenvía el mensaje", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado", canHandover: true });
  let sendCalls = 0;
  const msgs: Msg[] = [
    { role: "user", text: "Analiza la factura" },
    {
      role: "system",
      meta: "fallo",
      text: "",
      clave: "t2:0",
      fallo: {
        clase: "sin_saldo",
        motivo: "insufficient_funds_for_request",
        affordable_model: "danil/equilibrado",
        detail: "402",
      },
    },
  ];

  const switchAndRetry = createSwitchModelAndRetry({
    applyModel: h.elegirModelo,
    msgs: () => msgs,
    sessionKey: () => "s1",
    isBusy: () => false,
    currentSendConfig: () => ({
      provider: h.agent(),
      model: h.model() || null,
      effort: null,
      permission_mode: "default",
    }),
    sendDirect: async () => {
      sendCalls++;
      return true;
    },
  });

  const ok = await switchAndRetry(OPT_CODEX, msgs[1]);
  assert.equal(ok, false);
  assert.ok(h.traspasoPendiente(), "debe abrir la confirmación de traspaso");
  assert.equal(h.agent(), "claude", "no debe haber aplicado el agente todavía");
  assert.equal(sendCalls, 0, "no debe reenviar cuando el cambio no quedó aplicado");
  h.dispose();
});

test("Req 1c: cambiar modelo y reenviar NO pisa el texto ni adjuntos escritos en la caja", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  h.drafts.changeText("Borrador nuevo que no debe perderse");
  h.drafts.replaceFiles(["/staged/borrador.png"]);
  const sentTexts: string[] = [];
  const msgs: Msg[] = [
    { role: "user", text: "Mensaje anterior rechazado" },
    {
      role: "system",
      meta: "fallo",
      text: "",
      clave: "t2:0",
      fallo: {
        clase: "sin_saldo",
        motivo: "insufficient_funds_for_request",
        affordable_model: "danil/equilibrado",
        detail: "402",
      },
    },
  ];

  const switchAndRetry = createSwitchModelAndRetry({
    applyModel: h.elegirModelo,
    msgs: () => msgs,
    sessionKey: () => "s1",
    isBusy: () => false,
    currentSendConfig: () => ({
      provider: h.agent(),
      model: h.model() || null,
      effort: null,
      permission_mode: "default",
    }),
    sendDirect: async (m) => {
      sentTexts.push(m.text);
      return true;
    },
  });

  const ok = await switchAndRetry(OPT_EQUILIBRADO, msgs[1]);
  assert.equal(ok, true);
  assert.deepEqual(sentTexts, ["Mensaje anterior rechazado"]);
  assert.equal(h.drafts.input(), "Borrador nuevo que no debe perderse");
  assert.deepEqual(h.drafts.files(), ["/staged/borrador.png"]);
  h.dispose();
});

test("Req 1d: pulsar dos veces no provoca doble envío (en vuelo ni consecutivo sobre la misma fila)", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  let releaseSend!: (ok: boolean) => void;
  let sendCalls = 0;
  const msgs: Msg[] = [
    { role: "user", text: "Calcula el cierre mensual" },
    {
      role: "system",
      meta: "fallo",
      text: "",
      clave: "t2:0",
      fallo: {
        clase: "sin_saldo",
        motivo: "insufficient_funds_for_request",
        affordable_model: "danil/equilibrado",
        detail: "402",
      },
    },
  ];

  const switchAndRetry = createSwitchModelAndRetry({
    applyModel: h.elegirModelo,
    msgs: () => msgs,
    sessionKey: () => "s1",
    isBusy: () => false,
    currentSendConfig: () => ({
      provider: h.agent(),
      model: h.model() || null,
      effort: null,
      permission_mode: "default",
    }),
    sendDirect: () => {
      sendCalls++;
      return new Promise<boolean>((resolve) => {
        releaseSend = resolve;
      });
    },
  });

  // Doble clic simultáneo mientras el primer envío está en vuelo.
  const first = switchAndRetry(OPT_EQUILIBRADO, msgs[1]);
  const second = switchAndRetry(OPT_EQUILIBRADO, msgs[1]);
  assert.equal(await second, false);
  releaseSend(true);
  assert.equal(await first, true);
  assert.equal(sendCalls, 1);

  // Segundo clic posterior sobre la misma fila ya reenviada.
  assert.equal(await switchAndRetry(OPT_EQUILIBRADO, msgs[1]), false);
  assert.equal(sendCalls, 1);
  h.dispose();
});

test("Req 1e: HitoDelHilo conecta «Cambiar a <nivel>» a onCambiarModeloYReintentar solo cuando la fila es vigente", () => {
  const markers = readFileSync(
    join(root, "..", "..", "packages/features/chat/src/screens/chat-thread-markers.tsx"),
    "utf8",
  );
  assert.match(markers, /props\.vigente\s*&&\s*status\(\)\.code === "insufficient_funds_for_request"/);
  assert.match(markers, /props\.onCambiarModeloYReintentar/);
});

// --- Requirement 2: Sin botón de modelo ligero, texto rechazado por saldo vuelve a la caja ---

function recoveryFixture(opts: {
  session?: string;
  currentModel?: string | null;
  options?: readonly OpcionDeModelo[];
  modelLocked?: boolean;
}) {
  const session = opts.session ?? "s1";
  const d = draftFixture(session);
  const recovery = createBalanceDraftRecovery({
    peekDraft: (key) => d.store.peek(key),
    restoreFailed: (key, entry, files) => d.store.restoreFailed(key, entry, files),
    currentModel: () => (opts.currentModel === undefined ? "danil-credits/danil/avanzado" : opts.currentModel),
    currentSurface: () => DANIL_CREDITS_CLAUDE_SURFACE,
    options: () => opts.options ?? CATALOG,
    modelLocked: () => opts.modelLocked ?? false,
    lockedAgent: () => undefined,
  });
  return { recovery, drafts: d.store, dispose: d.dispose };
}

test("Req 2a: sin botón de modelo ligero, un fallo de saldo en vivo devuelve el texto (y menciones/destinatarios) a la caja vacía", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  const mentions = [{ task_id: "t4", project_id: "p1", start: 7, end: 13, text: "@notas" }];
  const recipients = [{ kind: "agent" as const, name: "ventas", start: 0, end: 6, text: "@ventas" }];
  const turns: Turn[] = [
    { id: "u1", role: "user", text: "@ventas @notas prepara el resumen", task_mentions: mentions, recipients },
    {
      id: "f1",
      role: "system",
      meta: "fallo",
      status_class: "action_required",
      text: "",
      fallo: { clase: "sin_saldo", detail: "402 insufficient_credits" },
    },
  ];

  const restored = f.recovery.onLiveTurnSettled("s1", turns);
  assert.equal(restored, true);
  assert.equal(f.drafts.input(), "@ventas @notas prepara el resumen");
  assert.deepEqual(f.drafts.current().task_mentions, mentions);
  assert.deepEqual(f.drafts.current().recipients, recipients);
  f.dispose();
});

test("Req 2b: si la fila SÍ ofrece el botón «Cambiar a <nivel>», NO devuelve el texto a la caja", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/avanzado", options: CATALOG });
  const turns: Turn[] = [
    { id: "u1", role: "user", text: "Genera la propuesta comercial" },
    {
      id: "f1",
      role: "system",
      meta: "fallo",
      status_class: "action_required",
      text: "",
      fallo: {
        clase: "sin_saldo",
        motivo: "insufficient_funds_for_request",
        affordable_model: "danil/equilibrado",
        available_mxn_micro: "250000",
        detail: "402",
      },
    },
  ];

  const restored = f.recovery.onLiveTurnSettled("s1", turns);
  assert.equal(restored, false);
  assert.equal(f.drafts.input(), "");
  f.dispose();
});

test("Req 2c: solo devuelve el texto si la caja está vacía (nunca pisa un borrador escrito; espacios vacíos sí restauran)", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  f.drafts.changeText("Texto nuevo que la persona ya escribió");
  const turns1: Turn[] = [
    { id: "u1", role: "user", text: "Pregunta rechazada 1" },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];

  assert.equal(f.recovery.onLiveTurnSettled("s1", turns1), false);
  assert.equal(f.drafts.input(), "Texto nuevo que la persona ya escribió");

  // Con caja solo de espacios en un nuevo turno fallido, se considera vacía y sí restaura.
  f.drafts.changeText("   ");
  const turns2: Turn[] = [
    ...turns1,
    { id: "u2", role: "user", text: "Pregunta rechazada 2" },
    { id: "f2", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns2), true);
  assert.equal(f.drafts.input(), "Pregunta rechazada 2");
  f.dispose();
});

test("Req 2d: NO devuelve el texto si el turno ya produjo respuesta (texto, herramientas o saldo_incompleto)", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });

  // Con texto del agente antes del fallo
  const withAnswer: Turn[] = [
    { id: "u1", role: "user", text: "Haz el análisis" },
    { id: "a1", role: "agent", text: "Avance parcial de la respuesta." },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", withAnswer), false);
  assert.equal(f.drafts.input(), "");

  // Con uso de herramienta antes del fallo (sin texto final)
  const withTool: Turn[] = [
    { id: "u2", role: "user", text: "Revisa los logs" },
    { id: "a2", role: "agent", text: "", tools: [{ name: "read_file", target: "app.log" }] },
    { id: "f2", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", withTool), false);
  assert.equal(f.drafts.input(), "");

  // Con saldo_incompleto (respuesta acortada)
  const withTrimmed: Turn[] = [
    { id: "u3", role: "user", text: "Escribe el ensayo" },
    { id: "a3", role: "agent", text: "Introducción..." },
    { id: "f3", role: "system", meta: "fallo", text: "", fallo: { clase: "saldo_incompleto", detail: "trimmed" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", withTrimmed), false);
  assert.equal(f.drafts.input(), "");
  f.dispose();
});

test("Req 2e: solo restaura una vez al fallar en vivo (repetir cierre o reabrir la tarea no lo vuelve a meter)", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  const turns: Turn[] = [
    { id: "u1", role: "user", text: "Mensaje rechazado una vez" },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];

  // Primer cierre en vivo -> restaura
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns), true);
  assert.equal(f.drafts.input(), "Mensaje rechazado una vez");

  // La persona borra la caja; un segundo cierre sobre el mismo fallo NO lo vuelve a meter.
  f.drafts.changeText("");
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns), false);
  assert.equal(f.drafts.input(), "");

  // Reabrir la tarea solo pasa por `loadResult` (no por `settleTurn`), así que tampoco lo vuelve a meter.
  const threadsStoreSrc = readFileSync(
    join(root, "..", "..", "packages/features/chat/src/queries/threads-store-core.ts"),
    "utf8",
  );
  assert.doesNotMatch(threadsStoreSrc, /onLiveTurnSettled|balanceFailureToRestore/);
  f.dispose();
});

test("Req 2f: los adjuntos no se pierden ni se duplican al devolver el mensaje rechazado", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  // La persona adjuntó dos archivos y envió (`takeFiles` los sacó de la caja).
  f.drafts.replaceFiles(["/staged/a.png", "/staged/b.pdf"]);
  f.drafts.takeFiles("s1", ["/staged/a.png", "/staged/b.pdf"]);
  assert.deepEqual(f.drafts.files(), []);
  f.recovery.recordSentAttachments("s1", ["/staged/a.png", "/staged/b.pdf"]);

  // Mientras esperaba, volvió a adjuntar b.pdf y agregó c.txt (sin escribir texto).
  f.drafts.replaceFiles(["/staged/b.pdf", "/staged/c.txt"]);

  const turns: Turn[] = [
    { id: "u1", role: "user", text: "Revisa estos archivos", attachments: ["attachments/a.png", "attachments/b.pdf"] },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];

  assert.equal(f.recovery.onLiveTurnSettled("s1", turns), true);
  assert.equal(f.drafts.input(), "Revisa estos archivos");
  // Ni a.png ni c.txt se pierden, y b.pdf no se duplica.
  assert.deepEqual(f.drafts.files(), ["/staged/a.png", "/staged/b.pdf", "/staged/c.txt"]);

  // También funciona si el turno rechazado llevaba solo adjuntos (sin texto).
  f.drafts.changeText("");
  f.drafts.replaceFiles([]);
  f.recovery.recordSentAttachments("s1", ["/staged/captura.png"]);
  const turnsOnlyFile: Turn[] = [
    ...turns,
    { id: "u2", role: "user", text: "", attachments: ["attachments/captura.png"] },
    { id: "f2", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", turnsOnlyFile), true);
  assert.deepEqual(f.drafts.files(), ["/staged/captura.png"]);
  f.dispose();
});

test("balanceFailureToRestore devuelve null para fallos que no son de saldo", () => {
  const turns: Turn[] = [
    { id: "u1", role: "user", text: "Hola" },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "proveedor_caido", detail: "503" } },
  ];
  assert.equal(balanceFailureToRestore({ session: "s1", turns, options: CATALOG }), null);
});
