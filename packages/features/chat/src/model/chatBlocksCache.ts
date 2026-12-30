import type { Paso } from "../../../../ui/src/lib/steps.ts";
import { pasoDePermiso } from "../../../../ui/src/lib/steps.ts";
import type { ObservedTurnActivity as TurnActivity } from "./activityObservation.ts";
import {
  coalesceLiveActivity,
  consolidateTurnActivities,
  isActivityOnlyMessage,
  placeActivities,
  type PresentedActivityBlock,
} from "./activityBlocks.ts";
import { cupoResuelveElFallo, esFalloReal } from "./failures.ts";
import { isRepeatedMcpNotice, type McpNotice, mcpNoticeAt, mcpNoticeText } from "../../../../ui/src/lib/chat/mcpNotice.ts";
import { esFilaDeLaBandeja } from "./inboxRows.ts";
import { ponerLanzamiento } from "./launchGroups.ts";
import type { Msg } from "./messageTypes.ts";
import { esSalidaDeComando } from "./slashOutput.ts";

export type BlockRow = PresentedActivityBlock<Msg>;
type WorkRow = Extract<BlockRow, { tipo: "trabajo" }>;
type ProgressRow = { pasos: Paso[]; msg: Msg; outside?: true };

export type RawBlockHelpers = {
  isInterruption: (msg: Msg) => boolean;
  systemStep: (msg: Msg) => Paso;
};

export type BlocksCacheInput = {
  msgs: readonly Msg[];
  activities: readonly TurnActivity<Msg>[];
  activityOwners: ReadonlyMap<Msg, TurnActivity<Msg>>;
  busy: boolean;
  hasHandoff: boolean;
  mcpNoticeLabels: Readonly<Record<McpNotice, string>>;
  helpers: RawBlockHelpers;
};

function sameSteps(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a === b || (a.length === b.length && a.every((x, idx) => x === b[idx]));
}

function sameBlockRow(a: BlockRow, b: BlockRow): boolean {
  if (a === b) return true;
  if (
    a.tipo !== b.tipo
    || a.i !== b.i
    || a.activity !== b.activity
    || a.observedActivity !== b.observedActivity
    || a.hasCodeChanges !== b.hasCodeChanges
    || a.responseOnly !== b.responseOnly
    || a.failedBeforeError !== b.failedBeforeError
  ) return false;
  if (a.tipo === "msg" && b.tipo === "msg") return a.msg === b.msg;
  if (a.tipo === "pasos" && b.tipo === "pasos") {
    return sameSteps(a.pasos, b.pasos) && sameSteps(a.avance ?? [], b.avance ?? []);
  }
  if (a.tipo === "trabajo" && b.tipo === "trabajo") {
    return a.msg === b.msg && sameSteps(a.pasos, b.pasos) && sameSteps(a.avance ?? [], b.avance ?? []);
  }
  return false;
}

function reuseUnchangedBlocks(
  prev: readonly BlockRow[] | undefined,
  next: BlockRow[],
  startAt = 0,
): BlockRow[] {
  if (!prev?.length) return next;
  let allSame = prev.length === next.length;
  for (let idx = startAt; idx < next.length; idx++) {
    const p = prev[idx];
    if (p && sameBlockRow(p, next[idx])) next[idx] = p;
    else allSame = false;
  }
  if (allSame && startAt > 0) {
    for (let idx = 0; idx < startAt; idx++) {
      if (prev[idx] !== next[idx]) {
        allSame = false;
        break;
      }
    }
  }
  return allSame ? (prev as BlockRow[]) : next;
}

