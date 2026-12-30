import { batch, createEffect, createSignal, type Accessor, type Setter } from "solid-js";
import { trimDraft } from "../../../ui/src/lib/recipients.ts";
import type { OpcionDeModelo } from "../../../ui/src/lib/models.ts";
import type { TextEdit, MentionTarget } from "../../../ui/src/lib/taskMentions.ts";
import type { Trigger } from "../../../ui/src/lib/mentions.ts";
import type { SessionRow } from "../../../ui/src/lib/session-row.ts";
import type { ConversationScope } from "../../../ui/src/lib/handoff.ts";
import type { Msg } from "../../../features/chat/src/screens/Chat";
import type { RespuestaEnviada } from "../../../features/chat/src/components/Questions.tsx";
import type { createDeskStrip } from "../../../features/projects/src";
import type { createTurnRetry as CreateTurnRetry, HandoverState, createSend, createThreadStream, createHandover } from "../../../features/chat/src";

export type InlineComposerDeps = {
  agent: Accessor<string>;
  configDeLaSesion: ReturnType<typeof createHandover>["configDeLaSesion"];
  conversationScope: (id: string, projectId?: string) => ConversationScope;
  createTurnRetry?: typeof CreateTurnRetry;
  drafts: ReturnType<typeof createDeskStrip>["drafts"];
  effort: Accessor<string>;
  enviar: ReturnType<typeof createSend>["enviar"];
  filaDe: (id: string) => SessionRow | undefined;
  handoff: ReturnType<typeof createThreadStream>["handoff"];
  hilos: ReturnType<typeof createDeskStrip>["hilos"];
  injecting?: ReturnType<typeof createThreadStream>["injecting"];
  loadThread: (project: string, id: string) => Promise<void>;
  marcarQuieta: ReturnType<typeof createThreadStream>["marcarQuieta"];
  model: Accessor<string>;
  reponerGates: (session: string) => Promise<void>;
  setAviso?: Setter<{ texto: string; boton?: string; ir?: () => void } | null>;
  settlingTurns?: ReturnType<typeof createThreadStream>["settlingTurns"];
  taskQueues?: Pick<ReturnType<typeof createThreadStream>["taskQueues"], "items" | "owner" | "saved"> &
    Partial<Pick<ReturnType<typeof createThreadStream>["taskQueues"], "enqueue" | "persist">>;
  threads?: { outboxRepeat: (task: string | null, text: string) => boolean; outboxHas?: (task: string) => boolean };
  traspasos?: Accessor<Readonly<Record<string, HandoverState>>>;
  vivas: Accessor<string[]>;
  workspaceContext: { generation: () => number };
};

/**
 * Per-session independent composer controller for an inline subtask split thread.
 * Uses its own draft key, local model/effort/mode overrides, and targeted `destination` sends
 * so typing or sending in the subtask pane never mutates the main conversation composer.
 */
