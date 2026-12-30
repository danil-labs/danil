import { observedActivityUpdate, type ActivityObservationKind, type ObservedTurnActivity as TurnActivity } from "./activityObservation.ts";
import type { Msg } from "./messageTypes.ts";
import { ActivityAnchor, savedActivityTurn as savedTurn } from "./activityAnchor.ts";
import { esFalloReal, esInterrupcionDelHilo } from "./failures.ts";
import type { TurnOutcome } from "./turnActivity.ts";
export type { TurnActivity, TurnOutcome } from "./turnActivity.ts";
type ProjectedActivity = { fresh: readonly Msg[]; output: Msg | undefined; anchor: Msg | null; anchorIndex: number; outcome: TurnOutcome; durationMs: number | null; result: TurnActivity<Msg> | null };
type RecordOfActivity = { key: string; active: boolean; outcome: TurnOutcome; startConfirmed: boolean; startedAt: number | null; saved: Set<string>; baseline: readonly string[] | null; lastObserved: Msg | null; lastObservedKind: ActivityObservationKind | null; anchor: ActivityAnchor; shown: readonly Msg[]; alias?: RecordOfActivity; projected?: ProjectedActivity };
const sameMsgRefs = (a: readonly Msg[], b: readonly Msg[]) => a === b || (a.length === b.length && a.every((m, i) => m === b[i]));
const scopeKey = (workspace: string | null, session: string) => JSON.stringify([workspace, session]);
const epoch = (value: number | null) => value !== null && Number.isFinite(value) && value > 0 ? value : null;
const isInterruption = (m: Msg) => esInterrupcionDelHilo(m);
const isFailure = (m: Msg) => esFalloReal(m);
const isRealWork = (m: Msg) =>
  !m.shell && Boolean(m.paso || m.permission || (m.role === "system" && m.meta === "usó") || m.razonamiento?.length);
const isAgentOutput = (m: Msg) =>
  m.role === "agent" && Boolean(m.text.trim() || m.images?.length || m.preguntas?.length || m.historyRefs?.length);
