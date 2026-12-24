import { batch, createMemo, createSignal, type Setter, untrack } from "solid-js";
import { anexarDeltas, anexarRazonamientos, type ChatEvent, mensajesDelHilo, type Session, type TranscriptOrigin, transcripcion } from "../model/transcript.ts";
import type { HandoverState } from "../model/handover.ts";
import { HistoryPager, hasOlder, hasRecentGap, type OlderState } from "../model/history.ts";
import { lotesDeDeltas, type FrameChunk } from "../model/deltaFrames.ts";
import type { Msg } from "../screens/Chat.tsx";
import { vivoTrasLeer } from "../model/threadOrder.ts";
import { type ActivityTurnBinding, createActivityProjection, type TurnOutcome } from "../model/activity.ts";
import { createAssistantHistory, idsDeTurnos } from "../model/assistant-history.ts";
import { createOptimisticHistory, hasUnsettledPrefix, type OptimisticHistoryState } from "../model/optimistic-history.ts";
import { type TranscriptMetadata, transcriptEvent } from "../model/transcript-events.ts";
import { markAnswered } from "../model/answerEnds.ts";
import { sealLiveIntoBase } from "../model/turnSeal.ts";
import { MAX_CACHED_HIDDEN } from "../model/threadLru.ts";
import { createThreadCache } from "./thread-cache.ts";

/** Qué demora un envío: `router` espera el pase del Router IA gratis, con la máquina ya encendida. */
export type MachineWait = { machine: string; phase: "waking" | "connecting" | "router" };
export type MachineReadinessRow = { id: string; local?: boolean; on?: boolean; connection?: string };

/** Una máquina anunciada como `online` por el relay deja atrás «Encendiendo…» sin esperar a que resuelva `send_message`. */
export function isMachineReadyForWait(machineId: string, rows: readonly MachineReadinessRow[]): boolean {
  const row = rows.find((m) => m.id === machineId);
  return Boolean(row && (row.local || (row.on && row.connection !== "unknown")));
}

/** Si la espera ya terminó porque su máquina está lista; la del pase la retira quien envía. */
export const waitEnded = (wait: MachineWait, rows: readonly MachineReadinessRow[]) => wait.phase !== "router" && isMachineReadyForWait(wait.machine, rows);