export function createInlineComposer(
  deps: InlineComposerDeps,
  target: { session: () => string; project: () => string; msgs: () => Msg[] },
) {
  const {
    agent, configDeLaSesion, conversationScope, createTurnRetry: makeTurnRetry, drafts, effort, enviar,
    filaDe, handoff, hilos, injecting, loadThread, marcarQuieta, model, reponerGates,
    setAviso, settlingTurns, taskQueues, threads, traspasos, vivas, workspaceContext,
  } = deps;

  const [overrideProvider, setOverrideProvider] = createSignal<string | null>(null);
  const [overrideModel, setOverrideModel] = createSignal<string | null>(null);
  const [overrideEffort, setOverrideEffort] = createSignal<string | null>(null);
  const [overrideMode, setOverrideMode] = createSignal<string | null>(null);

  createEffect(() => {
    const id = target.session();
    const projectId = target.project();
    setOverrideProvider(null);
    setOverrideModel(null);
    setOverrideEffort(null);
    setOverrideMode(null);
    if (!id || !projectId) return;
    if (!hilos()[id]) {
      void loadThread(projectId, id);
    }
    void reponerGates(id);
  });

  const sessionConfig = () => {
    const id = target.session();
    return id ? configDeLaSesion(id) : { provider: agent(), model: model() || null, effort: effort() || null, permissionMode: null };
  };

  const inlineAgent = () => overrideProvider() ?? filaDe(target.session())?.provider ?? sessionConfig().provider ?? agent();
  const inlineModel = () => overrideModel() ?? sessionConfig().model ?? model();
  const inlineEffort = () => overrideEffort() ?? sessionConfig().effort ?? effort();
  // Refleja el modo efectivo propio de la sesión del panel dividido (nunca el del
  // panel principal), salvo override explícito en este mismo panel.
  const inlineModo = () => overrideMode() ?? sessionConfig().permissionMode ?? "";

  const borrador = () => drafts.draftFor(target.session());
  const input = () => borrador().input;
  const archivos = () => borrador().archivos;

  const setInput = (value: string, inputType?: string, change?: TextEdit) => {
    const id = target.session();
    if (id) drafts.changeTextAt(id, value, inputType, change);
  };
  const setArchivos = (files: string[]) => {
    const id = target.session();
    if (id) drafts.replaceFilesAt(id, files);
  };
  const agregarArchivos = async (paths: string[]) => {
    const id = target.session();
    const projectId = target.project();
    if (id && projectId) await drafts.addFilesAt(id, projectId, paths);
  };
  const navigateMentionHistory = (redo: boolean) => {
    const id = target.session();
    return id ? drafts.historyAt(id, redo) : false;
  };
  const onRecipient = (name: string, label: string, trigger: Trigger) => {
    const id = target.session();
    if (id) drafts.recipientAt(id, name, label, trigger);
  };
  const onReference = (mention: MentionTarget, label: string, trigger: Trigger) => {
    const id = target.session();
    if (id) drafts.referenceAt(id, mention, label, trigger);
  };
  const onModel = (opcion: OpcionDeModelo): boolean => {
    setOverrideProvider(opcion.agent);
    setOverrideModel(opcion.model.id ?? "");
    return true;
  };
  const onEffort = (value: string) => setOverrideEffort(value);
  const onModo = (value: string) => setOverrideMode(value);

  const applyInlineModel = (opcion: OpcionDeModelo): boolean => {
    const id = target.session();
    const fila = id ? filaDe(id) : undefined;
    const chatDeAgente = Boolean(fila?.chat_de_agente);
    const actual = id ? (traspasos?.()[id]?.provider ?? fila?.provider ?? sessionConfig().provider ?? null) : null;
    // Cambiar de CLI en una subtarea abierta requiere confirmación de traspaso: no cambia ni reenvía inline.
    if (id && !chatDeAgente && actual && opcion.agent !== actual) return false;
    return onModel(opcion);
  };

  const turnRetry = makeTurnRetry?.({
    msgs: target.msgs,
    sessionKey: target.session,
    peekDraft: () => {
      const id = target.session();
      if (!id) return undefined;
      return typeof drafts.peek === "function" ? drafts.peek(id) : drafts.draftFor(id);
    },
    isBusy: () => {
      const id = target.session();
      if (!id) return false;
      const scope = conversationScope(id, target.project());
      const view = handoff.view(scope);
      return Boolean(
        handoff.blocked?.(scope) ||
        view.stopping ||
        view.pending ||
        vivas().includes(id) ||
        settlingTurns?.().includes(id) ||
        injecting?.().some((item) => item.session === id),
      );
    },
    hasQueued: () => {
      const id = target.session();
      if (!id) return false;
      return Boolean(
        (taskQueues && taskQueues.owner() === id && taskQueues.items().length > 0) ||
        (taskQueues && (taskQueues.saved(id)?.items.length ?? 0) > 0) ||
        threads?.outboxHas?.(id),
      );
    },
    currentSendConfig: () => ({
      provider: inlineAgent(),
      model: inlineModel() || null,
      effort: inlineEffort() || null,
      permission_mode: overrideMode(),
    }),
    sendDirect: async (m) => {
      const id = target.session();
      const projectId = target.project();
      if (!id || !projectId) return false;
      return enviar(m, undefined, { project: projectId, session: id });
    },
    enqueueRetry: async (m) => {
      const id = target.session();
      const projectId = target.project();
      if (!id || !projectId) return false;
      const item = { id: crypto.randomUUID(), ...m };
      if (taskQueues && taskQueues.owner() === id && taskQueues.enqueue) {
        taskQueues.enqueue(item);
        return true;
      }
      if (taskQueues?.persist) {
        const current = taskQueues.saved(id)?.items ?? [];
        await taskQueues.persist(id, projectId, [...current, item]);
        return true;
      }
      return enviar(m, undefined, { project: projectId, session: id }, undefined, undefined, true);
    },
    onModelChangedOnly: (_opcion, texto) => setAviso?.({ texto }),
  });

  const reintentar = () => (turnRetry ? turnRetry.retry().then(() => {}) : Promise.resolve());
  const cambiarModeloYReenviar = (opcion: OpcionDeModelo, sourceRow?: Msg) =>
    turnRetry ? turnRetry.switchModelAndRetry(applyInlineModel, opcion, sourceRow) : Promise.resolve(applyInlineModel(opcion));

  async function mandar(attachments: string[]): Promise<boolean> {
    const id = target.session();
    const projectId = target.project();
    if (!id || !projectId) return false;
    const current = borrador();
    const message = trimDraft({
      text: current.input,
      task_mentions: current.task_mentions,
      recipients: current.recipients,
    });
    if (!message.text && attachments.length === 0) return false;
    const generation = workspaceContext.generation();
    const sent = await batch(() => {
      drafts.changeTextAt(id, "");
      drafts.takeFiles(id, attachments);
      return enviar(
        {
          text: message.text,
          task_mentions: message.task_mentions,
          recipients: message.recipients,
          provider: inlineAgent(),
          model: inlineModel() || null,
          effort: inlineEffort() || null,
          // Solo si la persona cambió el modo en el panel dividido; si no, null
          // conserva el modo efectivo propio de la subtarea en el motor en vez de
          // arrastrar el modo del panel principal.
          permission_mode: overrideMode(),
          attachments,
        },
        undefined,
        { project: projectId, session: id },
      );
    });
    if (!sent && generation === workspaceContext.generation()) {
      drafts.restoreFailed(id, message, attachments);
    }
    return sent;
  }

  async function mandarTexto(texto: string, notice?: string): Promise<boolean> {
    const id = target.session();
    const projectId = target.project();
    if (!id || !projectId || !texto.trim()) return false;
    if (notice && threads?.outboxRepeat(id, texto)) return true;
    return enviar(
      {
        text: texto,
        provider: inlineAgent(),
        model: inlineModel() || null,
        effort: inlineEffort() || null,
        permission_mode: overrideMode(),
        attachments: [],
      },
      undefined,
      { project: projectId, session: id },
      undefined,
      notice,
      Boolean(notice),
    );
  }

  async function detener(): Promise<void> {
    const id = target.session();
    const projectId = target.project();
    if (!id || !vivas().includes(id)) return;
    const scope = conversationScope(id, projectId);
    if (handoff.view(scope).stopping) return;
    const hadPending = Boolean(handoff.view(scope).pending);
    const stopPromise = handoff.requestStop(scope);
    if (!hadPending) marcarQuieta(id, "interrupted");
    await stopPromise;
  }

  const questionTarget = () => ({
    project: target.project(),
    session: target.session(),
    msgs: target.msgs(),
  });

  const makeResponder = (responder: (turno: string, manda: RespuestaEnviada[], t?: { project: string; session: string; msgs: Msg[] }) => Promise<boolean>) =>
    (turno: string, manda: RespuestaEnviada[]) => responder(turno, manda, questionTarget());

  const makeCancel = (cancelar: (turno: string, t?: { project: string; session: string }) => Promise<void>) =>
    (turno: string) => cancelar(turno, { project: target.project(), session: target.session() });

  return {
    agent: inlineAgent,
    model: inlineModel,
    effort: inlineEffort,
    modo: inlineModo,
    borrador,
    input,
    archivos,
    setInput,
    setArchivos,
    agregarArchivos,
    navigateMentionHistory,
    onRecipient,
    onReference,
    onModel,
    reintentar,
    cambiarModeloYReenviar,
    onEffort,
    onModo,
    mandar,
    mandarTexto,
    detener,
    makeResponder,
    makeCancel,
  };
}
