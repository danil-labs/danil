import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createRoot, createSignal } from "solid-js";

import {
  balanceFailureToRestore,
  createBalanceDraftRecovery,
  createTurnRetry,
  isDraftEmpty,
  lastUserPrompt,
} from "../../../../packages/features/chat/src/model/balance-recovery.ts";
import { resolveModelSelection } from "../../../../packages/features/chat/src/model/handover.ts";
import type { Msg } from "../../../../packages/features/chat/src/model/messageTypes.ts";
import type { Turn } from "../../../../packages/features/chat/src/model/transcript.ts";
import { createDraftsStore } from "../../../../packages/features/drafts/src/queries/store.ts";
import { createInlineComposer } from "../../../../packages/shell/src/app/inline-composer.ts";
import type { OpcionDeModelo } from "../../../../packages/ui/src/lib/models.ts";
import { DANIL_CREDITS_CLAUDE_SURFACE } from "../../../../packages/ui/src/lib/tasks/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const mkOpt = (id: string, label: string, agent = "claude", usable = true): OpcionDeModelo => ({
  key: `${agent}:${id}`,
  agent,
  superficie: agent === "claude" ? DANIL_CREDITS_CLAUDE_SURFACE : "codex",
  proveedor: { id: agent, label: agent === "claude" ? "Claude Code" : "Codex", logo: agent },
  model: { id, label, note: null, efforts: [], default_effort: null, gratis: false },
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

const FAILURE_ROW: Msg = {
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
};

// --- Camino único de reintento (`createTurnRetry`): «Reintentar» y «Cambiar a <nivel>» ---

test("Req 1a: mensaje con imagen — cambiar modelo y reintentar conserva texto, menciones, destinatarios e imagen", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  const sent: Array<{
    text: string;
    provider: string;
    model: string | null;
    attachments: string[];
    task_mentions?: unknown;
    recipients?: unknown;
  }> = [];
  const msgs: Msg[] = [
    {
      role: "user",
      text: "Revisa esta captura @tarea",
      attachments: ["/ws/sessions/s1/attachments/captura.png"],
      task_mentions: [{ target: { kind: "task", projectId: "p1", sessionId: "t9" }, start: 20, end: 26, text: "@tarea" }],
      recipients: [{ name: "finanzas", start: 0, end: 0, text: "" }],
    },
    { ...FAILURE_ROW },
  ];

  const turnRetry = createTurnRetry({
    msgs: () => msgs,
    sessionKey: () => "s1",
    peekDraft: () => h.drafts.peek("s1"),
    isBusy: () => false,
    hasQueued: () => false,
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
        attachments: m.attachments,
        task_mentions: m.task_mentions,
        recipients: m.recipients,
      });
      return true;
    },
  });

  const ok = await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]);
  assert.equal(ok, true);
  assert.equal(h.model(), "danil-credits/danil/equilibrado");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "Revisa esta captura @tarea");
  assert.deepEqual(sent[0].attachments, ["/ws/sessions/s1/attachments/captura.png"]);
  assert.equal(sent[0].model, "danil-credits/danil/equilibrado");
  assert.equal(sent[0].provider, "claude");
  assert.deepEqual(sent[0].task_mentions, msgs[0].task_mentions);
  assert.deepEqual(sent[0].recipients, msgs[0].recipients);
  h.dispose();
});

test("Req 1b: mensaje de solo archivo — ni Reintentar ni Cambiar a <nivel> lo saltan ni reenvían un mensaje anterior", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  const sent: Array<{ text: string; attachments: string[]; model: string | null }> = [];
  const msgs: Msg[] = [
    { role: "user", text: "Mensaje viejo de texto" },
    { role: "agent", text: "Listo" },
    { role: "user", text: "", attachments: ["/ws/sessions/s1/attachments/factura.pdf"] },
    { ...FAILURE_ROW, clave: "t4:0" },
  ];

  assert.equal(lastUserPrompt(msgs)?.text, "");
  assert.deepEqual(lastUserPrompt(msgs)?.attachments, ["/ws/sessions/s1/attachments/factura.pdf"]);

  const turnRetry = createTurnRetry({
    msgs: () => msgs,
    sessionKey: () => "s1",
    peekDraft: () => h.drafts.peek("s1"),
    isBusy: () => false,
    hasQueued: () => false,
    currentSendConfig: () => ({
      provider: h.agent(),
      model: h.model() || null,
      effort: null,
      permission_mode: "default",
    }),
    sendDirect: async (m) => {
      sent.push({ text: m.text, attachments: m.attachments, model: m.model });
      return true;
    },
  });

  // «Reintentar» normal reenvía el mensaje de solo archivo (no el texto viejo).
  assert.equal(await turnRetry.retry(), true);
  assert.deepEqual(sent[0], {
    text: "",
    attachments: ["/ws/sessions/s1/attachments/factura.pdf"],
    model: "danil-credits/danil/avanzado",
  });

  // «Cambiar a <nivel>» usa el mismo camino y reenvía ese mismo archivo con el modelo nuevo.
  assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_LIGERO, msgs[3]), true);
  assert.deepEqual(sent[1], {
    text: "",
    attachments: ["/ws/sessions/s1/attachments/factura.pdf"],
    model: "danil-credits/danil/ligero",
  });
  h.dispose();
});