function buildRawBlocks(
  msgs: readonly Msg[],
  start: number,
  activityOwners: ReadonlyMap<Msg, TurnActivity<Msg>>,
  mcpNoticeLabels: Readonly<Record<McpNotice, string>>,
  helpers: RawBlockHelpers,
): BlockRow[] {
  const out: BlockRow[] = [];
  for (let i = start; i < msgs.length; i++) {
    const m = msgs[i];
    const mcpNotice = mcpNoticeAt(msgs, i);
    if (mcpNotice) {
      if (isRepeatedMcpNotice(msgs, i)) continue;
      out.push({ tipo: "msg", msg: { ...m, text: mcpNoticeText(mcpNotice, mcpNoticeLabels[mcpNotice.notice]) }, i });
      continue;
    }
    if (i > 0 && mcpNoticeAt(msgs, i - 1)?.names) continue;
    if (m.respuestas?.length) continue;
    if (m.shell) {
      out.push({ tipo: "msg", msg: m, i });
      continue;
    }
    if (activityOwners.has(m) && m.role === "agent") {
      if (m.text || m.preguntas?.length || m.images?.length || m.historyRefs?.length || m.artefactos?.length) {
        out.push({ tipo: "trabajo", pasos: [], msg: m, i, responseOnly: true });
      }
      continue;
    }
    if (activityOwners.has(m) && isActivityOnlyMessage(m)) continue;
    if (m.meta === "task_completed") continue;
    if (m.meta === "task_launched") {
      ponerLanzamiento(out, { tipo: "msg", msg: m, i }, (b) => b.tipo === "msg" && b.msg.meta === "task_launched");
      continue;
    }
    if (m.role === "agent") {
      const ultimo = out[out.length - 1];
      const pasos = ultimo?.tipo === "pasos" ? ultimo.pasos : [];
      if (ultimo?.tipo === "pasos") out.pop();
      const bloque: WorkRow = { tipo: "trabajo", pasos, msg: m, i: ultimo?.tipo === "pasos" ? ultimo.i : i };
      const avance: ProgressRow[] = [];
      for (let previo = out.at(-1); m.turno && previo?.tipo === "trabajo" && previo.msg.avanceDe === m.turno; previo = out.at(-1)) {
        out.pop();
        avance.unshift({ pasos: previo.pasos, msg: previo.msg, outside: true });
        bloque.i = previo.i;
      }
      if (avance.length) bloque.avance = avance;
      out.push(bloque);
      continue;
    }
    if (m.permission) {
      const paso = pasoDePermiso(m.permission.tool, m.permission.target ?? null, m.permission.allow, m.encargado ?? m.fromTask?.title);
      const ultimo = out[out.length - 1];
      if (ultimo?.tipo === "pasos") ultimo.pasos.push(paso);
      else out.push({ tipo: "pasos", pasos: [paso], i });
      continue;
    }
    if (m.meta === "shell_reply") continue;
    const anterior = out.at(-1);
    if (m.meta === "cupo" && anterior?.tipo === "msg" && cupoResuelveElFallo(anterior.msg.fallo?.clase)) out.pop();
    if (m.meta === "cupo" && !m.quota?.from && !m.quota?.to) continue;
    if (esFalloReal(m) && !helpers.isInterruption(m) && anterior?.tipo === "pasos") {
      anterior.failedBeforeError = true;
    }
    if (
      m.role !== "system"
      || m.meta === "history_gap"
      || m.meta === "fallo"
      || Boolean(m.status_class)
      || m.meta === "interrupted"
      || m.meta === "aviso"
      || m.meta === "cupo"
      || m.meta === "engine_updated"
      || m.meta === "provider_handover"
      || m.meta === "steer_refused"
      || m.meta === "task_loop_detected"
      || esFilaDeLaBandeja(m.meta)
      || esSalidaDeComando(m.meta)
      || m.contexto
      || m.artefactos?.length
    ) {
      out.push({ tipo: "msg", msg: m, i });
      continue;
    }
    const paso = m.paso ?? helpers.systemStep(m);
    const ultimo = out[out.length - 1];
    if (ultimo?.tipo === "pasos") ultimo.pasos.push(paso);
    else out.push({ tipo: "pasos", pasos: [paso], i });
  }
  return out;
}

function isCleanUserBoundary(
  msgs: readonly Msg[],
  index: number,
  activityOwners: ReadonlyMap<Msg, TurnActivity<Msg>>,
): boolean {
  const m = msgs[index];
  if (!m || m.role !== "user" || m.permission || m.respuestas?.length || m.shell || m.inyectado) return false;
  if (cupoResuelveElFallo(m.fallo?.clase) || activityOwners.has(m)) return false;
  if (mcpNoticeAt(msgs, index)) return false;
  if (index > 0 && mcpNoticeAt(msgs, index - 1)) return false;
  return true;
}

type PrefixSnapshot = {
  cut: number;
  msgsSnapshot: Msg[];
  prefixMsgSet: Set<Msg>;
  prefixBlocks: BlockRow[];
  prefixActivities: TurnActivity<Msg>[];
  prefixActivityMessages: (readonly Msg[])[];
  mcpNoticeLabels: Readonly<Record<McpNotice, string>>;
  lastResult: BlockRow[];
};