export type ActivityTurnBinding = {
  agentTurnId?: string | null;
  inputTurnId?: string | null;
};
/** Projection provenance, never execution state: only explicit lifecycle facts open/close it. */
export function createActivityProjection() {
  let serial = 0;
  const records = new Map<string, RecordOfActivity[]>();
  const owners = new WeakMap<Msg, RecordOfActivity>();
  const list = (workspace: string | null, session: string) => records.get(scopeKey(workspace, session)) ?? [];
  const current = (workspace: string | null, session: string) => list(workspace, session).at(-1);
  function begin(
    workspace: string | null,
    session: string,
    startedAt: number | null,
    before: readonly Msg[] | null = null,
    startConfirmed = false,
    inputTurnId: string | null = null,
  ) {
    const previous = current(workspace, session);
    if (previous?.active) {
      const confirmed = startConfirmed && !previous.startConfirmed;
      const timed = previous.startedAt === null && epoch(startedAt) !== null;
      const bound = previous.anchor.bindInputTurn(inputTurnId);
      if (confirmed) previous.startConfirmed = true;
      if (timed) previous.startedAt = epoch(startedAt);
      if (confirmed || timed || bound) previous.projected = undefined;
      return confirmed || timed || bound;
    }
    const key = scopeKey(workspace, session);
    const known = before?.map(savedTurn).filter((id): id is string => Boolean(id));
    // Persisted messages always carry a `turno` or `clave`; a non-null snapshot with no saved IDs
    // means only unsaved/optimistic rows existed before this turn (e.g. turn 1 of a new task).
    const baseline = before === null ? null : known ?? [];
    const anchor = new ActivityAnchor(before);
    anchor.bindInputTurn(inputTurnId);
    records.set(key, [...list(workspace, session), { key: `${key}:activity:${++serial}`, active: true, outcome: "running", startConfirmed, startedAt: epoch(startedAt), saved: new Set(), baseline, lastObserved: null, lastObservedKind: null, anchor, shown: [] }]);
    return true;
  }
  function observe(workspace: string | null, session: string, before: readonly Msg[], after: readonly Msg[]) {
    const active = current(workspace, session);
    const saved = new Map(list(workspace, session).flatMap(record => [...record.saved].map(id => [id, record] as const)));
    const positions = new Map(before.map((message, index) => [message, index]));
    after.forEach((message, index) => {
      // Existing objects keep their owner even when deletion shifts their index.
      if (owners.has(message)) return;
      const previous = before[index];
      const inherited = before.length === after.length && !positions.has(message) && previous ? owners.get(previous) : undefined;
      const known = (message.tramo ? saved.get(message.tramo) : undefined) ?? (message.turno ? saved.get(message.turno) : undefined);
      const assigned = known ?? inherited;
      const owner = assigned?.alias ?? assigned ?? (active?.active ? active : undefined);
      if (!owner || positions.has(message)) return;
      owners.set(message, owner);
      owner.projected = undefined;
      if (owner.active) owner.anchor.observe(message, previous);
      const kind = observedActivityUpdate(message, previous);
      if (owner.active && kind) { owner.lastObserved = message; owner.lastObservedKind = kind; }
      else if (owner.lastObserved === previous) owner.lastObserved = message;
      if (message.tramo) owner.saved.add(message.tramo);
      if (message.turno) owner.saved.add(message.turno);
    });
  }
  function finish(
    workspace: string | null,
    session: string,
    outcome: Exclude<TurnOutcome, "running"> = "done",
    binding?: ActivityTurnBinding,
  ) {
    const activity = current(workspace, session);
    if (!activity) return false;
    let bound = false;
    if (binding?.inputTurnId && activity.anchor.bindInputTurn(binding.inputTurnId)) bound = true;
    const agentTurnId = binding?.agentTurnId?.trim();
    if (agentTurnId && !activity.saved.has(agentTurnId)) {
      activity.saved.add(agentTurnId);
      bound = true;
    }
    if (!activity.active) {
      if (activity.outcome === "done" && outcome !== "done") {
        activity.outcome = outcome;
        activity.projected = undefined;
        return true;
      }
      if (bound) {
        activity.projected = undefined;
        return true;
      }
      return false;
    }
    activity.active = false;
    activity.outcome = outcome;
    activity.projected = undefined;
    return true;
  }
  /**
   * The turn was only waiting for a background child and the composer was free: the
   * message the person sent reads as a new turn, so the previous row closes with its
   * own work and this one starts below the message.
   */
  function continueWith(workspace: string | null, session: string, startedAt: number | null, before: readonly Msg[] | null, inputTurnId: string | null) {
    if (!current(workspace, session)?.active) return false;
    finish(workspace, session);
    begin(workspace, session, startedAt, before, true);
    current(workspace, session)?.anchor.pinInputTurn(inputTurnId);
    return true;
  }
  function reconcile(workspace: string | null, session: string, _before: readonly Msg[], after: readonly Msg[], closed: boolean, prepend = false) {
    const latest = current(workspace, session);
    if (latest) latest.projected = undefined;
    if (latest?.active) latest.anchor.reconcile(after, prepend);
    if (closed && latest && !latest.active && latest.baseline !== null) {
      const frontier = latest.baseline.at(-1);
      let boundary = -1;
      if (frontier) for (let index = after.length - 1; index >= 0; index--) {
        if (savedTurn(after[index]) === frontier) { boundary = index; break; }
      }
      // Prepending history cannot turn older, previously unseen IDs into this run.
      if (!frontier || boundary >= 0) for (const message of after.slice(boundary + 1)) {
        const id = savedTurn(message);
        if (id && !latest.baseline.includes(id)) latest.saved.add(id);
      }
    }
    const saved = new Map(list(workspace, session).flatMap(record => [...record.saved].map(id => [id, record] as const)));
    for (const message of after) {
      const id = savedTurn(message), owner = id ? saved.get(id) : undefined;
      if (owner) { owners.set(message, owner); owner.projected = undefined; }
    }
  }
  function trailingAt(visible: readonly Msg[], active: boolean): number {
    let at = visible.length;
    if (!active) while (at > 0 && visible[at - 1]?.role === "system" && (visible[at - 1]?.meta === "fallo" || Boolean(visible[at - 1]?.status_class))) at--;
    return at;
  }
  function project(workspace: string | null, session: string, visible: readonly Msg[]): TurnActivity<Msg>[] {
    const recordsForSession = list(workspace, session);
    if (!recordsForSession.length) return [];
    const buckets = new Map<RecordOfActivity, Msg[]>();
    const indexByMsg = new Map<Msg, number>();
    for (let i = 0; i < visible.length; i++) {
      const message = visible[i];
      indexByMsg.set(message, i);
      const owner = owners.get(message);
      if (!owner) continue;
      const target = owner.alias ?? owner;
      const bucket = buckets.get(target);
      if (bucket) bucket.push(message);
      else buckets.set(target, [message]);
    }
    const projected: TurnActivity<Msg>[] = [];
    const lastRecord = recordsForSession.at(-1);
    const hasSettledAgent = visible.some((message) => message.role === "agent" && message.duration_ms !== undefined);
    for (const record of recordsForSession) {
      const fresh = buckets.get(record) ?? [];
      const anchorPos = record.anchor.position(visible);
      const cached = !record.active ? record.projected : undefined;
      if (cached && sameMsgRefs(fresh, cached.fresh)) {
        const anchor = anchorPos >= 0 ? (visible[anchorPos] ?? null) : (cached.output ?? null);
        let at = anchorPos >= 0 ? anchorPos : (anchor ? (indexByMsg.get(anchor) ?? -1) : -1);
        const detachedClosed = !record.active && fresh.length === 0 && at < 0 && (record !== lastRecord || (cached.outcome === "done" && hasSettledAgent));
        if (at < 0) at = trailingAt(visible, false);
        if (!detachedClosed && anchor === cached.anchor && at === cached.anchorIndex) {
          if (cached.result) projected.push(cached.result);
          continue;
        }
      }
      const freshWork = fresh.filter(isRealWork);
      if (freshWork.length > 0 && freshWork.length >= record.shown.length) record.shown = freshWork;
      const messages = freshWork.length >= record.shown.length
        ? fresh
        : [...record.shown, ...fresh.filter(message => !isRealWork(message))];
      const hasWork = messages.some(isRealWork);
      const hasResponse = messages.some(isAgentOutput);
      const outcome: TurnOutcome = record.active ? "running" : record.outcome === "interrupted" || messages.some(isInterruption) ? "interrupted" : record.outcome === "failed" || messages.some(isFailure) ? "failed" : "done";
      const output = fresh.find(message => message.role !== "user") ?? messages.find(message => message.role !== "user");
      const anchor = anchorPos >= 0 ? (visible[anchorPos] ?? null) : (output ?? null);
      const duration = [...messages].reverse().find(message => message.role === "agent" && message.duration_ms !== undefined)?.duration_ms;
      let at = anchorPos >= 0 ? anchorPos : (anchor ? (indexByMsg.get(anchor) ?? -1) : -1);
      // A closed record that owns zero visible rows and has no anchor in `visible` must never
      // float to `visible.length` after a settled persisted turn or jump into a newer turn.
      const detachedClosed = !record.active && fresh.length === 0 && at < 0 && (record !== lastRecord || (outcome === "done" && hasSettledAgent));
      if (at < 0) at = trailingAt(visible, record.active);
      const hidden = detachedClosed || (!record.active && (((outcome === "failed" || outcome === "interrupted") && !hasWork) || (outcome === "done" && !hasWork && !hasResponse && duration === undefined)));
      const result: TurnActivity<Msg> | null = hidden ? null : {
        key: record.key, anchor: anchor ?? null, anchorIndex: at,
        active: record.active, outcome, startConfirmed: record.startConfirmed, startedAt: record.startedAt, durationMs: duration ?? null, messages,
        observation: record.lastObserved && record.lastObservedKind ? { message: record.lastObserved, kind: record.lastObservedKind } : null,
      };
      if (record.active) record.projected = undefined;
      else record.projected = { fresh, output, anchor: anchor ?? null, anchorIndex: at, outcome, durationMs: duration ?? null, result };
      if (result) projected.push(result);
    }
    return projected;
  }
  function adopt(workspace: string | null, from: string, to: string) {
    const previous = list(workspace, from);
    if (!previous.length) return;
    const existing = list(workspace, to);
    const draft = previous.at(-1), running = existing.at(-1);
    if (draft?.active && running?.active) {
      running.alias = draft;
      draft.projected = undefined;
      running.projected = undefined;
      draft.startConfirmed ||= running.startConfirmed;
      draft.anchor.inherit(running.anchor);
      if (running.lastObserved) { draft.lastObserved = running.lastObserved; draft.lastObservedKind = running.lastObservedKind; }
      if (running.shown.length > draft.shown.length) draft.shown = running.shown;
      for (const id of running.saved) draft.saved.add(id);
      records.set(scopeKey(workspace, to), [...existing.filter(record => record !== running), ...previous]);
    } else records.set(scopeKey(workspace, to), draft?.active || !running?.active ? [...existing, ...previous] : [...previous, ...existing]);
    records.delete(scopeKey(workspace, from));
  }
  /** The sessions of `workspace` whose turn is still drawn as running. */
  function running(workspace: string | null): string[] {
    return [...records].flatMap(([key, rows]) => {
      const [owner, session] = JSON.parse(key) as [string | null, string];
      return owner === workspace && rows.at(-1)?.active ? [session] : [];
    });
  }
  return { begin, observe, finish, running, continueWith, reconcile, project, adopt,
    drop: (workspace: string | null, session: string) => records.delete(scopeKey(workspace, session)),
    clear: () => records.clear() };
}
export { activityElapsed } from "./turnActivity.ts";