test("Req 1c: si elegirModelo abre confirmación de traspaso, NO aplica ni reenvía", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado", canHandover: true });
  let sendCalls = 0;
  const msgs: Msg[] = [
    { role: "user", text: "Analiza la factura" },
    { ...FAILURE_ROW },
  ];

  const turnRetry = createTurnRetry({
    msgs: () => msgs,
    sessionKey: () => "s1",
    peekDraft: () => h.drafts.peek("s1"),
    isBusy: () => false,
    hasQueued: () => false,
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

  const ok = await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_CODEX, msgs[1]);
  assert.equal(ok, false);
  assert.ok(h.traspasoPendiente(), "debe abrir la confirmación de traspaso");
  assert.equal(h.agent(), "claude", "no debe haber aplicado el agente todavía");
  assert.equal(sendCalls, 0, "no debe reenviar cuando el cambio no quedó aplicado");
  h.dispose();
});

test("Req 1d: cola pendiente, tarea ocupada, caja con texto o caja con archivo nuevo — cambia el modelo, no toca la caja y no envía", async () => {
  const msgs: Msg[] = [
    { role: "user", text: "Mensaje rechazado", attachments: ["/ws/foto.png"] },
    { ...FAILURE_ROW },
  ];

  // 1) Cola pendiente
  {
    const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
    let sendCalls = 0;
    const turnRetry = createTurnRetry({
      msgs: () => msgs,
      sessionKey: () => "s1",
      peekDraft: () => h.drafts.peek("s1"),
      isBusy: () => false,
      hasQueued: () => true,
      currentSendConfig: () => ({ provider: h.agent(), model: h.model() || null, effort: null, permission_mode: null }),
      sendDirect: async () => { sendCalls++; return true; },
    });
    assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]), false);
    assert.equal(h.model(), "danil-credits/danil/equilibrado", "el modelo sí debe cambiar");
    assert.equal(sendCalls, 0, "con cola pendiente no debe enviar");
    h.dispose();
  }

  // 2) Tarea ocupada
  {
    const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
    let sendCalls = 0;
    const turnRetry = createTurnRetry({
      msgs: () => msgs,
      sessionKey: () => "s1",
      peekDraft: () => h.drafts.peek("s1"),
      isBusy: () => true,
      hasQueued: () => false,
      currentSendConfig: () => ({ provider: h.agent(), model: h.model() || null, effort: null, permission_mode: null }),
      sendDirect: async () => { sendCalls++; return true; },
    });
    assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]), false);
    assert.equal(h.model(), "danil-credits/danil/equilibrado", "el modelo sí debe cambiar");
    assert.equal(sendCalls, 0, "con tarea ocupada no debe enviar");
    h.dispose();
  }

  // 3) Caja con texto escrito
  {
    const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
    h.drafts.changeText("Borrador nuevo que no debe perderse");
    let sendCalls = 0;
    const turnRetry = createTurnRetry({
      msgs: () => msgs,
      sessionKey: () => "s1",
      peekDraft: () => h.drafts.peek("s1"),
      isBusy: () => false,
      hasQueued: () => false,
      currentSendConfig: () => ({ provider: h.agent(), model: h.model() || null, effort: null, permission_mode: null }),
      sendDirect: async () => { sendCalls++; return true; },
    });
    assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]), false);
    assert.equal(h.model(), "danil-credits/danil/equilibrado");
    assert.equal(h.drafts.input(), "Borrador nuevo que no debe perderse");
    assert.equal(sendCalls, 0, "con texto en la caja no debe enviar");
    h.dispose();
  }

  // 4) Caja con archivo nuevo (sin texto)
  {
    const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
    h.drafts.replaceFiles(["/staged/archivo-nuevo.pdf"]);
    let sendCalls = 0;
    const turnRetry = createTurnRetry({
      msgs: () => msgs,
      sessionKey: () => "s1",
      peekDraft: () => h.drafts.peek("s1"),
      isBusy: () => false,
      hasQueued: () => false,
      currentSendConfig: () => ({ provider: h.agent(), model: h.model() || null, effort: null, permission_mode: null }),
      sendDirect: async () => { sendCalls++; return true; },
    });
    assert.equal(isDraftEmpty(h.drafts.peek("s1")), false);
    assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]), false);
    assert.equal(h.model(), "danil-credits/danil/equilibrado");
    assert.deepEqual(h.drafts.files(), ["/staged/archivo-nuevo.pdf"]);
    assert.equal(sendCalls, 0, "con archivo nuevo en la caja no debe enviar");
    h.dispose();
  }
});