type Options = { headers: Record<string, string> };
type Invoke = <T>(command: string, args?: Record<string, unknown>, options?: Options) => Promise<T>;
/** Owns painted conversation state and history; lifecycle and sending consume semantic facts. */
export function createThreadsCore(deps: {
  scope: { workspace: () => string | null; generation: () => number; paged: () => boolean };
  activeSession: () => string | null;
  project: () => string;
  invoke: Invoke;
  route: (id: string) => Options | undefined;
  liveThreads: () => ReadonlySet<string>;
  /** Threads shown outside the open tab (split cells, delegated subtasks, pending permissions): never released. */
  protectedSessions?: () => Iterable<string>;
  /** Hidden threads kept painted; `MAX_CACHED_HIDDEN` by default. */
  cacheCapacity?: number;
}) {
  const { invoke: rpc } = deps;
  let disposed = false;
  const activity = createActivityProjection();
  const assistantHistory = createAssistantHistory(deps.scope);
  const [activityRevision, setActivityRevision] = createSignal(0);
  const activityChanged = () => setActivityRevision(value => value + 1);
  const route = (id: string) => {
    const options = deps.route(id), workspace = deps.scope.workspace();
    return { ...options, headers: { ...options?.headers, ...(workspace ? { "x-danil-workspace": workspace } : {}) } };
  };
  type Hilo = OptimisticHistoryState & { base: Msg[]; vivo: Msg[]; guardados?: ReadonlySet<string> };
  const SIN_HILO: Hilo = { base: [], vivo: [] };
  const workspaceThreads = new Map<string, Record<string, Hilo>>();
  const [hilos, setHilos] = createSignal<Record<string, Hilo>>({});
  const hiloAbierto = createMemo(() => hilos()[(deps.activeSession() ?? "")]);
  const msgs = createMemo<Msg[]>(() => {
    const h = hiloAbierto();
    return h ? mensajesDelHilo(h) : [];
  });
  const [cargandoHilo, setCargandoHilo] = createSignal<string | null>(null);
  const escribirVivo = (session: string, fn: (vivo: Msg[]) => Msg[], workspace = deps.scope.workspace()) => {
    if (disposed) return;
    if (workspace && workspace !== deps.scope.workspace()) {
      const threads = workspaceThreads.get(workspace) ?? {};
      const thread = threads[session] ?? SIN_HILO;
      const next = fn(thread.vivo);
      activity.observe(workspace, session, thread.vivo, next);
      workspaceThreads.set(workspace, { ...threads, [session]: { ...thread, vivo: next } });
      return;
    }
    setHilos((hs) => {
      const h = hs[session] ?? SIN_HILO;
      const next = fn(h.vivo);
      activity.observe(workspace, session, h.vivo, next);
      return { ...hs, [session]: { ...h, vivo: next } };
    });
  };
  const aplicarLote = (mensajes: Msg[], chunks: FrameChunk[], afters: (() => void)[]): Msg[] => {
    let current = mensajes;
    let pendingDeltas: Extract<FrameChunk, { kind: "delta" }>[] = [];
    let pendingReasoning: Extract<FrameChunk, { kind: "reasoning" }>[] = [];
    const flushPending = () => {
      if (pendingDeltas.length) { current = anexarDeltas(current, pendingDeltas); pendingDeltas = []; }
      if (pendingReasoning.length) { current = anexarRazonamientos(current, pendingReasoning); pendingReasoning = []; }
    };
    for (const chunk of chunks) {
      if (chunk.kind === "delta") { if (pendingReasoning.length) flushPending(); pendingDeltas.push(chunk); }
      else if (chunk.kind === "reasoning") { if (pendingDeltas.length) flushPending(); pendingReasoning.push(chunk); }
      else { flushPending(); current = chunk.apply(current); if (chunk.after) afters.push(chunk.after); }
    }
    flushPending();
    return current;
  };
  const deltasPorCuadro = lotesDeDeltas<FrameChunk>(
    (session, workspace, chunks) => { const afters: (() => void)[] = []; escribirVivo(session, (m) => aplicarLote(m, chunks, afters), workspace); for (const fn of afters) fn(); },
    undefined,
    batch,
    (session, workspace) => session === untrack(deps.activeSession) && (workspace ?? null) === untrack(deps.scope.workspace),
  );
  const anexar = (session: string, fn: (vivo: Msg[]) => Msg[], workspace = deps.scope.workspace()) => {
    if (disposed) return;
    batch(() => {
      deltasPorCuadro.vaciarUno(session, workspace ?? undefined);
      escribirVivo(session, fn, workspace);
    });
  };
  const asentar = (session: string, fn: (base: Msg[]) => Msg[]) => {
    if (disposed) return;
    batch(() => {
      deltasPorCuadro.vaciarUno(session, deps.scope.workspace() ?? undefined);
      setHilos((hs) => {
        const h = hs[session] ?? SIN_HILO;
        const next = fn(h.base);
        activity.observe(deps.scope.workspace(), session, h.base, next);
        return { ...hs, [session]: { ...h, base: next } };
      });
    });
  };
  const optimisticHistory = createOptimisticHistory<Hilo>({
    current: () => untrack(hilos), disposed: () => disposed, generation: deps.scope.generation, writeBase: asentar, writeLive: anexar,
    update: setHilos, settle: (fn) => {
      setHilos(fn);
      for (const [workspace, threads] of workspaceThreads) workspaceThreads.set(workspace, fn(threads));
    },
  });
  const { appendOptimistic, acknowledgeOptimistic, reviseOptimistic, rejectOptimistic } = optimisticHistory;
  type IdsDeTurnos = ReadonlySet<string>;
  const releer = (session: string, leida: Msg[], vaciarVivo: boolean, antepuesta = false, guardados?: IdsDeTurnos, cola?: IdsDeTurnos, readRevision?: number) => {
    if (disposed) return;
    deltasPorCuadro.vaciarUno(session, deps.scope.workspace() ?? undefined);
    setHilos((hs) => {
      const previo = hs[session];
      const vivoPrevio = previo?.vivo ?? [];
      const ataduras = new Map(
        [...(previo?.base ?? []), ...vivoPrevio]
          .filter((m) => m.turno && m.questionRequestId)
          .map((m) => [m.turno as string, m.questionRequestId]),
      );
      const persistidos = new Set([
        ...leida.map((m) => m.turno).filter((t): t is string => !!t),
        ...(cola ?? []),
      ]);
      const atada =
        ataduras.size === 0
          ? leida
          : leida.map((m) =>
              m.turno && ataduras.has(m.turno)
                ? { ...m, questionRequestId: ataduras.get(m.turno) }
                : m,
            );
      const sellada = vaciarVivo && !antepuesta && vivoPrevio.length > 0
        ? sealLiveIntoBase(previo?.base ?? [], vivoPrevio, atada)
        : atada;
      const { base, optimistic, readRevision: appliedRevision } = optimisticHistory.reconcile(previo, sellada, persistidos, antepuesta, readRevision);
      activity.reconcile(deps.scope.workspace(), session, previo?.base ?? [], base, vaciarVivo, antepuesta);
      const pending = new Set(optimistic.map(entry => entry.row));
      const accepted = new Set(previo?.optimistic?.filter(entry => !pending.has(entry.row)).map(entry => entry.row));
      const vivo = vivoTrasLeer(vivoPrevio, message => pending.has(message) || (!vaciarVivo && !accepted.has(message)),
        message => !pending.has(message) && !!message.turno && persistidos.has(message.turno));
      const mismoVivo = vivo.length === vivoPrevio.length;
      const tramos = guardados ?? previo?.guardados;
      if (previo && base === previo.base && mismoVivo && tramos === previo.guardados && optimistic.length === (previo.optimistic?.length ?? 0) && readRevision === undefined) return hs;
      return { ...hs, [session]: { base, vivo: mismoVivo ? vivoPrevio : vivo, guardados: tramos, optimistic, readRevision: appliedRevision } };
    });
  };
  const [origenes, setOrigenes] = createSignal<Readonly<Record<string, TranscriptOrigin | null>>>({});
  const [apagadas, setApagadas] = createSignal<Readonly<Record<string, string>>>({});
  const [machineWaits, setMachineWaits] = createSignal<Readonly<Record<string, MachineWait>>>({});
  const [traspasos, setTraspasos] = createSignal<Readonly<Record<string, HandoverState>>>({});
  const anotar = <T,>(set: Setter<Readonly<Record<string, T>>>, id: string, value: T | null) =>
    set((all) => {
      if ((all[id] ?? null) === value) return all;
      const { [id]: _, ...resto } = all;
      return value === null ? resto : { ...resto, [id]: value };
    });
  const historias = new Map<string, HistoryPager<Session["turns"][number]>>();
  const proyectosDeHistoria = new Map<string, string>();
  const leyendoLejos = new Set<string>();
  const [conAntiguos, setConAntiguos] = createSignal<Readonly<Record<string, boolean>>>({});
  const [conRecientes, setConRecientes] = createSignal<Readonly<Record<string, boolean>>>({});
  const [estadoAntiguos, setEstadoAntiguos] = createSignal<Readonly<Record<string, OlderState>>>({});
  const marcarAntiguos = (id: string, pager: HistoryPager<unknown>) => {
    const loaded = pager.loaded;
    if (loaded) {
      setConAntiguos((all) => (!!all[id] === hasOlder(loaded) ? all : { ...all, [id]: hasOlder(loaded) }));
      const recent = hasRecentGap(loaded);
      setConRecientes(all => !!all[id] === recent ? all : { ...all, [id]: recent });
    }
    setEstadoAntiguos(all => (all[id] ?? "idle") === pager.older ? all : { ...all, [id]: pager.older });
  };
  const [colaSuelta, setColaSuelta] = createSignal<Readonly<Record<string, Msg[]>>>({});
  const cache = createThreadCache({ capacity: deps.cacheCapacity ?? MAX_CACHED_HIDDEN, workspace: deps.scope.workspace, active: deps.activeSession,
    protectedSessions: deps.protectedSessions, live: deps.liveThreads, loading: cargandoHilo, reading: leyendoLejos, threads: hilos, setThreads: setHilos, saved: workspaceThreads,
    tail: colaSuelta, setTail: setColaSuelta, pagers: historias, projects: proyectosDeHistoria, dropAssistant: assistantHistory.drop, flush: () => deltasPorCuadro.vaciar(),
    dropFlags: id => batch(() => { anotar(setConAntiguos, id, null); anotar(setConRecientes, id, null); anotar(setEstadoAntiguos, id, null); }) });
  const historiaDe = (id: string) => {
    const hay = historias.get(id);
    if (hay) return hay;
    const pager: HistoryPager<Session["turns"][number]> = new HistoryPager({
      read: (before) => optimisticHistory.readPage(pager, before,
        () => leerTarea(proyectosDeHistoria.get(id) ?? deps.project(), id, before)),
      onChange: () => marcarAntiguos(id, pager),
    });
    historias.set(id, pager);
    return pager;
  };
  const leerTarea = (project: string, id: string, before: number | null = null) => {
    proyectosDeHistoria.set(id, project);
    return optimisticHistory.read(project, id, () => deps.scope.paged()
      ? rpc<Session>("load_history", { project, id, before }, route(id))
      : rpc<Session>("load_session", { project, id, history_request: { version: 1, before } }, route(id)));
  };
  async function cargarAntiguos(project: string, id: string): Promise<(() => void) | null> {
    const pager = historias.get(id);
    if (!pager) return null;
    proyectosDeHistoria.set(id, project);
    return optimisticHistory.older(pager, prepend => pintarHistoria(id, pager, prepend),
      (session, generation) => { loadResult(id, session, false, generation, true); });
  }

  function pintarHistoria(id: string, pager: HistoryPager<Session["turns"][number]>, antepuesta: boolean, clear = false, leidos?: ReadonlySet<string>, readRevision?: number) {
    if (!clear && hasUnsettledPrefix(untrack(hilos)[id])) return;
    const loaded = pager.loaded;
    if (!loaded) return;
    const leida = assistantHistory.paint(id, loaded);
    releer(id, leida, clear, antepuesta, idsDeTurnos(loaded.turns), leidos, hasRecentGap(loaded) ? undefined : readRevision);
  }
  function loadResult(id: string, session: Session, clear: boolean, generation: number, latest = false) {
    if (disposed || generation !== deps.scope.generation()) return false;
    if (!optimisticHistory.accepts(id, session, generation, clear)) return false;
    const read = optimisticHistory.provenance(session);
    anotar(setApagadas, id, session.offline?.machine ?? null);
    setTraspasos((all) => {
      const previo = all[id];
      const ahora = {
        can: session.can_hand_over === true,
        blocked: session.hand_over_blocked ?? null,
        provider: session.provider ?? null,
        model: session.model ?? null,
        effort: session.effort ?? null,
        permissionMode: session.effective_permission_mode ?? session.permission_mode ?? null,
      };
      if (
        previo &&
        previo.can === ahora.can &&
        previo.blocked === ahora.blocked &&
        previo.provider === ahora.provider &&
        previo.model === ahora.model &&
        previo.effort === ahora.effort &&
        previo.permissionMode === ahora.permissionMode
      ) return all;
      return { ...all, [id]: ahora };
    });
    const pager = historiaDe(id);
    if (latest) { optimisticHistory.close(pager); pager.loaded = undefined; }
    const loaded = pager.accept(session.turns, session.history, { reading: leyendoLejos.has(id) });
    setColaSuelta((all) => {
      if (hasRecentGap(loaded)) return { ...all, [id]: transcripcion(session.turns, session.history?.start ?? 0) };
      if (!(id in all)) return all;
      const { [id]: _, ...resto } = all;
      return resto;
    });
    deltasPorCuadro.vaciar();
    assistantHistory.prepare(id, loaded, untrack(hilos)[id]?.base ?? [], untrack(hilos)[id]?.vivo ?? [], clear);
    pintarHistoria(id, pager, false, clear, idsDeTurnos(session.turns), read?.revision);
    if (read) setHilos(all => ({ ...all, [id]: { ...all[id], readRevision: read.revision } }));
    const origen = session.transcript ?? null;
    setOrigenes((o) =>
      id in o && o[id]?.file === origen?.file && o[id]?.from_cli === origen?.from_cli ? o : { ...o, [id]: origen },
    );
    cache.loaded(id); cache.prune();
    return true;
  }
  const soltarHilo = (session: string) => {
    assistantHistory.drop(session);
    deltasPorCuadro.vaciar();
    if (activity.drop(deps.scope.workspace(), session)) activityChanged();
    setHilos((hs) => {
      historias.get(session)?.close();
      historias.delete(session);
      if (!(session in hs)) return hs;
      const { [session]: _, ...resto } = hs;
      return resto;
    });
  };
  function appendLive(session: string, messages: Msg[], workspace = deps.scope.workspace()) {
    if (disposed || messages.length === 0 || cache.blocks(session, workspace)) return;
    anexar(session, before => [...before, ...messages], workspace);
  }
  /** A row the engine confirmed; when it is released is described on `Optimistic` in optimistic-history.ts. */
  const appendPersisted = optimisticHistory.appendConfirmed;
  function commitUniqueTurn(session: string, message: Msg) {
    if (!disposed) asentar(session, before => before.some(row => row.turno === message.turno) ? before : [...before, message]);
  }
  function replaceTurn(session: string, message: Msg) {
    if (!disposed) asentar(session, before => [...before.filter(row => !message.turno || row.turno !== message.turno), message]);
  }
  function question(session: string, fields: Pick<Msg, "turno" | "preguntas" | "questionRequestId" | "agent">, workspace = deps.scope.workspace()) {
    if (disposed || cache.blocks(session, workspace)) return;
    anexar(session, before => {
      const last = before.at(-1);
      return last?.role === "agent" && !last.turno
        ? [...before.slice(0, -1), { ...last, ...fields }]
        : [...before, { role: "agent", text: "", ...fields }];
    }, workspace);
  }
  function replay(session: string, workspace = deps.scope.workspace(), replayId?: string) {
    const threads = workspace && workspace !== deps.scope.workspace() ? workspaceThreads.get(workspace) : untrack(hilos);
    const pending = new Set(threads?.[session]?.optimistic?.map(entry => entry.row));
    if (!disposed && !cache.blocks(session, workspace)) anexar(session, before => assistantHistory.replay(session, before, workspace, replayId, pending), workspace);
  }
  function finishSteps(session: string) {
    if (!disposed && !cache.blocks(session, deps.scope.workspace())) anexar(session, before => markAnswered(before.some(row => row.paso?.corriendo)
      ? before.map(row => row.paso?.corriendo ? { ...row, paso: { ...row.paso, corriendo: false } } : row) : before));
  }
  function event(payload: ChatEvent, metadata: TranscriptMetadata) {
    if (disposed || !["delta", "reasoning", "image", "tool", "tool_done", "notice", "task_launched", "segment_saved", "background", "command_output", "command_running"].includes(payload.kind)) return;
    if (payload.kind === "task_launched" && (!payload.task || !payload.id)) return;
    const workspace = payload.workspace ?? deps.scope.workspace();
    if (cache.blocks(payload.session, workspace)) return;
    const targetThreads = workspace && workspace !== deps.scope.workspace() ? workspaceThreads.get(workspace) : untrack(hilos);
    if (payload.kind === "segment_saved" && hasUnsettledPrefix(targetThreads?.[payload.session])) return;
    if (payload.kind === "segment_saved" && (!payload.id || ((!payload.workspace || payload.workspace === deps.scope.workspace()) && !assistantHistory.segment(payload.session, payload.id, untrack(hilos)[payload.session]?.base ?? [])))) return;
    if (payload.kind === "image" && (payload.detail?.kind !== "output" || !payload.detail.images?.length)) return;
    if (payload.kind === "delta") {
      deltasPorCuadro.meter(payload.session, workspace ?? undefined, { kind: "delta", text: payload.text, messageId: payload.message_id, segmentId: payload.segment_id,
        startsMessage: payload.starts_message, author: metadata.author, model: metadata.model });
    } else if (payload.kind === "reasoning") {
      deltasPorCuadro.meter(payload.session, workspace ?? undefined, { kind: "reasoning", text: payload.text, messageId: payload.message_id, segmentId: payload.segment_id,
        author: metadata.author });
    } else if (!["task_launched", "segment_saved", "background"].includes(payload.kind)) {
      deltasPorCuadro.meter(payload.session, workspace ?? undefined, { kind: "transform", apply: (before) => transcriptEvent(before, payload, metadata) });
    } else batch(() => {
      anexar(payload.session, before => transcriptEvent(before, payload, metadata), workspace);
      const pager = historias.get(payload.session);
      if (payload.kind === "segment_saved" && workspace === deps.scope.workspace() && pager) pintarHistoria(payload.session, pager, false);
    });
  }
  function saveWorkspace(previous: string | null) {
    assistantHistory.detach();
    deltasPorCuadro.vaciar();
    cache.leave(previous);
  }
  function activateWorkspace(workspace: string | null) { if (!disposed) setHilos(workspace ? workspaceThreads.get(workspace) ?? {} : {}); }
  function resetService() {
    deltasPorCuadro.vaciar(); workspaceThreads.clear(); cache.reset();
    assistantHistory.clear(); activity.clear(); activityChanged();
    setHilos(before => Object.fromEntries(Object.entries(before).map(([id, thread]) => [id, { ...thread, vivo: thread.optimistic?.flatMap(entry => entry.persisted ? [] : [entry.row]) ?? [] }])));
  }
  function adoptDraft(id: string) {
    deltasPorCuadro.vaciar();
    activity.adopt(deps.scope.workspace(), "", id);
    setHilos(before => {
      const { [""]: draft, ...rest } = before, previous = before[id] ?? SIN_HILO;
      return { ...rest, [id]: { base: [...(draft?.base ?? []), ...previous.base], vivo: [...(draft?.vivo ?? []), ...previous.vivo], guardados: previous.guardados, optimistic: [...(draft?.optimistic ?? []), ...(previous.optimistic ?? [])], readRevision: previous.readRevision } };
    });
  }
  async function latest(id: string) {
    const pager = historias.get(id), generation = deps.scope.generation();
    if (!pager || disposed) return;
    const result = await leerTarea(proyectosDeHistoria.get(id) ?? deps.project(), id);
    loadResult(id, result, false, generation, true);
  }
  function dropSaved(workspace: string, id: string) {
    const saved = workspaceThreads.get(workspace);
    if (!saved || !(id in saved)) return;
    const { [id]: _, ...rest } = saved; workspaceThreads.set(workspace, rest);
  }
  return {
    activities: (id: string, visible: readonly Msg[]) => { activityRevision(); return activity.project(deps.scope.workspace(), id, visible); },
    beginActivity: (id: string, startedAt: number | null, startConfirmed = false, inputTurnId: string | null = null) => {
      if (disposed) return;
      const thread = untrack(hilos)[id], workspace = deps.scope.workspace();
      assistantHistory.begin(id, thread?.base ?? []);
      if (!activity.begin(workspace, id, startedAt, thread ? mensajesDelHilo(thread) : id === "" ? [] : null, startConfirmed, inputTurnId)) return;
      if (startConfirmed && thread) activity.observe(workspace, id, [], thread.vivo);
      activityChanged();
    },
    /** `inputTurnId` is the injected message, or null with an engine that does not return it. */
    continueActivity: (id: string, startedAt: number, inputTurnId: string | null) => {
      if (disposed) return;
      const thread = untrack(hilos)[id];
      if (activity.continueWith(deps.scope.workspace(), id, startedAt, thread ? mensajesDelHilo(thread) : null, inputTurnId)) activityChanged();
    },
    finishActivity: (id: string, workspace = deps.scope.workspace(), outcome: Exclude<TurnOutcome, "running"> = "done", binding?: ActivityTurnBinding) => {
      if (!disposed && activity.finish(workspace, id, outcome, binding)) { if (workspace === deps.scope.workspace()) assistantHistory.finish(id); activityChanged(); }
      if (!disposed) cache.prune();
    },
    /** Releases the hidden, unprotected threads beyond the cache capacity; returns their ids. */
    pruneHidden: () => (disposed ? [] : cache.prune()),
    /** The open tab shows `id` from memory (a cache hit): it becomes the newest hidden thread later. */
    touch: (id: string | null) => { if (!disposed) { if (id) deltasPorCuadro.vaciarUno(id, untrack(deps.scope.workspace) ?? undefined); cache.touch(id); } },
    rows: hilos, current: hiloAbierto, messages: msgs, loading: cargandoHilo, origins: origenes, offline: apagadas, machineWaits, handovers: traspasos,
    olderAvailable: conAntiguos, recentAvailable: conRecientes, olderStatus: estadoAntiguos, recentTail: colaSuelta,
    appendLive, appendPersisted, appendOptimistic, acknowledgeOptimistic, commitUniqueTurn, replaceTurn, reviseOptimistic, rejectOptimistic, question, replay, finishSteps, event,
    read: leerTarea, acceptSession: loadResult, older: cargarAntiguos, latest,
    replaceHistory: releer, saveWorkspace, activateWorkspace, resetService, adoptDraft, dropSaved,
    flush: deltasPorCuadro.vaciar,
    markMachineWait: (id: string, wait: MachineWait | null) => { if (!disposed) anotar(setMachineWaits, id, wait); },
    reconcileMachineWaits: (rows: readonly MachineReadinessRow[]) => {
      if (disposed) return;
      const current = untrack(machineWaits);
      const stale = Object.entries(current).filter(([, wait]) => waitEnded(wait, rows));
      if (!stale.length) return;
      setMachineWaits((prev) => {
        let changed = false;
        const next: Record<string, MachineWait> = { ...prev };
        for (const [id, wait] of Object.entries(prev)) {
          if (waitEnded(wait, rows)) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    },
    markAwake: (id: string) => { if (!disposed) anotar(setApagadas, id, null); },
    startLoading: (id: string) => { if (!disposed) setCargandoHilo(id); },
    finishLoading: (id: string) => { if (!disposed) setCargandoHilo(before => before === id ? null : before); },
    reading: (id: string, active: boolean) => { if (active) leyendoLejos.add(id); else leyendoLejos.delete(id); },
    drop: soltarHilo,
    dispose: () => { disposed = true; cache.clear(); assistantHistory.clear(); activity.clear(); deltasPorCuadro.vaciar(); for (const pager of historias.values()) pager.close(); },
  };
}