/**
 * Mantiene congelado el prefijo consolidado hasta el último límite limpio de usuario
 * para no reconstruir cientos de mensajes en cada delta de streaming.
 */
export function createChatBlocksCache() {
  let snapshot: PrefixSnapshot | null = null;

  return {
    reset() {
      snapshot = null;
    },
    build(input: BlocksCacheInput, prev: readonly BlockRow[] | undefined): BlockRow[] {
      const { msgs, activities, activityOwners, busy, hasHandoff, mcpNoticeLabels, helpers } = input;
      const cached = snapshot;
      if (
        cached
        && cached.mcpNoticeLabels === mcpNoticeLabels
        && msgs.length > cached.cut + 1
      ) {
        let prefixSame = true;
        for (let i = 0; i <= cached.cut; i++) {
          if (msgs[i] !== cached.msgsSnapshot[i]) {
            prefixSame = false;
            break;
          }
        }
        if (prefixSame) {
          const prefixActs: TurnActivity<Msg>[] = [];
          const tailActs: TurnActivity<Msg>[] = [];
          for (const a of activities) {
            if (a.anchorIndex <= cached.cut) prefixActs.push(a);
            else tailActs.push(a);
          }
          const prefixActsSame =
            prefixActs.length === cached.prefixActivities.length
            && prefixActs.every(
              (a, idx) =>
                !a.active
                && a === cached.prefixActivities[idx]
                && a.messages === cached.prefixActivityMessages[idx],
            );
          const cleanTail =
            prefixActsSame
            && !tailActs.some((a) => a.messages.some((m) => cached.prefixMsgSet.has(m)));
          if (cleanTail) {
            const tailOwners = new Map<Msg, TurnActivity<Msg>>();
            for (const a of tailActs) {
              for (const m of a.messages) tailOwners.set(m, a);
            }
            const tailRaw = buildRawBlocks(msgs, cached.cut + 1, tailOwners, mcpNoticeLabels, helpers);
            const placedTail = placeActivities(
              activities.length ? tailRaw : coalesceLiveActivity(tailRaw, busy),
              tailActs,
            );
            const liveTail = busy && !activities.some((a) => a.active) && !hasHandoff;
            const tailResult = consolidateTurnActivities(placedTail, { liveTail });
            const combined = [...cached.prefixBlocks, ...tailResult];
            const startAt = prev === cached.lastResult ? cached.prefixBlocks.length : 0;
            const out = reuseUnchangedBlocks(prev, combined, startAt);
            cached.lastResult = out;
            return out;
          }
        }
      }

      const raw = buildRawBlocks(msgs, 0, activityOwners, mcpNoticeLabels, helpers);
      const placed = placeActivities(activities.length ? raw : coalesceLiveActivity(raw, busy), activities);
      const liveTail = busy && !activities.some((a) => a.active) && !hasHandoff;
      const consolidated = consolidateTurnActivities(placed, { liveTail });
      const result = reuseUnchangedBlocks(prev, consolidated);

      snapshot = null;
      if (msgs.length >= 6) {
        for (let cut = msgs.length - 2; cut >= 4; cut--) {
          if (!isCleanUserBoundary(msgs, cut, activityOwners)) continue;
          if (activities.some((a) => a.active && a.anchorIndex <= cut)) continue;
          if (activities.some((a) => a.anchorIndex > cut && a.messages.some((m) => msgs.indexOf(m) <= cut))) continue;
          const prefixBlockIdx = result.findIndex((b) => b.tipo === "msg" && b.i === cut);
          if (prefixBlockIdx < 0) continue;
          const msgsSnapshot = msgs.slice(0, cut + 1);
          const prefixActivities = activities.filter((a) => a.anchorIndex <= cut);
          snapshot = {
            cut,
            msgsSnapshot,
            prefixMsgSet: new Set(msgsSnapshot),
            prefixBlocks: result.slice(0, prefixBlockIdx + 1),
            prefixActivities,
            prefixActivityMessages: prefixActivities.map((a) => a.messages),
            mcpNoticeLabels,
            lastResult: result,
          };
          break;
        }
      }
      return result;
    },
  };
}