test("Req 1e: pulsar dos veces no provoca doble envío (en vuelo ni consecutivo sobre la misma fila)", async () => {
  const h = handoverFixture({ initialAgent: "claude", initialModel: "danil-credits/danil/avanzado" });
  let releaseSend!: (ok: boolean) => void;
  let sendCalls = 0;
  const msgs: Msg[] = [
    { role: "user", text: "Calcula el cierre mensual" },
    { ...FAILURE_ROW },
  ];

  const turnRetry = createTurnRetry({
    msgs: () => msgs,
    sessionKey: () => "s1",
    peekDraft: () => h.drafts.peek("s1"),
    isBusy: () => false,
    hasQueued: () => false,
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

  const first = turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]);
  const second = turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]);
  assert.equal(await second, false);
  releaseSend(true);
  assert.equal(await first, true);
  assert.equal(sendCalls, 1);

  assert.equal(await turnRetry.switchModelAndRetry(h.elegirModelo, OPT_EQUILIBRADO, msgs[1]), false);
  assert.equal(sendCalls, 1);
  h.dispose();
});

test("Req 1f: compositor inline valida cola, asentamiento, traspaso/handoff y caja con archivo nuevo, y preserva adjuntos", async () => {
  let dispose!: () => void;
  await new Promise<void>((resolve, reject) => {
    createRoot((d) => {
      dispose = d;
      void (async () => {
        try {
          const [settling, setSettling] = createSignal<string[]>([]);
          const [vivas, setVivas] = createSignal<string[]>([]);
          const [injecting, setInjecting] = createSignal<Array<{ session: string; id: string }>>([]);
          let handoffBlocked = false;
          let queuedOwner: string | null = null;
          let queuedItems: Array<{ id: string }> = [];
          let savedItems: Array<{ id: string }> = [];
          let draftState = { input: "", archivos: [] as string[], task_mentions: [], recipients: [] };
          const sentPayloads: Array<{ text: string; attachments: string[]; model: string | null }> = [];
          const msgs: Msg[] = [
            { role: "user", text: "", attachments: ["/ws/sub1/captura.png"] },
            { ...FAILURE_ROW, clave: "sub:1" },
          ];

          const inline = createInlineComposer(
            {
              agent: () => "claude",
              configDeLaSesion: () => ({ provider: "claude", model: "danil-credits/danil/avanzado", effort: null, permissionMode: null }),
              conversationScope: (id, projectId) => ({ workspace: "ws1", generation: 1, project: projectId ?? "p1", session: id }),
              createTurnRetry,
              drafts: {
                peek: () => draftState,
                draftFor: () => draftState,
                changeTextAt: () => {},
                takeFiles: () => {},
                restoreFailed: () => {},
                replaceFilesAt: () => {},
                addFilesAt: async () => {},
                historyAt: () => false,
                recipientAt: () => {},
                referenceAt: () => {},
              } as never,
              effort: () => "",
              enviar: (async (payload: { text: string; attachments: string[]; model: string | null }) => {
                sentPayloads.push({
                  text: payload.text,
                  attachments: payload.attachments,
                  model: payload.model,
                });
                return true;
              }) as never,
              filaDe: () => ({ id: "sub1", provider: "claude", model: "danil-credits/danil/avanzado" }) as never,
              handoff: {
                blocked: () => handoffBlocked,
                view: () => ({ stopping: false, pending: false }),
                requestStop: async () => {},
              } as never,
              hilos: () => ({ sub1: [] }) as never,
              injecting,
              loadThread: async () => {},
              marcarQuieta: () => {},
              model: () => "danil-credits/danil/avanzado",
              reponerGates: async () => {},
              settlingTurns: settling,
              taskQueues: {
                owner: () => queuedOwner,
                items: () => queuedItems as never,
                saved: (id: string) => (id === "sub1" && savedItems.length ? { project: "p1", items: savedItems as never } : undefined),
              },
              threads: { outboxRepeat: () => false, outboxHas: () => false },
              vivas,
              workspaceContext: { generation: () => 1 },
            },
            { session: () => "sub1", project: () => "p1", msgs: () => msgs },
          );

          // 1) Cambio de CLI sin traspaso en subtarea abierta: no aplica ni envía.
          assert.equal(await inline.cambiarModeloYReenviar(OPT_CODEX, msgs[1]), false);
          assert.equal(inline.agent(), "claude");
          assert.equal(sentPayloads.length, 0);

          // 2) Cola pendiente (guardada para sub1): cambia modelo pero NO envía.
          savedItems = [{ id: "q1" }];
          assert.equal(await inline.cambiarModeloYReenviar(OPT_EQUILIBRADO, msgs[1]), false);
          assert.equal(inline.model(), "danil-credits/danil/equilibrado");
          assert.equal(sentPayloads.length, 0);
          savedItems = [];

          // 3) Cola en mano (owner === sub1): tampoco envía.
          queuedOwner = "sub1";
          queuedItems = [{ id: "q2" }];
          assert.equal(await inline.cambiarModeloYReenviar(OPT_LIGERO, msgs[1]), false);
          assert.equal(sentPayloads.length, 0);
          queuedOwner = null;
          queuedItems = [];

          // 4) Asentamiento (`settlingTurns`): no envía.
          setSettling(["sub1"]);
          assert.equal(await inline.cambiarModeloYReenviar(OPT_EQUILIBRADO, msgs[1]), false);
          assert.equal(sentPayloads.length, 0);
          setSettling([]);

          // 5) Handoff bloqueado: no envía.
          handoffBlocked = true;
          assert.equal(await inline.cambiarModeloYReenviar(OPT_EQUILIBRADO, msgs[1]), false);
          assert.equal(sentPayloads.length, 0);
          handoffBlocked = false;

          // 6) Inyectando en curso: no envía.
          setInjecting([{ session: "sub1", id: "inj1" }]);
          assert.equal(await inline.cambiarModeloYReenviar(OPT_EQUILIBRADO, msgs[1]), false);
          assert.equal(sentPayloads.length, 0);
          setInjecting([]);

          // 7) Caja con archivo nuevo: cambia modelo, no toca la caja y no envía.
          draftState = { input: "", archivos: ["/staged/nuevo.png"], task_mentions: [], recipients: [] };
          assert.equal(await inline.cambiarModeloYReenviar(OPT_LIGERO, msgs[1]), false);
          assert.equal(inline.model(), "danil-credits/danil/ligero");
          assert.deepEqual(draftState.archivos, ["/staged/nuevo.png"]);
          assert.equal(sentPayloads.length, 0);
          draftState = { input: "", archivos: [], task_mentions: [], recipients: [] };

          // 8) Libre y caja vacía: reenvía el mensaje de solo archivo con el modelo aplicado.
          setVivas([]);
          assert.equal(await inline.cambiarModeloYReenviar(OPT_EQUILIBRADO, msgs[1]), true);
          assert.deepEqual(sentPayloads, [
            { text: "", attachments: ["/ws/sub1/captura.png"], model: "danil-credits/danil/equilibrado" },
          ]);

          dispose();
          resolve();
        } catch (err) {
          dispose();
          reject(err);
        }
      })();
    });
  });
});

