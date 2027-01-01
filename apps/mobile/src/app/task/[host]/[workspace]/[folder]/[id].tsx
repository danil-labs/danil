import { RADIUS, TEXT, formatStatusPhrase, storageNotice, type Status, type WordKey } from "@danil/design";
import * as Crypto from "expo-crypto";
import { AgentAvatar } from "../../../../../ui/AgentAvatar";
import { SendButton } from "../../../../../ui/SendButton";
import { Stack, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, Image, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { type HistoryRead, HistoryPager, type LoadedHistory, type OlderState, hasOlder, hasRecentGap, mcpNoticeText } from "@danil/chat";
import { type ChatEvent, DEFAULT_CHAT_VEIL, type Question, type Turn, savesSessionModel } from "@danil/protocol";
import { creditsRejection, delegatedOf } from "@danil/tasks";
import {
  type ChatBackdropView,
  type PendingQuestion,
  type Permission,
  type TaskView,
  answerQuestion,
  chatBackgroundOf,
  createTask,
  injectIntoTask,
  type TaskRead,
  liveReader,
  loadTask,
  loadTurns,
  markSeen,
  prepareContinuation,
  respondPermission,
  runShell,
  sendToTask,
  setSessionModel,
  setSessionProvider,
  switchLiveMode,
  stopShell,
  stopTask,
  taskDefaults,
} from "../../../../../lib/engine";
import { HostError } from "../../../../../lib/hosts";
import { keepAnswered, rememberAnswered } from "../../../../../lib/answerEnds";
import { type ChatLine, type Line, type LivePiece, type WorkLine, applyLive, lineMatches, liveAfterRead, runClock, savesLive, workRuns } from "../../../../../lib/steps";
import { nextConcreteCaption, presentMobileActivity } from "../../../../../lib/activityLabels";
import { creditsRejections, failureKey, failureSentence, failureStatus, mobileErrorStatus, noteAfterRead, retryTarget } from "../../../../../lib/failureNotice";
import { StatusNote } from "../../../../../ui/StatusNote";
import { type QueueTarget, dropQueued, engineQueueView, readEngineQueue, releaseQueue, resendQueued } from "../../../../../lib/engineQueue";
import type { Encolado } from "../../../../../../../../packages/ui/src/lib/queue.ts";
import { QueueMemory, canSteer, steerMemory, steerNotice, steerRefusal, queueMemory, taskBusy } from "../../../../../lib/steer";
import { handoverGate, livePending, sendWithHandover, type PendingHandover } from "../../../../../lib/handover";
import { publishWork, releaseWork } from "../../../../../lib/workSheet";
import { hasKey, lang, sayPhrase, t, w } from "../../../../../lib/i18n";
import { storageNote, storageText } from "../../../../../lib/storage";
import { type ScrollAnchor, anchorOf, restoreAnchor, scrollToEnd } from "../../../../../lib/scrollAnchor";
import { type Follow, MARGIN, OPENED, fromTop, jumped, scrolled, showJump, unseen } from "../../../../../lib/follow";
import { useAccount } from "../../../../../lib/account";
import { taskScreenReachability } from "../../../../../lib/authGuard";
import { useMachines } from "../../../../../lib/machines";
import { COMPUTERS } from "../../../../../lib/computersEndpoint";
import { useWorkspaces } from "../../../../../lib/workspaces";
import { HistoryDetail } from "../../../../../ui/chat/HistoryDetail";
import { ActivityDots } from "../../../../../ui/chat/ActivityIndicator";
import { Attachments, MessageBody, toolImages } from "../../../../../ui/chat/Message";
import { MessageFooter } from "../../../../../ui/chat/MessageFooter";
import { ChatScopeContext } from "../../../../../ui/chat/scope";
import { ReasoningRow, TurnStatus, WorkGroup } from "../../../../../ui/chat/Work";
import { useStorageAlerts } from "../../../../../ui/StorageNotice";
import { type OptimisticSend, canContinueFork, ownsForkOperation, settleOptimisticSend, shouldShowOptimisticUser } from "../../../../../lib/messageMeta";
import { Composer, type ComposerChoice, type Submission } from "../../../../../ui/Composer";
import { Sheet, SheetOption } from "../../../../../ui/Sheet";
import { RADIUS_FULL, SHADOW_COLOR, type Theme, useTheme } from "../../../../../ui/theme";
import { Icon } from "../../../../../ui/Icon";
import { openTask } from "../../../../../ui/components";
import { KeyboardScreen } from "../../../../../ui/KeyboardScreen";
import { ApprovalCard } from "../../../../../ui/ApprovalCard";
import { PermissionCard } from "../../../../../ui/PermissionCard";
import { untoldNotices, useTaskApprovals } from "../../../../../lib/approvals";
import { isSavedInSubtask, isSubtaskNotice } from "../../../../../../../../packages/features/chat/src/queries/subtask-send.ts";
import { useRouterPreparing } from "../../../../../lib/useFreeRouter";
import { marksOf } from "../../../../../lib/cards";
import { HeaderToolsDial } from "../../../../../ui/HeaderToolsDial";
import { MobileDrawer } from "../../../../../ui/MobileDrawer";
import { TaskHeader } from "../../../../../ui/TaskHeader";
import { TaskSubtasksSheet } from "../../../../../ui/TaskSubtasksSheet";
import { BrandMark } from "../../../../../ui/BrandMark";
import { SlideIn } from "../../../../../ui/SlideIn";

/** Kinds that write or mark what streams in (`applyLive`). */
const LIVE = new Set(["delta", "reasoning", "tool", "tool_done", "background", "done"]);
const NO_QUEUE: readonly Encolado[] = [];
/** Kinds that change what the task reports: pending requests, its queue or whether it runs. */
const REFRESH = new Set(["permission", "permission_resolved", "started", "done", "presence", "segment_saved", "queue"]);
const TAIL_PAGE_SIZE = 20;
const PREPEND_RECOVERY_MS = 500;

const sameLine = (a: ChatLine, b: ChatLine) => a === b || JSON.stringify(a) === JSON.stringify(b);
const NO_TURNS: Turn[] = [];
const imagesOfTurn = (turn: Turn) => toolImages(turn.tools);

/**
 * Cada lectura trae turnos nuevos aunque no cambien: una línea igual a la anterior
 * se reutiliza, con sus mismos arreglos de imágenes, para que `MessageBody` (memo)
 * no vuelva a pintarse.
 */
const keepSame = (lines: ChatLine[], previous: ReadonlyMap<string, ChatLine>) =>
  lines.map((line) => {
    const old = previous.get(line.key);
    return old && sameLine(old, line) ? old : line;
  });

/**
 * Una tarea en vivo, en la máquina que la corre: conversación, aprobaciones,
 * preguntas, escribir y detener. Con la VM apagada se ve la copia del relay y
 * escribir la enciende; una máquina propia apagada lo dice y no se intenta.
 */
const sayWord = (key: string, vars?: Record<string, string>) => w(key as WordKey, vars);

export default function TaskScreen() {
  const theme = useTheme();
  const params = useLocalSearchParams<{ host: string; workspace: string; folder: string; id: string }>();
  const { workspace, id } = params;
  const folder = params.folder === "_" ? "" : params.folder;
  const { ready: machinesReady, contextReady, fleet, attention, hosts, hostOf, holdTask, resolving, subscribe, titleOf, registry } = useMachines();
  const { getToken, plane } = useAccount();
  const accountBackground = registry?.find((w) => w.id === workspace)?.background_url ?? null;
  // La máquina de la organización de esta tarea, nunca el enlace de otra (SEC-3).
  const host = hostOf(params.host, workspace);
  const hostContext = host?.context;
  // La tarea abierta fija su máquina; si es de otra organización de la persona, la resuelve por la tarea (no por la activa).
  const holdKey = `${params.host}\0${workspace}`;
  const [heldWith, setHeldWith] = useState<{ key: string; fn: typeof holdTask } | null>(null);
  useEffect(() => {
    const release = holdTask(params.host, workspace);
    setHeldWith({ key: holdKey, fn: holdTask });
    return release;
  }, [holdTask, params.host, workspace, holdKey]);
  const holdPending = heldWith?.key !== holdKey || heldWith?.fn !== holdTask;
  // Con el disco lleno, el turno dice por qué no avanza en lugar del indicador.
  const storage = useStorageAlerts();
  const storageAlert = host ? storage[host.id] : undefined;
  const noSpace = storageNotice(storageAlert)?.replacesSpinner ? storageText(storageNotice(storageAlert)!, lang) : null;
  const { current, snapshot, list: workspaces, projects: workspaceProjects, reload } = useWorkspaces();
  const owningProject = useMemo(
    () =>
      workspaceProjects.find(
        (p) => p.sessionId === id || p.taskIds.includes(id) || p.taskIds.includes(`${params.host}/${id}`),
      ) ?? null,
    [workspaceProjects, id, params.host],
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [subtasksOpen, setSubtasksOpen] = useState(false);
  const [view, setView] = useState<TaskView | null>(null);
  const [questionsCollapsed, setQuestionsCollapsed] = useState(false);
  const [live, setLive] = useState<readonly LivePiece[]>([]);
  const [note, setNote] = useState<Status | null>(null);
  const [waking, setWaking] = useState(false);
  const [retryingOpen, setRetryingOpen] = useState(false);
  // Lo que se acaba de enviar: se pinta al instante (0ms) en línea o mientras la VM enciende,
  // y desaparece en cuanto el historial real trae el turno o si el envío falla.
  const [optimisticSend, setOptimisticSend] = useState<OptimisticSend | null>(null);
  /** La cola que guarda el motor de la tarea (`load_queue`). */
  const [engineQueue, setEngineQueue] = useState(NO_QUEUE);
  /** Tareas con una orden de su cola en camino: la de una no bloquea la de otra. */
  const [queueBusy, setQueueBusy] = useState<ReadonlySet<string>>(new Set());
  /** El estado llega al repintar; esto frena un segundo toque inmediato. */
  const queueOnWay = useRef(new Set<string>());
  const [forkTurnId, setForkTurnId] = useState<string | null>(null);
  const [forking, setForking] = useState(false);
  const forkingRef = useRef(false);
  const mountedRef = useRef(true);
  const screenFocusedRef = useRef(true);
  const forkEpochRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      forkingRef.current = false;
      forkEpochRef.current += 1;
    };
  }, []);
  // El CLI confirmado que se aplicará al enviar (`provider_handoff_v1`), atado a su tarea.
  const [pendingHandover, setPendingHandover] = useState<PendingHandover | null>(null);
  const [background, setBackground] = useState<Backdrop | null>(null);
  // Las decisiones que ya salieron, por `request_id`: el motor falla en la segunda. El ref ataja el doble toque antes del render.
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(new Set());
  const decidingNow = useRef(new Set<string>());
  const list = useRef<FlatList<ChatLine>>(null);
  // Buscar en el chat: con texto, solo las líneas que lo dicen; `null` cerrado.
  const [finding, setFinding] = useState<string | null>(null);
  // Qué grupos/razonamientos están desplegados, por línea: efímero de pantalla y nace cerrado.
  const [reasoning, setReasoning] = useState<ReadonlySet<string>>(new Set());
  // Último titular concreto de la ejecución viva actual, aislado por tarea y run.
  const [retainedCaption, setRetainedCaption] = useState<{ scope: string; label: string } | null>(null);
  const key = `${params.host}/${id}`;
  // La identidad de la tarea para el pendiente: dos máquinas pueden repetir el id.
  const transferKey = `${params.host}/${workspace}/${folder}/${id}`;
  // La ventana de la conversación y su página anterior; una por máquina, workspace y tarea.
  const [history, setHistory] = useState<LoadedHistory<Turn> | null>(null);
  const [older, setOlder] = useState<OlderState>("idle");
  const pagerScope = `${params.host}\n${workspace}\n${id}`;
  const pager = useRef<{ scope: string; pager: HistoryPager<Turn> } | null>(null);
  const hostNow = useRef(host);
  hostNow.current = host;
  const pagerNow = () => {
    if (pager.current?.scope === pagerScope) return pager.current.pager;
    const scope = pagerScope;
    const next: HistoryPager<Turn> = new HistoryPager<Turn>({
      read: async (before): Promise<HistoryRead<Turn>> => {
        const machine = hostNow.current;
        if (!machine) throw new HostError("machine_off");
        if (before !== null) return loadTurns(machine, workspace, folder, id, before);
        const tail = await loadTask(machine, workspace, folder, id, true);
        return { turns: tail.session.turns, history: tail.session.history };
      },
      onChange: () => {
        if (pager.current?.scope !== scope) return;
        setHistory(next.loaded ?? null);
        setOlder(next.older);
      },
    });
    pager.current = { scope, pager: next };
    return next;
  };
  const needle = finding?.trim().toLowerCase() ?? "";
  const webScope = JSON.stringify([params.host, workspace, folder, id, needle]);
  // Las que esta tarea lanzó: la lista las esconde bajo ella, como el riel del escritorio. Las hijas
  // remotas viven en otra máquina y nombran a esta por su `taskKey`.
  const delegated = useMemo(() => [
    ...delegatedOf((snapshot?.delegated ?? []).filter((task) => task.host === params.host && !task.remote_launcher), id),
    ...(snapshot?.delegated ?? []).filter((task) => !task.archived && task.remote_launcher === key),
  ].sort((a, b) => b.created_at - a.created_at), [snapshot, params.host, id, key]);
  // Su fila en la lista: dice si es una hija remota, que en v1 no cambia de CLI.
  const machineTasks = useMemo(
    () => [...(snapshot?.tasks ?? []), ...(snapshot?.delegated ?? [])].filter((task) => task.host === params.host && task.workspace === workspace),
    [snapshot, params.host, workspace],
  );
  const taskRow = useMemo(() => machineTasks.find((task) => task.id === id) ?? null, [machineTasks, id]);
  // Si el chat sigue el final, como el hilo del escritorio (ver `lib/follow.ts`). Ref y no estado:
  // cambia con cada evento de scroll; solo el botón, que se ve, va en estado.
  const follow = useRef<Follow>(OPENED);
  const [jump, setJump] = useState<{ shown: boolean; unseen: number }>({ shown: false, unseen: 0 });
  const anchor = useRef<ScrollAnchor>(null);
  const prepending = useRef<ScrollAnchor>(null);
  const prependTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readingScope = useRef<string | null>(null);
  const climb = useRef(() => {});
  const clearPrepending = () => {
    if (prependTimer.current !== null) clearTimeout(prependTimer.current);
    prependTimer.current = null;
    prepending.current = null;
  };
  const resetReading = () => {
    clearPrepending();
    anchor.current = null;
  };
  const webReady = useRef<string | null>(null);
  const [paintedScope, setPaintedScope] = useState<string | null>(null);
  const [webWindow, setWebWindow] = useState<{ scope: string; first: string | null }>({ scope: "", first: null });
  const needleNow = useRef("");
  const webSlice = useRef<{ first: number; rows: readonly ChatLine[]; scope: string }>({ first: 0, rows: [], scope: "" });
  const scroller = () => Platform.OS === "web" ? list.current?.getScrollableNode() as unknown as Element | null : null;
  const toBottom = (animated: boolean) => {
    const node = scroller();
    if (node) scrollToEnd(node, animated);
    else list.current?.scrollToOffset({ offset: 0, animated });
  };
  const restoreReading = (node: Element) => {
    const held = prepending.current;
    if (held) {
      if (restoreAnchor(node, held, false)) {
        anchor.current = held;
        clearPrepending();
        queueMicrotask(() => climb.current());
      }
    } else restoreAnchor(node, anchor.current, false);
  };

  const fail = useCallback(
    (error: unknown) => {
      setNote(
        mobileErrorStatus(
          error,
          {
            lang: lang === "en" ? "en" : "es",
            machineName: host?.label,
            wakes: host?.canAct() === "wakes",
            power: host?.power(),
            // `otherOrg`: el workspace de la tarea no está en el directorio de la organización activa.
            ...(registry ? { otherOrg: !registry.some((row) => row.id === workspace) } : {}),
          },
          { hasKey, translate: sayPhrase },
        ),
      );
    },
    [host, registry, workspace],
  );

  // La tarea abierta ahora: una lectura de la anterior que llega tarde no la pisa.
  const keyNow = useRef(key);
  keyNow.current = key;
  // Lo vivo al momento, sin esperar al render: un evento y la lectura que provoca llegan en el mismo lote.
  const liveNow = useRef<readonly LivePiece[]>([]);
  // Lo que se vio contestado en vivo, para el motor que aún no guarda `answer_ends`.
  const answeredNow = useRef<ReadonlySet<string>>(new Set());
  const putLive = (next: readonly LivePiece[]) => {
    answeredNow.current = rememberAnswered(answeredNow.current, next);
    liveNow.current = next;
    setLive(next);
  };
  // Lo que se retira de lo vivo lo decide `liveReader`. Leer nunca enciende la máquina.
  const load = async (): Promise<TaskRead | null> => {
    if (!host) return null;
    const asked = `${host.id}/${id}`;
    const before = liveNow.current;
    const window = pagerNow();
    const hadView = Boolean(window.loaded);
    // Aparte: la conversación no espera a la cola.
    void readEngineQueue({ host, workspace, folder, session: id }).then((queued) => {
      if (!queued || keyNow.current !== asked) return;
      setEngineQueue(queued);
      // Lo aceptado que el motor dejó en su cola se ve ahí, no como un mensaje ya enviado.
      setOptimisticSend((cur) => (cur && queued.some((item) => item.id === cur.id) ? null : cur));
    });
    const next = await loadTask(host, workspace, folder, id, hadView);
    if (keyNow.current !== asked) return null;
    const turns = next.session.turns;
    return {
      task: asked,
      turns,
      put: (resync) => {
        window.accept(turns, next.session.history, { reading: !follow.current.following });
        setView(next);
        setNote((cur) => noteAfterRead(cur, hadView));
        setOptimisticSend((cur) => settleOptimisticSend(cur, window.loaded?.turns ?? turns));
        putLive(liveAfterRead(liveNow.current, before, { running: next.running, resync, saved: turns }));
      },
    };
  };
  const loadNow = useRef(load);
  loadNow.current = load;
  // Una sola lectura a la vez: las que piden el foco, volver al frente, la máquina y los eventos se juntan.
  const reader = useRef(liveReader(() => loadNow.current()));
  const refresh = useCallback((saved?: boolean) => reader.current(saved), [host, workspace, folder, id]);

  // Otra tarea empieza de cero. Solo al cambiar de tarea: que la máquina cambie de objeto (la lista de
  // computadoras se releyó) no vacía la conversación, solo la relee.
  useEffect(() => {
    setView(null);
    setNote(null);
    setWaking(false);
    setRetryingOpen(false);
    pager.current?.pager.close();
    pager.current = null;
    setHistory(null);
    setOlder("idle");
    setOptimisticSend(null);
    setEngineQueue(NO_QUEUE);
    setForkTurnId(null);
    setForking(false);
    forkingRef.current = false;
    forkEpochRef.current += 1;
    setPendingHandover(null);
    putLive([]);
    answeredNow.current = new Set();
    setReasoning(new Set());
    setRetainedCaption(null);
    follow.current = OPENED;
    setJump({ shown: false, unseen: 0 });
  }, [key]);

  // El CLI de la tarea que enseña el cuadro: el de su lectura o, mientras llega, el de su fila. El pendiente se mide con
  // el mismo; si no, el aviso promete un agente y el mensaje sale con otro.
  const taskProvider = view?.session.provider ?? taskRow?.provider ?? null;
  // El pendiente caduca si se aplicó, si otro cliente cambió el CLI o si la lectura es de otra tarea.
  useEffect(() => {
    setPendingHandover((now) => {
      const next = livePending(now, transferKey, taskProvider);
      return next === now ? now : next;
    });
  }, [transferKey, taskProvider]);

  useEffect(() => {
    void refresh()
      .then(() => host && markSeen(host, workspace, id))
      .catch(fail);
  }, [refresh, fail, host, workspace, id]);

  // El fondo del workspace en la máquina de la tarea o en la cuenta; leerlo nunca la enciende.
  useEffect(() => {
    setBackground(null);
    if (!host) return;
    let current = true;
    void chatBackgroundOf(
      host,
      workspace,
      plane.bearerServices ? accountBackground : null,
      plane.bearerServices ? COMPUTERS : "",
    ).then(async (next) => {
      const token = plane.bearerServices && next.remote ? await getToken().catch(() => null) : null;
      if (current) setBackground({ ...next, token });
    });
    return () => {
      current = false;
    };
  }, [host, workspace, accountBackground, getToken, plane.bearerServices]);

  // La máquina cambió: encendida, la copia deja paso a lo vivo; apagada, se ve lo último que guardó en el
  // relay (con su aviso). El enlace que se reabre también avisa aquí: se relee por si algo pasó sin verse.
  useEffect(() => {
    if (!host) return;
    return host.onChange(() => void refresh().catch(fail));
  }, [host, refresh, fail]);

  // Al volver a la app o a esta pantalla (desde otra de la pila) se relee: lo que terminó mientras no se veía.
  const reread = useRef(() => {});
  reread.current = () => void refresh().catch(fail);
  const focused = useRef(false);
  // Volver de la hoja no relee: bajo ella siguen llegando los eventos.
  const sheetOpened = useRef(false);
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      // El primer foco es la apertura, que ya lee arriba.
      if (focused.current && !sheetOpened.current) reread.current();
      focused.current = true;
      sheetOpened.current = false;
      return () => {
        screenFocusedRef.current = false;
        forkEpochRef.current += 1;
        forkingRef.current = false;
        setForkTurnId(null);
        setForking(false);
      };
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => state === "active" && reread.current());
    if (Platform.OS !== "web" || typeof document === "undefined" || typeof window === "undefined") {
      return () => sub.remove();
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") reread.current();
    };
    const onOnline = () => reread.current();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      sub.remove();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(
    () =>
      subscribe((from, events, gap, context) => {
        // La misma máquina en otra organización es otro enlace: solo cuenta el de esta tarea (SEC-3).
        if (from !== params.host || (context ?? undefined) !== (hostContext ?? undefined)) return;
        if (gap) return void refresh().catch(fail);
        for (const event of events) {
          if (event.name !== "chat" && event.name !== "question" && event.name !== "session") continue;
          const chat = event.payload as ChatEvent;
          if (chat.session !== id) continue;
          if (event.name !== "chat") {
            void refresh(savesLive(event.name)).catch(fail);
            continue;
          }
          if (LIVE.has(chat.kind)) putLive(applyLive(liveNow.current, chat));
          if (chat.kind === "done") {
            void refresh(true)
              .then(() => host && markSeen(host, workspace, id))
              .catch(fail);
          } else if (REFRESH.has(chat.kind)) void refresh(savesLive(event.name, chat.kind)).catch(fail);
        }
      }),
    [subscribe, params.host, id, refresh, fail, host, workspace],
  );

  /** Una acción: si la VM está apagada, avisa que se enciende mientras espera. */
  async function act(work: () => Promise<unknown>) {
    if (!host) return false;
    setNote(null);
    const wakes = host.canAct() === "wakes" && host.power() !== "on";
    if (wakes) setWaking(true);
    try {
      await work();
      await refresh();
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      setWaking(false);
    }
  }

  /** Baja animado al final y vuelve a seguirlo: el botón y mandar un mensaje. Sin la cola cargada, primero la trae. */
  const toEnd = () => {
    follow.current = jumped(follow.current);
    setJump({ shown: false, unseen: 0 });
    const window = pagerNow();
    if (window.loaded && hasRecentGap(window.loaded)) void window.latest().then(() => toBottom(false)).catch(fail);
    else toBottom(true);
  };

  /** Pone lo anterior sobre lo que se lee. En la web la lista no es invertida: el ancla lo sostiene. */
  const askOlder = async (retry = false) => {
    const window = pagerNow();
    if (!window.loaded || !hasOlder(window.loaded) || window.older === "loading" || (window.older === "failed" && !retry)) return;
    const put = await window.fetchOlder();
    if (!put) return;
    const node = scroller();
    const held = node ? anchorOf(node) : null;
    if (held) {
      clearPrepending();
      prepending.current = held;
      prependTimer.current = setTimeout(() => {
        if (prepending.current === held) resetReading();
        climb.current();
      }, PREPEND_RECOVERY_MS);
    }
    put();
  };
  const askOlderNow = useRef(askOlder);
  askOlderNow.current = askOlder;

  const queueKey = QueueMemory.key(params.host, workspace, id);
  /** Enviar desde el cuadro: un mensaje abre otro turno; `!` corre el comando en la carpeta. */
  const submit = async (s: Submission) => {
    // El consentimiento ya está escrito: el pendiente no sobrevive aunque el turno falle después. Solo el de esta tarea:
    // mientras la máquina encendía, la persona pudo pasar a otra y elegir ahí.
    const consented = () => setPendingHandover((now) => (now?.task === transferKey ? null : now));
    // Mandar es volver al final: lo que se acaba de escribir va abajo, como en el escritorio.
    toEnd();
    if (s.shell) {
      return act(() =>
        sendWithHandover<unknown>({
          shell: true,
          pending: pendingHandover?.to ?? null,
          from: view?.session.provider ?? null,
          to: s.provider,
          consent: (provider) => setSessionProvider(host!, workspace, folder, id, provider),
          onConsent: consented,
          send: () => runShell(host!, workspace, { folder, session: id, command: s.command, provider: s.provider, model: s.model, effort: s.effort, permissionMode: s.permissionMode }),
        }),
      );
    }
    if (!host) return false;
    setNote(null);
    const wakes = host.canAct() === "wakes" && host.power() !== "on";
    if (wakes) setWaking(true);
    const sendId = s.clientMessageId || Crypto.randomUUID();
    const askedKey = keyNow.current;
    const currentTurns = pager.current?.scope === pagerScope ? (pager.current.pager.loaded?.turns ?? NO_TURNS) : NO_TURNS;
    const subtask = view?.session.subagent ? { afterTurn: currentTurns.at(-1)?.id ?? null } : undefined;
    setOptimisticSend({
      id: sendId,
      prompt: s.prompt,
      attachments: s.attachments,
      startedAt: Date.now(),
      baselineCount: currentTurns.length,
      lastTurnId: currentTurns.at(-1)?.id ?? null,
      acked: false,
    });
    try {
      await sendWithHandover<unknown>({
        shell: false,
        pending: pendingHandover?.to ?? null,
        from: view?.session.provider ?? null,
        to: s.provider,
        consent: (provider) => setSessionProvider(host, workspace, folder, id, provider),
        onConsent: consented,
        send: () => sendToTask(host, workspace, folder, id, { ...s, clientMessageId: sendId, subtask }),
      });
      untoldNotices.delivered(sendId);
      if (keyNow.current !== askedKey) return true;
      setOptimisticSend((cur) => (cur?.id === sendId ? { ...cur, acked: true } : cur));
      if (wakes) {
        await refresh();
      } else {
        // Con la máquina ya encendida, no bloqueamos el cuadro esperando los 4 RPC de `loadTask`:
        // el turno ya está en marcha en el motor y `load()` reconcilia el optimista cuando el
        // historial confirma la persistencia (una lectura anterior no lo borra).
        void refresh().catch(fail);
      }
      return true;
    } catch (error) {
      setOptimisticSend((cur) => (cur?.id === sendId ? null : cur));
      if (taskBusy(error)) {
        // No es un fallo: espera en la cola, con la misma clave, y sale al quedar libre la tarea.
        if (queueMemory.get(queueKey).some((item) => item.id === sendId)) return "busy";
        return queueMemory.push(queueKey, { id: sendId, text: s.prompt, attachments: s.attachments });
      }
      fail(error);
      // Pudo quedar guardado en la subtarea: se relee para que se vea.
      if (subtask) void refresh().catch(() => {});
      if (!isSubtaskNotice(error)) return false;
      const saved = isSavedInSubtask(error);
      const queued = queueMemory.settle(queueKey, sendId, saved);
      return saved || (queued && "held");
    } finally {
      if (wakes) setWaking(false);
    }
  };
  // Lo elegido en el chip: «Reintentar» reenvía con ese modelo, como la ventana.
  const choice = useRef<ComposerChoice | null>(null);
  // Cambia cuando un agente niega el steer: el cuadro deja de ofrecer «Mandar ahora».
  const [, setSteerRefusals] = useState(0);
  /**
   * «Mandar ahora». Solo sale de la cola si el motor lo aceptó. Si este agente
   * no recibe mensajes a medias (OpenCode), sigue en la cola, se dice una vez
   * con la frase del catálogo y queda «Detener y enviar».
   */
  const inject = async (text: string, attachments: string[], sendId?: string) => {
    if (!host) return false;
    setNote(null);
    try {
      await injectIntoTask(host, workspace, folder, id, text, attachments);
      if (sendId) untoldNotices.delivered(sendId);
      void refresh().catch(fail);
      return true;
    } catch (error) {
      const refusal = steerRefusal(error);
      if (refusal === "delivered") {
        if (sendId) untoldNotices.delivered(sendId);
        void refresh().catch(fail);
        return true;
      }
      // El turno acaba de cerrar: sale como el siguiente.
      if (refusal === "later") return false;
      if (refusal === "unsupported" || refusal === "unconfirmed") {
        const provider = view?.session.provider;
        if (provider && steerMemory.refuse(params.host, provider)) setNote({ code: "steer_refused", clase: "info", what: w(steerNotice(refusal)), detail: "", reportable: false });
        setSteerRefusals((n) => n + 1);
        return false;
      }
      fail(error);
      return false;
    }
  };

  const settle = (requestId: string) => {
    if (decidingNow.current.delete(requestId)) setDeciding(new Set(decidingNow.current));
  };
  const respond = (permission: Permission, allow: boolean) => {
    if (!host || decidingNow.current.has(permission.request_id)) return;
    decidingNow.current.add(permission.request_id);
    setDeciding(new Set(decidingNow.current));
    void act(() => respondPermission(host, workspace, id, permission.request_id, allow)).then((sent) => {
      if (!sent) settle(permission.request_id);
    });
  };
  const answer = (pending: PendingQuestion, chosen: Record<string, string[]>, free: Record<string, string>) =>
    host && void act(() => answerQuestion(host, workspace, folder, id, pending, chosen, free));
  // Un `!` en marcha se detiene con su comando; si no había, se detiene el turno.
  const stop = () =>
    host &&
    void stopShell(host, workspace, id)
      .then((r) => (r.value === true ? undefined : stopTask(host, workspace, folder, id)))
      .catch(() => stopTask(host, workspace, folder, id))
      .catch(fail);

  const running = host?.power() === "on" && (view?.running ?? false);
  // Cambiar de CLI lo decide el motor (`can_hand_over`/`hand_over_blocked`); aquí solo se suma lo que el cliente sabe.
  const handover = handoverGate({
    session: view?.session,
    copied: Boolean(view?.cachedAt),
    running,
    features: host?.announced?.(),
    remote: Boolean(taskRow?.remote_parent || taskRow?.remote_launcher),
  });
  const permissions = useMemo(() => view?.permissions ?? [], [view?.permissions]);
  // Otro cliente pudo decidir: `pending_requests` manda, sin decisión optimista.
  useEffect(() => {
    for (const requestId of decidingNow.current) if (!permissions.some((p) => p.request_id === requestId)) settle(requestId);
  }, [permissions]);

  /** Elegir modo en una tarea abierta: el motor lo persiste y lo aplica al turno vivo (`switchLiveMode`). */
  const chosenMode = useRef<string | null>(null);
  /**
   * La elección del chip queda en la tarea (`session_model_v1`), como en la
   * ventana: un `task send` o el relay sin modelo siguen con ella. Solo para
   * el CLI con que la tarea corre: el modelo de un traspaso pendiente lo guarda
   * su primer turno. Un motor anterior no la anuncia y todo sigue como antes.
   */
  const saveModel = (picked: { provider: string; model: string; effort: string | null }) => {
    if (!host || !savesSessionModel(host.features?.())) return;
    if (pendingHandover || picked.provider !== view?.session.provider) return;
    void setSessionModel(host, workspace, folder, id, picked.model, picked.effort).catch(fail);
  };
  const changeMode = (mode: string): Promise<boolean> => {
    if (!host) return Promise.resolve(false);
    chosenMode.current = mode;
    return switchLiveMode(host, workspace, folder, id, mode, () => chosenMode.current === mode)
      .then(() => refresh().then(() => true, () => true))
      .catch((error) => {
        const key = failureKey(error);
        if (key !== "chat.mode.unsupported" && key !== "chat.mode.not_running") fail(error);
        return refresh().then(() => false, () => false);
      });
  };
  const questions = view?.questions ?? [];
  useEffect(() => { if (!questions.length) setQuestionsCollapsed(false); }, [questions.length]);
  const asleep = host?.canAct() === "asleep" || host?.canAct() === "outdated";
  const turns = useMemo(() => keepAnswered(history?.turns ?? NO_TURNS, answeredNow.current), [history?.turns]);
  const base = history?.start ?? 0;
  const thread = useMemo(() => workRuns(turns, live, running, imagesOfTurn, base), [turns, live, running, base]);
  const recentGap = history ? hasRecentGap(history) : false;
  const shown = useRef<ReadonlyMap<string, ChatLine>>(new Map());
  const lines = useMemo(() => {
    const next = keepSame(thread.lines, shown.current);
    shown.current = new Map(next.map((line) => [line.key, line]));
    return next;
  }, [thread.lines]);
  const cachedNote =
    view?.cachedAt && host ? t("machines.cached", { name: host.label, time: new Date(view.cachedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }) : null;
  const title = (view?.session.turns.find((turn) => turn.role === "user")?.text ?? "").split("\n")[0];
  const retryable = useMemo(() => retryTarget(lines), [lines]);
  const creditsFailures = useMemo(() => creditsRejections(lines), [lines]);
  const lastAgent = [...lines].reverse().find((line) => line.kind === "message" && line.role !== "user" && line.role !== "system" && line.role !== "shell")?.key;
  const liveLines = thread.live;
  // Las respuestas del agente, para contar en el botón las que entraron desde que se subió.
  const replies = useRef(0);
  const repliesHeld = lines.filter((line) => line.kind === "message" && line.role !== "user" && line.role !== "system" && line.role !== "shell").length;
  // Una página anterior no es una respuesta nueva: al moverse la ventana, la cuenta sigue donde iba.
  const repliesBase = useRef({ start: base, offset: 0 });
  if (repliesBase.current.start !== base) repliesBase.current = { start: base, offset: repliesHeld - replies.current };
  replies.current = repliesHeld - repliesBase.current.offset;
  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (Platform.OS === "web" && prepending.current) return;
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const metrics = { content: contentSize.height, viewport: layoutMeasurement.height };
    const next = scrolled(follow.current, { ...metrics, offset: Platform.OS === "web" ? contentOffset.y : fromTop(contentOffset.y, metrics) }, replies.current);
    follow.current = next;
    const node = scroller();
    if (node) {
      // Con la hoja encima el centro del hilo no es del hilo: se queda el ancla que había y no se piden más filas.
      anchor.current = next.following ? null : sheetOpened.current ? anchor.current : anchorOf(node);
      const page = webSlice.current;
      if (!sheetOpened.current && webReady.current === page.scope && contentOffset.y < MARGIN && page.first > 0 && !prepending.current) {
        const held = anchorOf(node);
        prepending.current = held;
        if (held) prependTimer.current = setTimeout(() => {
          if (prepending.current === held) resetReading();
        }, PREPEND_RECOVERY_MS);
        setWebWindow({ scope: page.scope, first: page.rows[Math.max(0, page.first - TAIL_PAGE_SIZE)].key });
      } else if (!sheetOpened.current && webReady.current === page.scope && contentOffset.y < MARGIN && page.first === 0 && !needleNow.current) void askOlderNow.current();
    }
    const shown = showJump(next);
    setJump((now) => (now.shown === shown ? now : { shown, unseen: unseen(next, replies.current) }));
  }, []);
  // Lo que entró arriba no mueve la barra: sin este paso nadie vuelve a mirar si hace falta más.
  const continueUp = useCallback(() => {
    const node = scroller();
    if (!node || prepending.current || sheetOpened.current) return;
    const page = webSlice.current;
    if (webReady.current !== page.scope || node.scrollTop >= MARGIN) return;
    if (page.first > 0) {
      const held = anchorOf(node);
      prepending.current = held;
      if (held) prependTimer.current = setTimeout(() => {
        if (prepending.current === held) resetReading();
        climb.current();
      }, PREPEND_RECOVERY_MS);
      setWebWindow({ scope: page.scope, first: page.rows[Math.max(0, page.first - TAIL_PAGE_SIZE)].key });
    } else if (!needleNow.current) void askOlderNow.current();
  }, []);
  climb.current = continueUp;
  const onContentSize = useCallback(() => {
    const node = scroller();
    if (!node || webReady.current !== webSlice.current.scope) return;
    if (prepending.current || !follow.current.following) restoreReading(node);
    else toBottom(false);
    if (!prepending.current && !follow.current.following) continueUp();
  }, []);
  const newReplies = jump.shown ? unseen(follow.current, replies.current) : 0;
  const streaming = liveLines.some((line) => line.key === "live");
  const scope = useMemo(() => (host ? { host, hostId: params.host, workspace, folder, session: id } : null), [host, params.host, workspace, folder, id]);
  // Una respuesta rápida se manda como un mensaje, con el proveedor y el modelo con que sigue la tarea.
  // Estable entre lecturas (lee la vista y `submit` del último render), para que el memo de `MessageBody` se sostenga.
  // El modo efectivo con que sigue la tarea según el motor (un motor anterior solo manda `permission_mode`).
  const savedMode = view?.session.effective_permission_mode ?? view?.session.permission_mode ?? null;
  const workspaceMode = workspaces.find((w) => w.id === workspace)?.defaultPermissionMode ?? null;
  const busyNow = useRef(false);
  busyNow.current = running || Boolean(optimisticSend);
  const latest = useRef({ view, submit, respond, pendingHandover });
  latest.current = { view, submit, respond, pendingHandover };
  /** «Reintentar» en el fallo vigente: el último texto, con lo elegido en el chip. Los adjuntos no viajan otra vez. */
  const retry = useCallback((prompt: string) => {
    const { view: now, submit: send } = latest.current;
    if (!now) return;
    const defaults = taskDefaults(now);
    const chip = choice.current;
    void send({
      shell: false,
      prompt,
      provider: chip?.provider ?? defaults.provider,
      model: chip ? chip.model : defaults.model,
      effort: chip?.effort ?? null,
      permissionMode: chip?.permissionMode ?? now.session.effective_permission_mode ?? now.session.permission_mode ?? null,
      attachments: [],
    });
  }, []);
  const decide = useCallback((permission: Permission, allow: boolean) => latest.current.respond(permission, allow), []);
  const quickReply = useCallback((prompt: string, clientMessageId?: string) => {
    const { view: now, submit: send, pendingHandover: pending } = latest.current;
    const pendingTo = pending?.to ?? null;
    if (!now) return Promise.resolve(false);
    const defaults = taskDefaults(now);
    const handoverProvider = pendingTo && pendingTo !== defaults.provider ? pendingTo : null;
    return send({
      shell: false,
      prompt,
      provider: handoverProvider ?? defaults.provider,
      model: handoverProvider ? null : defaults.model,
      effort: null,
      permissionMode: now.session.effective_permission_mode ?? now.session.permission_mode ?? null,
      attachments: [],
      clientMessageId,
    }).then((sent) => sent !== false);
  }, []);
  /** El aviso de una decisión: con un turno en marcha, o mensajes delante, espera en la cola y sale solo. */
  const tellTask = useCallback(async (text: string, noticeId: string) => {
    if (busyNow.current || queueMemory.get(queueKey).length) return queueMemory.push(queueKey, { id: noticeId, text, attachments: [] });
    return quickReply(text, noticeId);
  }, [queueKey, quickReply]);
  const noticeWaits = useCallback((noticeId: string) => queueMemory.get(queueKey).some((item) => item.id === noticeId), [queueKey]);
  const approvals = useTaskApprovals(id, hostContext, Boolean(host), running, tellTask, noticeWaits, sayWord);

  const marks = useMemo(
    () => marksOf(attention, current?.members, snapshot?.live ?? new Set()),
    [attention, current?.members, snapshot?.live],
  );
  const visible = useMemo(() => needle ? lines.filter((line) => lineMatches(line, needle)) : lines, [lines, needle]);
  const continueTurn = useMemo(() => {
    const byKey = new Map<string, string>();
    let lastAgentTurnId: string | null = null;
    for (const line of lines) {
      if (line.kind !== "message") continue;
      if (line.role !== "user" && line.role !== "system" && line.role !== "shell" && line.turnId) {
        lastAgentTurnId = line.turnId;
      } else if (line.role === "system" && lastAgentTurnId) {
        byKey.set(line.key, lastAgentTurnId);
      }
    }
    return { byKey, lastAgentTurnId };
  }, [lines]);
  const first = webWindow.scope === webScope ? visible.findIndex((line) => line.key === webWindow.first) : -1;
  const webStart = first < 0 ? Math.max(0, visible.length - TAIL_PAGE_SIZE) : first;
  const listed = useMemo(() => Platform.OS === "web" ? visible.slice(webStart) : [...visible].reverse(), [visible, webStart]);
  webSlice.current = { first: webStart, rows: visible, scope: webScope };
  needleNow.current = needle;
  useLayoutEffect(() => {
    if (readingScope.current !== webScope) {
      resetReading();
      webReady.current = null;
      readingScope.current = webScope;
    }
    const node = scroller();
    if (!node || !view) return;
    if (webReady.current !== webScope) {
      // Las últimas 20 filas están medidas antes de mostrarse: no hay recorrido ni DOM invertido.
      follow.current = OPENED;
      toBottom(false);
      webReady.current = webScope;
      setWebWindow({ scope: webScope, first: visible[webStart]?.key ?? null });
      setPaintedScope(webScope);
    } else if (prepending.current) restoreReading(node);
  }, [webScope, Boolean(view), webStart, visible.length]);
  useLayoutEffect(() => {
    const node = scroller();
    if (!node) return;
    // La virtualización puede remontar filas entre medidas; corregir en la mutación evita pintar ese salto.
    const observer = new MutationObserver(() => {
      if (prepending.current || !follow.current.following) restoreReading(node);
    });
    observer.observe(node, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style"] });
    const intent = ["wheel", "touchstart", "touchmove", "pointerdown"] as const;
    // En el borde de arriba un gesto no produce `scroll`: es el único aviso de que se quiere seguir.
    const interruptPrepend = () => {
      if (prepending.current) resetReading();
      climb.current();
    };
    for (const event of intent) node.addEventListener(event, interruptPrepend, { passive: true });
    return () => {
      observer.disconnect();
      for (const event of intent) node.removeEventListener(event, interruptPrepend);
      resetReading();
    };
  }, [webScope]);

  const olderRow = older === "idle" ? null : (
    <View style={styles.olderRow} accessibilityRole={older === "failed" ? "alert" : undefined} testID="older-state">
      <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>
        {older === "loading" ? t("task.history.older_loading") : host?.power() === "on" ? t("task.history.older_failed") : t("task.history.older_offline")}
      </Text>
      {older === "failed" ? (
        <Pressable onPress={() => void askOlder(true)} accessibilityRole="button" testID="older-retry">
          <Text style={{ color: theme.primary, fontSize: TEXT.ui }}>{t("task.history.retry")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
  const lastRun = thread.runs.at(-1);
  const since = running ? runClock(view?.liveSince ?? null, lastRun?.at ?? null) : null;
  // `critical`, y `full` sin turno vivo, en el flujo de la tarea como las otras notas de la máquina: no tapa nada.
  const storageLine = storageNote(storageAlert, lang, running || Boolean(optimisticSend));
  const asleepNote = asleep && host ? (host.canAct() === "outdated" ? w("web.machines.outdated_action", { name: host.label }) : w("web.machines.off_action", { name: host.label })) : null;
  const preparing = useRouterPreparing(host?.id, id);
  const wakingNote = preparing ? w("surfaces.free_preparing") : (waking || host?.power() === "starting") && host ? w("shell.machines.waking", { name: host.label }) : null;
  const owner = useRef({}).current;
  useEffect(() => {
    publishWork(key, owner, { runs: thread.runs, since, permissions, deciding, asleep: asleepNote, waking: wakingNote, note: note ? formatStatusPhrase(note, lang === "en" ? "en" : "es") : null, questions: questions.length, decide });
  }, [key, owner, thread.runs, since, permissions, deciding, asleepNote, wakingNote, note, questions.length, decide]);
  useEffect(() => () => releaseWork(key, owner), [key, owner]);

  const openWork = useCallback(
    (line: WorkLine, at: number, find: string | null) => {
      // Dos toques durante la transición serían hoja sobre hoja.
      if (sheetOpened.current) return;
      sheetOpened.current = true;
      router.push({ pathname: "/task-work", params: { host: params.host, workspace, folder: params.folder, id, run: line.run, at: String(at), ...(find ? { find } : {}) } });
    },
    [params.host, workspace, params.folder, id],
  );
  const waiting = permissions.length > 0;
  const activeRunScope = running && lastRun ? `${transferKey}:${lastRun.key}` : null;
  const liveFallbackLabel = activeRunScope && retainedCaption?.scope === activeRunScope ? retainedCaption.label : undefined;
  useEffect(() => {
    if (!activeRunScope || !lastRun) {
      setRetainedCaption(null);
      return;
    }
    const { label } = presentMobileActivity(
      { steps: lastRun.steps, latest: lastRun.latest, reasoning: lastRun.reasoning, paused: waiting, fallbackLabel: liveFallbackLabel },
      lang,
    );
    const next = nextConcreteCaption(liveFallbackLabel, true, label, lang);
    if (next && next !== liveFallbackLabel) setRetainedCaption({ scope: activeRunScope, label: next });
  }, [activeRunScope, lastRun, waiting, liveFallbackLabel]);
  const toggleReasoning = useCallback((key: string) => setReasoning((now) => {
    const next = new Set(now);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  const requestFork = useCallback((turnId: string) => {
    setForkTurnId(turnId);
  }, []);
  const runFork = async (mode: "full" | "focused") => {
    if (!host || !view || !forkTurnId || forking || forkingRef.current) return;
    const turnId = forkTurnId;
    const startedKey = keyNow.current;
    const startedEpoch = ++forkEpochRef.current;
    const forkState = () => ({
      mounted: mountedRef.current,
      focused: screenFocusedRef.current,
      currentKey: keyNow.current,
      startedKey,
      currentEpoch: forkEpochRef.current,
      startedEpoch,
    });
    const ownsOp = () => ownsForkOperation(forkState());
    const stillHere = () => canContinueFork(forkState());
    forkingRef.current = true;
    setForking(true);
    setNote(null);
    try {
      const context = await prepareContinuation(host, workspace, folder, id, turnId);
      if (!stillHere()) return;
      const defaults = taskDefaults(view);
      const prompt =
        mode === "focused"
          ? t("chat.continuation.focused_prompt", {
              path: context.path,
              prompt: context.last_prompt,
              reply: context.last_reply,
            })
          : t("chat.continuation.full_prompt", { path: context.path });
      const nextId = await createTask(host, workspace, {
        folder,
        prompt,
        provider: defaults.provider,
        model: defaults.model,
        agent: view.session.agent ?? null,
        permissionMode: view.session.effective_permission_mode ?? view.session.permission_mode ?? workspaceMode ?? null,
        attachments: [context.path],
        sources: context.sources,
        excludedSources: context.excluded_sources,
      });
      if (!stillHere()) return;
      setForkTurnId(null);
      void reload();
      openTask(host.id, workspace, folder, nextId);
    } catch (error) {
      if (!ownsOp()) return;
      setForkTurnId(null);
      fail(error);
    } finally {
      if (ownsOp()) {
        forkingRef.current = false;
        setForking(false);
      }
    }
  };
  const canWakeToOpen = Boolean(host && host.canAct() === "wakes" && host.power() !== "on");
  const wakeAndOpen = useCallback(async () => {
    if (!host || waking) return;
    const askedKey = keyNow.current;
    setNote(null);
    setWaking(true);
    try {
      await host.wake();
      if (keyNow.current !== askedKey) return;
      await refresh();
      if (keyNow.current === askedKey) void markSeen(host, workspace, id);
    } catch (error) {
      if (keyNow.current === askedKey) fail(error);
    } finally {
      if (mountedRef.current) setWaking(false);
    }
  }, [host, waking, refresh, workspace, id, fail]);
  const retryOpen = useCallback(async () => {
    if (!host || retryingOpen) return;
    const askedKey = keyNow.current;
    setNote(null);
    setRetryingOpen(true);
    try {
      await refresh();
      if (keyNow.current === askedKey) void markSeen(host, workspace, id);
    } catch (error) {
      if (keyNow.current === askedKey) fail(error);
    } finally {
      if (mountedRef.current) setRetryingOpen(false);
    }
  }, [host, retryingOpen, refresh, workspace, id, fail]);

  const cached = cachedNote ? <Text style={[styles.banner, { color: theme.textMuted, backgroundColor: theme.muted }]}>{cachedNote}</Text> : undefined;
  const reachability = taskScreenReachability({
    machinesReady,
    contextReady,
    fleet,
    hasHost: Boolean(host) || resolving.has(params.host) || holdPending,
    hasView: Boolean(view),
    hasError: Boolean(note) && !waking && !retryingOpen,
  });
  const liveWorkRunning = running && [...thread.lines, ...liveLines].some((line) => line.kind === "work" && line.live);
  const showOptimisticUser = shouldShowOptimisticUser(optimisticSend, turns);
  const effectiveRunning = running || Boolean(optimisticSend?.acked);
  const waitingInEngine = engineQueueView(engineQueue, { on: host?.power() === "on", features: host?.features?.() ?? [], asking: questions.length > 0, running: effectiveRunning });
  /** Una orden de la persona sobre la cola del motor, de una en una. Si falla se relee: pudo cumplirse a medias. */
  const onQueue = async (work: (at: QueueTarget) => Promise<void>) => {
    if (!host || queueOnWay.current.has(key)) return;
    queueOnWay.current.add(key);
    setQueueBusy(new Set(queueOnWay.current));
    try {
      if (!(await act(() => work({ host, workspace, folder, session: id })))) void refresh().catch(fail);
    } finally {
      queueOnWay.current.delete(key);
      setQueueBusy(new Set(queueOnWay.current));
    }
  };
  const statusSince = running ? since : optimisticSend?.startedAt ?? null;
  const canFork = Boolean(host && view && !asleep && !effectiveRunning && !waking && !optimisticSend);
  const sessionProvider = view?.session.provider ?? null;
  const liveFooter = (
          <View style={styles.liveFooter}>
            {showOptimisticUser && optimisticSend ? (
              <Bubble
                line={{ key: "pending", kind: "message", role: "user", text: optimisticSend.prompt, images: [], attachments: [...(optimisticSend.attachments ?? [])] }}
                theme={theme}
              />
            ) : null}
            {liveLines.map((line) => (
              <Row key={line.key} line={line} theme={theme} needle={needle} paused={waiting || Boolean(noSpace)} onOpen={openWork} streaming={line.key === "live"} expanded={line.kind === "work" || line.kind === "reasoning" ? reasoning : undefined} fallbackLabel={line.kind === "work" && line.live ? liveFallbackLabel : undefined} onToggleReasoning={toggleReasoning} sessionProvider={sessionProvider} />
            ))}
            {/* Con el disco lleno sale también con texto en curso o una fila de trabajo viva, como en la ventana. */}
            {waiting || ((running || Boolean(optimisticSend)) && ((!streaming && !liveWorkRunning) || Boolean(noSpace))) ? (
              <TurnStatus
                fallbackLabel={running ? liveFallbackLabel : undefined}
                run={running ? lastRun : undefined}
                since={statusSince}
                waiting={waiting}
                noSpace={noSpace}
              />
            ) : null}
            {wakingNote ? <Text style={{ color: theme.textMuted }}>{wakingNote}</Text> : null}
            {asleepNote ? <Text style={{ color: theme.textMuted }}>{asleepNote}</Text> : null}
            {storageLine ? <Text testID={`storage-note-${storageLine.level}`} style={{ color: storageLine.level === "full" ? theme.error : theme.textMuted }}>{storageLine.text}</Text> : null}
          </View>
  );

  return (
    // En la web, al volver de Archivos o del visor el chat entra desde la izquierda.
    <SlideIn enter={false}>
    <KeyboardScreen style={{ backgroundColor: theme.bg }}>
      <ChatScopeContext.Provider value={scope}>
      <Stack.Screen options={{ title: titleOf(key) ?? title, headerShown: false }} />
      <ChatBackdrop background={background} theme={theme} />
      <TaskHeader
        key={`${params.host}/${workspace}/${id}`}
        title={titleOf(key) || title || id}
        hostId={params.host}
        host={host}
        hostOf={hostOf}
        workspace={workspace}
        folder={folder}
        id={id}
        task={taskRow ?? undefined}
        tasks={machineTasks}
        running={effectiveRunning || waking}
        onOpenDrawer={() => setDrawerOpen(true)}
        onChanged={() => { void reload(); }}
        onFinished={() => { void reload(); router.replace("/"); }}
        right={
          <HeaderToolsDial
            testID="task-tools-dial"
            actions={[
              {
                id: "find",
                testID: "chat-find",
                icon: "search",
                label: t("task.tools.find"),
                active: finding !== null,
                onPress: () => setFinding((prev) => (prev === null ? "" : null)),
              },
              {
                id: "subtasks",
                testID: "chat-subtasks",
                icon: "git-fork",
                label: t("task.tools.subtasks", { count: delegated.length }),
                badge: delegated.length,
                onPress: () => setSubtasksOpen(true),
              },
              {
                id: "files",
                testID: "chat-tree",
                icon: "folder",
                label: t("task.tools.files"),
                onPress: () =>
                  router.push({
                    pathname: "/task-files",
                    params: { host: params.host, workspace, folder: params.folder, id },
                  }),
              },
            ]}
          />
        }
      />
      {finding !== null ? (
        <View style={styles.findWrap}>
          <View style={[styles.findBar, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="search" size={14} color={theme.textMuted} />
            <TextInput
              testID="chat-find-input"
              autoFocus
              value={finding}
              onChangeText={setFinding}
              placeholder={t("task.tools.find_placeholder")}
              placeholderTextColor={theme.textMuted}
              autoCorrect={false}
              autoCapitalize="none"
              style={[styles.findInput, { color: theme.text }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("search.clear")}
              onPress={() => setFinding(null)}
              style={styles.findClose}
            >
              <Icon name="x" size={14} color={theme.textMuted} />
            </Pressable>
          </View>
        </View>
      ) : null}
      <View style={styles.thread}>
      {reachability === "missing_host" ? (
        <View testID="task-missing-host" style={styles.recovery}>
          <Text style={[styles.recoveryTitle, { color: theme.text }]}>{t("task.unavailable.title")}</Text>
          <Text style={[styles.recoveryDetail, { color: theme.textMuted }]}>{t("task.unavailable.detail")}</Text>
          <View style={styles.recoveryActions}>
            <Pressable
              testID="task-recovery-home"
              accessibilityRole="button"
              onPress={() => router.replace("/")}
              style={[styles.recoveryPrimary, { backgroundColor: theme.primary }]}
            >
              <Text style={[styles.recoveryPrimaryText, { color: theme.onPrimary }]}>{t("task.unavailable.home")}</Text>
            </Pressable>
            <Pressable
              testID="task-recovery-workspaces"
              accessibilityRole="button"
              onPress={() => router.push("/workspaces")}
              style={[styles.recoverySecondary, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={[styles.recoverySecondaryText, { color: theme.text }]}>{t("chats.choose_workspace_action")}</Text>
            </Pressable>
          </View>
        </View>
      ) : reachability === "error" && note ? (
        <View testID="task-load-error" style={styles.recovery}>
          <StatusNote
            status={note}
            allowRetry={false}
            style={styles.recoveryNote}
            actions={{
              switch_account: () => router.push("/accounts"),
              reauth: () => router.push("/accounts"),
              top_up: () => router.push("/accounts"),
              manage_plan: () => router.push("/accounts"),
            }}
          />
          <View style={styles.recoveryActions}>
            {canWakeToOpen ? (
              <Pressable
                testID="task-recovery-wake"
                accessibilityRole="button"
                disabled={waking}
                onPress={() => void wakeAndOpen()}
                style={[styles.recoveryPrimary, { backgroundColor: theme.primary }]}
              >
                <Text style={[styles.recoveryPrimaryText, { color: theme.onPrimary }]}>{t("task.recovery.wake")}</Text>
              </Pressable>
            ) : (
              <Pressable
                testID="task-recovery-retry"
                accessibilityRole="button"
                disabled={retryingOpen}
                onPress={() => void retryOpen()}
                style={[styles.recoveryPrimary, { backgroundColor: theme.primary }]}
              >
                <Text style={[styles.recoveryPrimaryText, { color: theme.onPrimary }]}>{t("task.history.retry")}</Text>
              </Pressable>
            )}
            <Pressable
              testID="task-recovery-home"
              accessibilityRole="button"
              onPress={() => router.replace("/")}
              style={[styles.recoverySecondary, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Text style={[styles.recoverySecondaryText, { color: theme.text }]}>{t("task.unavailable.home")}</Text>
            </Pressable>
          </View>
        </View>
      ) : reachability === "loading" ? (
        <View testID="task-loading" style={styles.recovery}>
          <ActivityDots active size={18} />
          {wakingNote ? (
            <Text testID="task-loading-note" style={[styles.recoveryDetail, { color: theme.textMuted }]}>
              {wakingNote}
            </Text>
          ) : null}
        </View>
      ) : (
      <FlatList
        ref={list}
        inverted={Platform.OS !== "web"}
        style={Platform.OS === "web" && paintedScope !== webScope ? { opacity: 0 } : undefined}
        data={listed}
        initialNumToRender={TAIL_PAGE_SIZE}
        keyExtractor={(line) => line.key}
        contentContainerStyle={styles.list}
        onContentSizeChange={onContentSize}
        onScroll={onScroll}
        scrollEventThrottle={16}
        // Lo que cambia de alto por encima de lo que se lee (una imagen que carga, pasos que se abren) no lo mueve.
        maintainVisibleContentPosition={Platform.OS === "web" ? { minIndexForVisible: 0 } : { minIndexForVisible: 0, autoscrollToTopThreshold: MARGIN }}
        renderItem={({ item }) => {
          const isExpandable = item.kind === "work" || item.kind === "reasoning";
          const continueTurnId = canFork ? continueTurn.byKey.get(item.key) : undefined;
          const row = <Row line={item} ofCredits={creditsFailures.has(item.key)} theme={theme} needle={needle} paused={waiting} onOpen={openWork} onQuickReply={item.key === lastAgent && !effectiveRunning && !asleep ? quickReply : undefined} onRetry={retryable && item.key === retryable.key && !effectiveRunning && !asleep && !waking ? () => retry(retryable.prompt) : undefined} onContinueNewTask={continueTurnId ? () => requestFork(continueTurnId) : undefined} expanded={isExpandable ? reasoning : undefined} fallbackLabel={item.kind === "work" && item.live ? liveFallbackLabel : undefined} onToggleReasoning={toggleReasoning} sessionProvider={sessionProvider} canFork={canFork} forking={forking} onFork={requestFork} />;
          return Platform.OS === "web" ? <View nativeID={`chat-row:${encodeURIComponent(webScope)}:${item.key}`}>{row}</View> : row;
        }}
        onEndReached={Platform.OS === "web" || needle ? undefined : () => void askOlder()}
        onEndReachedThreshold={0.5}
        ListFooterComponent={Platform.OS === "web" ? liveFooter : <>{cached}{olderRow}</>}
        ListHeaderComponent={Platform.OS === "web" ? <>{cached}{olderRow}</> : liveFooter}
      />
      )}
      {jump.shown || recentGap ? (
        <Pressable
          onPress={toEnd}
          accessibilityRole="button"
          testID="to-bottom"
          style={[styles.toBottom, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={{ color: theme.text, fontSize: TEXT.ui, fontWeight: "500" }}>
            {recentGap ? t("task.history.latest") : newReplies > 0 ? w("chat.thread.new_messages", { count: newReplies }) : w("chat.thread.to_bottom")}
          </Text>
          <Icon name="arrow-down" size={14} color={theme.text} />
        </Pressable>
      ) : null}
      </View>
      {approvals.approvals.length ? (
        <ScrollView style={styles.pending} contentContainerStyle={styles.footer}>
          {approvals.approvals.map((approval) => <ApprovalCard key={approval.approval_id} approval={approval} now={approvals.now} quiet={running || approvals.told.has(approval.approval_id)} untold={approvals.untold.has(approval.approval_id) && !approvals.told.has(approval.approval_id)} onDecide={approvals.decide} />)}
        </ScrollView>
      ) : null}
      {permissions.length ? (
        <ScrollView style={styles.pending} contentContainerStyle={styles.footer}>
          {permissions.map((p) => (
            <PermissionCard key={p.request_id} permission={p} disabled={asleep} busy={deciding.has(p.request_id)} onDecide={(allow) => decide(p, allow)} />
          ))}
        </ScrollView>
      ) : null}
      {questions.length ? (
        <View style={{ display: questionsCollapsed ? "none" : "flex", maxHeight: "55%" }}>
          <ScrollView style={{ paddingHorizontal: 12, paddingBottom: 8 }} contentContainerStyle={styles.footer} keyboardShouldPersistTaps="handled">
            {questions.map((q) => (
              <QuestionCard key={q.turn} pending={q} theme={theme} disabled={asleep || waking} onCollapse={() => setQuestionsCollapsed(true)} onAnswer={(c, f) => answer(q, c, f)} />
            ))}
          </ScrollView>
        </View>
      ) : null}
      {questions.length && questionsCollapsed ? (
        <Pressable accessibilityRole="button" onPress={() => setQuestionsCollapsed(false)} style={[styles.questionRestore, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={{ color: theme.text, fontSize: TEXT.ui }}>{t("task.questions_show")}</Text>
          <Icon name="chevron-right" size={16} color={theme.text} />
        </Pressable>
      ) : null}
      <View style={{ display: questions.length && !questionsCollapsed ? "none" : "flex" }}>
      {note && reachability === "ready" ? (
        <View style={{ paddingHorizontal: 16, paddingBottom: 6 }}>
          <StatusNote
            status={note}
            allowRetry={!waking}
            actionLabels={
              note.code === "chat.resume.home_changed" || note.code === "chat.resume.missing"
                ? { new_task: w("chat.resume.continue_new_task") }
                : undefined
            }
            actions={{
              retry: () => {
                setNote(null);
                void refresh().catch(fail);
              },
              new_task:
                canFork && continueTurn.lastAgentTurnId
                  ? () => {
                      const turnId = continueTurn.lastAgentTurnId;
                      if (turnId) requestFork(turnId);
                    }
                  : undefined,
              switch_account: () => router.push("/accounts"),
              reauth: () => router.push("/accounts"),
              top_up: () => router.push("/accounts"),
              manage_plan: () => router.push("/accounts"),
            }}
          />
        </View>
      ) : null}
      <Composer
        key={transferKey}
        host={host}
        workspace={workspace}
        folder={folder}
        session={id}
        providers={snapshot?.providers[params.host] ?? []}
        provider={taskProvider}
        model={view ? taskDefaults(view).model : null}
        permissionMode={workspaceMode}
        savedPermissionMode={savedMode}
        canHandoff={handover.allowed}
        handoffBlocked={handover.reason}
        pendingProvider={pendingHandover?.to ?? null}
        onPendingProvider={(provider) => setPendingHandover(provider ? { to: provider, from: taskProvider, task: transferKey } : null)}
        running={effectiveRunning}
        disabled={asleep || waking || (!view && host?.canAct() !== "wakes")}
        placeholder={w("chat.composer.placeholder.next")}
        onSubmit={submit}
        onInject={inject}
        onStop={stop}
        onModeChange={changeMode}
        queueKey={queueKey}
        engineQueue={{
          queue: waitingInEngine,
          busy: queueBusy.has(key) || asleep || waking,
          blocked: effectiveRunning,
          onSend: () => void onQueue((at) => releaseQueue(at, engineQueue, view, effectiveRunning)),
          onResend: (item) => void onQueue((at) => resendQueued(at, item.id, Boolean(view?.session.subagent))),
          onRemove: host?.power() === "on" ? (item) => void onQueue((at) => dropQueued(at, item.id)) : undefined,
        }}
        steerRefused={!canSteer(params.host, view?.session.provider ?? taskRow?.provider, steerMemory)}
        onStopAndSend={waiting || questions.length ? undefined : stop}
        choice={choice}
        onModelChoice={saveModel}
        onAccounts={() => router.push("/accounts")}
      />
      </View>
      <TaskSubtasksSheet
        visible={subtasksOpen}
        subtasks={delegated}
        marks={marks}
        folders={snapshot?.folders ?? []}
        machineLabelOf={(hostId) => hosts.find((h) => h.id === hostId)?.label ?? hostId}
        onClose={() => setSubtasksOpen(false)}
      />
      <Sheet
        visible={forkTurnId !== null}
        title={t("chat.continuation.title")}
        onClose={() => !forking && setForkTurnId(null)}
      >
        <View testID="fork-sheet">
          <Text style={[styles.forkDesc, { color: theme.textMuted }]}>
            {t("chat.continuation.description")}
          </Text>
          <SheetOption
            testID="fork-full"
            icon="git-fork"
            label={t("chat.continuation.full")}
            disabled={forking}
            onPress={() => void runFork("full")}
          />
          <SheetOption
            testID="fork-focused"
            icon="git-fork"
            label={t("chat.continuation.focused")}
            disabled={forking}
            onPress={() => void runFork("focused")}
          />
        </View>
      </Sheet>
      <MobileDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeTaskId={id}
        activeProjectId={owningProject?.id ?? null}
        onNewTask={() => router.replace("/")}
        onNewTaskInProject={(proj) =>
          router.replace({ pathname: "/", params: { folder: proj.id, host: proj.host } })
        }
      />
      </ChatScopeContext.Provider>
    </KeyboardScreen>
    </SlideIn>
  );
}

type Backdrop = ChatBackdropView & { token: string | null };

/** La imagen del workspace con su velo; un patrón del escritorio queda en el fondo liso del tema. */
function ChatBackdrop({ background, theme }: { background: Backdrop | null; theme: Theme }) {
  const source =
    background?.remote && background.token
      ? { uri: background.remote, headers: { Authorization: `Bearer ${background.token}` } }
      : background?.image
        ? { uri: background.image }
        : null;
  if (!background || !source) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image source={source} style={StyleSheet.absoluteFill} resizeMode="cover" />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.surface, opacity: background.veil.chat ?? DEFAULT_CHAT_VEIL }]} />
    </View>
  );
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const EMPTY_EXPANDED: ReadonlySet<string> = new Set();

/** Una línea solo se repinta si cambia: `linesOf` le deja el mismo objeto a la que no cambió. */
const Row = memo(function Row({ line, ofCredits, theme, needle, paused, onOpen, streaming, onQuickReply, onRetry, onContinueNewTask, expanded, fallbackLabel, onToggleReasoning, sessionProvider, canFork, forking, onFork }: { line: ChatLine; ofCredits?: boolean; theme: Theme; needle: string; paused: boolean; onOpen: (line: WorkLine, at: number, find: string | null) => void; streaming?: boolean; onQuickReply?: (prompt: string) => Promise<boolean>; onRetry?: () => void; onContinueNewTask?: () => void; expanded?: ReadonlySet<string>; fallbackLabel?: string; onToggleReasoning: (key: string) => void; sessionProvider?: string | null; canFork?: boolean; forking?: boolean; onFork?: (turnId: string) => void }) {
  if (line.kind === "reasoning") return <ReasoningRow line={line} open={Boolean(expanded?.has(line.key))} onToggle={onToggleReasoning} />;
  if (line.kind === "work") return <WorkGroup line={line} needle={needle} paused={paused} onOpen={onOpen} expanded={expanded ?? EMPTY_EXPANDED} onToggle={onToggleReasoning} fallbackLabel={fallbackLabel} />;
  if (line.kind === "progress")
    return (
      <View style={styles.progress}>
        <Text selectable style={{ color: theme.textMuted, fontSize: TEXT.body, lineHeight: 20 }}>
          {line.text}
        </Text>
      </View>
    );
  if (line.kind === "shell") return <ShellRun command={line.command} output={line.output} exitCode={line.exitCode} theme={theme} />;
  if (line.kind === "message" && line.role === "system" && line.meta === "provider_handover") return <HandoverRow line={line} theme={theme} />;
  if (line.kind === "message" && line.role === "system" && (line.meta === "fallo" || line.meta === "interrupted" || line.meta === "cupo" || line.fallo || line.status_class)) return <FailureNotice line={line} ofCredits={ofCredits} onRetry={onRetry} onContinueNewTask={onContinueNewTask} />;
  return <Bubble line={line} theme={theme} streaming={streaming} onQuickReply={onQuickReply} sessionProvider={sessionProvider} canFork={canFork} forking={forking} onFork={onFork} />;
});

/** El aviso `system` con `meta: "provider_handover"` del motor: un separador, no un globo. */
function HandoverRow({ line, theme }: { line: Extract<Line, { kind: "message" }>; theme: Theme }) {
  return (
    <View accessibilityRole="text" style={styles.notice} testID="provider-handover">
      <View style={[styles.noticeRule, { backgroundColor: theme.border }]} />
      <Text selectable style={{ color: theme.textMuted, fontSize: TEXT.label, lineHeight: 17, flexShrink: 1, textAlign: "center" }}>
        {line.text}
      </Text>
      <View style={[styles.noticeRest, { backgroundColor: theme.border }]} />
    </View>
  );
}

/** La fila del estado en el hilo móvil: delega tono, icono, `role`, acciones y detalle en `StatusNote`. */
function FailureNotice({ line, ofCredits, onRetry, onContinueNewTask }: { line: Extract<Line, { kind: "message" }>; ofCredits?: boolean; onRetry?: () => void; onContinueNewTask?: () => void }) {
  const activeLang: "es" | "en" = lang === "en" ? "en" : "es";
  const plain = failureStatus(line, { lang: activeLang });
  // La causa y la salida las dice el aviso de encima del cuadro (`CreditsNotice`); la fila no afirma que falte saldo.
  const status = plain && ofCredits ? creditsRejection(plain, null) : plain;
  const sentence = ofCredits ? w("chat.credits_notice.rejected") : (failureSentence(line, sayPhrase, Date.now(), activeLang) ?? line.text);
  if (!status || !sentence) return null;
  const openAccounts = () => router.push("/accounts");
  const isResume = status.code === "chat.resume.home_changed" || status.code === "chat.resume.missing";
  return (
    <StatusNote
      variant="row"
      status={status}
      text={sentence}
      allowRetry={Boolean(onRetry)}
      actionLabels={isResume ? { new_task: w("chat.resume.continue_new_task") } : undefined}
      actions={{
        retry: onRetry,
        new_task: onContinueNewTask,
        switch_account: openAccounts,
        reauth: openAccounts,
        top_up: openAccounts,
        manage_plan: openAccounts,
      }}
    />
  );
}

function Bubble({ line, theme, streaming, onQuickReply, sessionProvider, canFork, forking, onFork }: { line: Extract<Line, { kind: "message" }>; theme: Theme; streaming?: boolean; onQuickReply?: (prompt: string) => Promise<boolean>; sessionProvider?: string | null; canFork?: boolean; forking?: boolean; onFork?: (turnId: string) => void }) {
  const from = line.from ?? null;
  const mine = line.role === "user" && !from;
  const system = line.role === "system";
  const shell = line.role === "shell";
  if (!line.text && !line.images.length && !line.attachments.length && !line.refs?.length) return null;
  // Como en la ventana: lo de la persona va en globo; la respuesta del agente, sin globo y a todo el ancho.
  const agent = line.role !== "user" && !system && !shell;
  const showFooter = !streaming && !system && !shell && line.key !== "pending";
  const bubble = (
    <View
      style={
        agent
          ? styles.reply
          : [
              styles.bubble,
              from
                ? [styles.incoming, { backgroundColor: theme.incomingBubble }]
                : mine
                  ? [styles.userBubbleInner, { backgroundColor: theme.userBubble, borderColor: theme.border }]
                  : { alignSelf: "stretch", backgroundColor: theme.surface, borderColor: theme.border },
              system ? { backgroundColor: theme.muted } : null,
            ]
      }
    >
      {line.attachments.length ? <Attachments paths={line.attachments} /> : null}
      {/* Lo que escribe la persona y la salida de un `!` van tal cual; lo del agente, con su markdown. */}
      {line.text && (line.role === "user" || system || shell) ? (
        <Text selectable style={{ color: system ? theme.textMuted : theme.text, fontSize: shell ? TEXT.ui : TEXT.lead, lineHeight: 21, fontFamily: shell ? MONO : undefined }}>
          {line.mcpNotice ? mcpNoticeText(line.mcpNotice, t(line.mcpNotice.notice)) : line.text}
        </Text>
      ) : line.text || line.images.length ? (
        <MessageBody text={line.text} streaming={streaming} images={line.images} onQuickReply={onQuickReply} />
      ) : null}
      {line.refs?.map((reference) => <HistoryDetail key={`${reference.turn}${reference.pointer}`} reference={reference} turnId={line.turnId} />)}
      {agent && showFooter ? (
        <MessageFooter
          role="agent"
          text={line.text}
          at={line.at}
          turnId={line.turnId}
          authorProvider={line.authorProvider}
          sessionProvider={sessionProvider}
          vendor={line.provider}
          model={line.model}
          canFork={canFork}
          forking={forking}
          onFork={onFork}
        />
      ) : null}
    </View>
  );
  if (mine) {
    return (
      <View style={styles.userColumn}>
        {bubble}
        {showFooter ? <MessageFooter role="user" text={line.text} at={line.at} /> : null}
      </View>
    );
  }
  if (!from) return bubble;
  // El input de un encargado u otra tarea va a la izquierda, con su cara y su firma encima del globo.
  const signature = [from.agent, from.task].filter(Boolean).join(" · ");
  return (
    <View style={styles.incomingRow} testID="incoming-message">
      <View style={styles.incomingFace}>
        {from.agent ? (
          <AgentAvatar name={from.agent} size={28} />
        ) : (
          <View style={[styles.taskFace, { backgroundColor: theme.muted, borderColor: theme.border }]}>
            <BrandMark id={from.provider} size={16} color={theme.text} />
          </View>
        )}
      </View>
      <View style={styles.incomingColumn}>
        <Text numberOfLines={1} style={[styles.signature, { color: theme.textMuted }]}>
          {signature}
        </Text>
        {bubble}
        {showFooter ? <MessageFooter role="user" incoming text={line.text} at={line.at} /> : null}
      </View>
    </View>
  );
}

/** Un `!` de la persona: el comando y lo que imprimió, como en la ventana. */
function ShellRun({ command, output, exitCode, theme }: { command: string; output: string; exitCode: number | null; theme: Theme }) {
  const failed = exitCode !== null && exitCode !== 0;
  return (
    <View style={[styles.bubble, { alignSelf: "stretch", backgroundColor: theme.surface, borderColor: theme.border }]}>
      <Text selectable style={{ color: theme.text, fontFamily: MONO, fontSize: TEXT.ui }}>
        {`$ ${command}`}
      </Text>
      {output ? (
        <ScrollView horizontal style={{ marginTop: 6 }}>
          <Text selectable style={{ color: failed ? theme.error : theme.textMuted, fontFamily: MONO, fontSize: TEXT.label, lineHeight: 17 }}>
            {output.trimEnd()}
          </Text>
        </ScrollView>
      ) : null}
    </View>
  );
}

function QuestionCard({
  pending,
  theme,
  disabled,
  onAnswer,
  onCollapse,
}: {
  pending: PendingQuestion;
  theme: Theme;
  disabled: boolean;
  onAnswer: (chosen: Record<string, string[]>, free: Record<string, string>) => void;
  onCollapse: () => void;
}) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [free, setFree] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const current = pending.questions[Math.min(page, pending.questions.length - 1)];
  const answered = (q: Question) => Boolean(chosen[q.id]?.length || free[q.id]?.trim());
  const advance = () => {
    const next = pending.questions.findIndex((q, i) => i > page && !answered(q));
    const missing = pending.questions.findIndex((q) => !answered(q));
    if (next >= 0) setPage(next);
    else if (missing >= 0) setPage(missing);
    else onAnswer(chosen, free);
  };
  const toggle = (q: Question, value: string) =>
    setChosen((old) => {
      const current = old[q.id] ?? [];
      const next = current.includes(value) ? current.filter((v) => v !== value) : q.multiple ? [...current, value] : [value];
      return { ...old, [q.id]: next };
    });
  return (
    <View style={[styles.card, { borderColor: theme.info, backgroundColor: theme.surface }]} testID="question">
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("task.question")}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t("task.questions_collapse")} hitSlop={8} onPress={onCollapse}>
          <Icon name="minimize-2" size={18} color={theme.textMuted} />
        </Pressable>
      </View>
      {[current].filter(Boolean).map((q) => (
        <View key={q.id} style={{ gap: 6 }}>
          <Text style={{ color: theme.text, fontWeight: "600" }}>{q.question}</Text>
          {q.options.map((o) => {
            const on = chosen[q.id]?.includes(o.value);
            return (
              <Pressable
                key={o.value}
                onPress={() => toggle(q, o.value)}
                style={[styles.option, { borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.userBubble : theme.surface }]}
              >
                <Text style={{ color: theme.text }}>{o.label}</Text>
                {o.detail ? <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{o.detail}</Text> : null}
              </Pressable>
            );
          })}
          {q.free_text ? (
            <TextInput
              style={[styles.input, { color: theme.text, backgroundColor: theme.muted }]}
              placeholder={t("task.free_text")}
              placeholderTextColor={theme.textMuted}
              value={free[q.id] ?? ""}
              onChangeText={(text) => setFree((old) => ({ ...old, [q.id]: text }))}
            />
          ) : null}
        </View>
      ))}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        {pending.questions.length > 1 ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t("task.questions_previous")} disabled={page === 0} onPress={() => setPage(page - 1)}><Icon name="chevron-left" size={20} color={theme.text} /></Pressable>
            <Text style={{ color: theme.textMuted }}>{page + 1} / {pending.questions.length}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("task.questions_next")} disabled={page >= pending.questions.length - 1} onPress={() => setPage(page + 1)}><Icon name="chevron-right" size={20} color={theme.text} /></Pressable>
          </View>
        ) : <View />}
        <SendButton testID="answer-question" disabled={disabled || !current || !answered(current)} label={page < pending.questions.length - 1 ? t("task.questions_next_label") : t("task.answer")} onPress={advance} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  findWrap: { paddingHorizontal: 16, paddingBottom: 8 },
  findBar: { flexDirection: "row", alignItems: "center", gap: 8, height: 38, borderRadius: RADIUS.lg, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 12 },
  findInput: { flex: 1, fontSize: TEXT.lead, minWidth: 0, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null) },
  findClose: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  banner: { padding: 8, borderRadius: RADIUS.lg, fontSize: TEXT.ui },
  thread: { flex: 1 },
  delegated: { marginHorizontal: 12, marginTop: 8, paddingHorizontal: 10, paddingVertical: 4, borderRadius: RADIUS.lg, borderWidth: StyleSheet.hairlineWidth },
  delegatedRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6 },
  // En nativo (`inverted={true}`), `flex-end` queda visualmente arriba; en web (`inverted={false}`), `flex-start` empieza arriba.
  list: { flexGrow: 1, justifyContent: Platform.OS === "web" ? "flex-start" : "flex-end", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 20, gap: 20 },
  // Como el del escritorio: una píldora centrada por encima del borde de abajo del hilo.
  toBottom: {
    position: "absolute",
    bottom: 12,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 7,
    borderRadius: RADIUS_FULL,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: SHADOW_COLOR,
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  questionRestore: { marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: RADIUS.lg, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  footer: { gap: 10 },
  liveFooter: { gap: 18 },
  olderRow: { alignItems: "center", gap: 4, paddingVertical: 6 },
  pending: { flexGrow: 0, maxHeight: "55%", paddingHorizontal: 12, paddingBottom: 8 },
  bubble: { maxWidth: "92%", borderRadius: RADIUS.lg, paddingHorizontal: 14, paddingVertical: 10, borderWidth: StyleSheet.hairlineWidth },
  userColumn: { alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "92%" },
  userBubbleInner: { maxWidth: "100%" },
  forkDesc: { fontSize: TEXT.ui, lineHeight: 19, paddingHorizontal: 18, paddingBottom: 8 },
  incoming: { alignSelf: "flex-start", maxWidth: "100%", borderColor: "transparent", shadowColor: SHADOW_COLOR, shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  incomingRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, maxWidth: "88%", alignSelf: "flex-start" },
  incomingFace: { paddingBottom: 2 },
  incomingColumn: { flexShrink: 1, gap: 3 },
  taskFace: { width: 28, height: 28, borderRadius: RADIUS_FULL, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth },
  signature: { fontSize: TEXT.label, fontWeight: "600", paddingLeft: 2 },
  reply: { alignSelf: "stretch", paddingHorizontal: 4, paddingVertical: 2 },
  progress: { alignSelf: "stretch", paddingHorizontal: 4 },
  notice: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  noticeRule: { width: 24, height: StyleSheet.hairlineWidth },
  noticeRest: { flex: 1, height: StyleSheet.hairlineWidth },
  card: { borderWidth: 1, borderRadius: RADIUS.lg, padding: 12, gap: 10 },
  option: { borderWidth: 1, borderRadius: RADIUS.lg, padding: 10 },
  input: { flex: 1, borderRadius: RADIUS.lg, paddingHorizontal: 12, paddingVertical: 8, fontSize: TEXT.lead, maxHeight: 140 },
  recovery: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 28, gap: 10 },
  recoveryNote: { maxWidth: 320, alignItems: "center" },
  recoveryTitle: { fontSize: 18, fontWeight: "600", textAlign: "center" },
  recoveryDetail: { fontSize: TEXT.ui, lineHeight: 20, textAlign: "center", maxWidth: 300 },
  recoveryActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10, marginTop: 8 },
  recoveryPrimary: { borderRadius: RADIUS.lg, paddingHorizontal: 16, paddingVertical: 10 },
  recoveryPrimaryText: { fontSize: TEXT.ui, fontWeight: "600" },
  recoverySecondary: { borderRadius: RADIUS.lg, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 10 },
  recoverySecondaryText: { fontSize: TEXT.ui, fontWeight: "500" },
});