test("Req 1g: send-now e inline-composer usan el camino único createTurnRetry y HitoDelHilo conecta onCambiarModeloYReintentar", () => {
  const markers = readFileSync(
    join(root, "..", "..", "packages/features/chat/src/screens/chat-thread-markers.tsx"),
    "utf8",
  );
  const sendNow = readFileSync(
    join(root, "..", "..", "packages/features/chat/src/queries/send-now.ts"),
    "utf8",
  );
  const cell = readFileSync(
    join(root, "..", "..", "packages/shell/src/app/panel-de-chat-cell.tsx"),
    "utf8",
  );
  assert.match(markers, /props\.vigente\s*&&\s*status\(\)\.code === "insufficient_funds_for_request"/);
  assert.match(markers, /props\.onCambiarModeloYReintentar/);
  assert.match(sendNow, /const turnRetry = createTurnRetry\(/);
  assert.match(sendNow, /turnRetry\.retry\(\)/);
  assert.match(sendNow, /turnRetry\.switchModelAndRetry\(/);
  assert.match(cell, /onReintentar=\{\(\) => void \(inline \? inline\.reintentar\(\) : reintentar\(\)\)\}/);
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
  const mentions = [{ target: { kind: "task" as const, projectId: "p1", sessionId: "t4" }, start: 8, end: 14, text: "@notas" }];
  const recipients = [{ name: "ventas", start: 0, end: 7, text: "@ventas" }];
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

test("Req 2c: solo devuelve el texto si la caja está vacía (sin texto ni archivos; espacios vacíos sin archivos sí restauran)", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  f.drafts.changeText("Texto nuevo que la persona ya escribió");
  const turns1: Turn[] = [
    { id: "u1", role: "user", text: "Pregunta rechazada 1" },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];

  assert.equal(f.recovery.onLiveTurnSettled("s1", turns1), false);
  assert.equal(f.drafts.input(), "Texto nuevo que la persona ya escribió");

  // Con caja solo de espacios y sin archivos en un nuevo turno fallido, se considera vacía y sí restaura.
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

  const withAnswer: Turn[] = [
    { id: "u1", role: "user", text: "Haz el análisis" },
    { id: "a1", role: "agent", text: "Avance parcial de la respuesta." },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", withAnswer), false);
  assert.equal(f.drafts.input(), "");

  const withTool: Turn[] = [
    { id: "u2", role: "user", text: "Revisa los logs" },
    { id: "a2", role: "agent", text: "", tools: [{ name: "read_file", target: "app.log" }] },
    { id: "f2", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", withTool), false);
  assert.equal(f.drafts.input(), "");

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

  assert.equal(f.recovery.onLiveTurnSettled("s1", turns), true);
  assert.equal(f.drafts.input(), "Mensaje rechazado una vez");

  f.drafts.changeText("");
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns), false);
  assert.equal(f.drafts.input(), "");

  const threadsStoreSrc = readFileSync(
    join(root, "..", "..", "packages/features/chat/src/queries/threads-store-core.ts"),
    "utf8",
  );
  assert.doesNotMatch(threadsStoreSrc, /onLiveTurnSettled|balanceFailureToRestore/);
  f.dispose();
});

test("Req 2f: caja con archivo nuevo NO se mezcla con el mensaje rechazado; caja vacía sí devuelve texto + adjuntos o solo archivo", () => {
  const f = recoveryFixture({ currentModel: "danil-credits/danil/ligero" });
  // La persona adjuntó dos archivos y envió (`takeFiles` los sacó de la caja).
  f.drafts.replaceFiles(["/staged/a.png", "/staged/b.pdf"]);
  f.drafts.takeFiles("s1", ["/staged/a.png", "/staged/b.pdf"]);
  assert.deepEqual(f.drafts.files(), []);
  f.recovery.recordSentAttachments("s1", ["/staged/a.png", "/staged/b.pdf"]);

  // Mientras esperaba, puso un archivo nuevo en la caja (sin escribir texto): NO debe mezclar.
  f.drafts.replaceFiles(["/staged/c.txt"]);
  const turns1: Turn[] = [
    { id: "u1", role: "user", text: "Revisa estos archivos", attachments: ["/ws/attachments/a.png", "/ws/attachments/b.pdf"] },
    { id: "f1", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns1), false);
  assert.equal(f.drafts.input(), "");
  assert.deepEqual(f.drafts.files(), ["/staged/c.txt"]);

  // Con caja vacía (sin texto ni archivos), sí restaura texto + adjuntos sin duplicar.
  f.drafts.replaceFiles([]);
  f.recovery.recordSentAttachments("s1", ["/staged/a.png", "/staged/b.pdf"]);
  const turns2: Turn[] = [
    ...turns1,
    { id: "u2", role: "user", text: "Segundo intento", attachments: ["/ws/attachments/a.png", "/ws/attachments/b.pdf"] },
    { id: "f2", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", turns2), true);
  assert.equal(f.drafts.input(), "Segundo intento");
  assert.deepEqual(f.drafts.files(), ["/staged/a.png", "/staged/b.pdf"]);

  // También funciona si el turno rechazado llevaba solo adjuntos (sin texto).
  f.drafts.changeText("");
  f.drafts.replaceFiles([]);
  f.recovery.recordSentAttachments("s1", ["/staged/captura.png"]);
  const turnsOnlyFile: Turn[] = [
    ...turns2,
    { id: "u3", role: "user", text: "", attachments: ["/ws/attachments/captura.png"] },
    { id: "f3", role: "system", meta: "fallo", text: "", fallo: { clase: "sin_saldo", detail: "402" } },
  ];
  assert.equal(f.recovery.onLiveTurnSettled("s1", turnsOnlyFile), true);
  assert.equal(f.drafts.input(), "");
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
