import { batch, createEffect, createMemo, createSignal, getListener, getOwner, type Signal, untrack } from "solid-js";
import { DRAFTS_KEPT_KEY } from "../../../../session/src/session-storage.ts";
import { keepBeforeReload } from "../../../../ui/src/lib/new-version.ts";
import type { Project, Source } from "../../../../ui/src/lib/model";
import type { Trigger } from "../../../../ui/src/lib/mentions";
import { editDraft, insertMention, insertRecipient, type Recipient } from "../../../../ui/src/lib/recipients.ts";
import type { MentionTarget, TaskMention, TextEdit } from "../../../../ui/src/lib/taskMentions";
import { adjuntosDevueltos, adjuntosSinMandar, fuentesHeredadas, sameSources, unirFuentes } from "../../../../ui/src/lib/taskDraft.ts";

import type { Draft, DraftConfiguration, HandoverPending, HistoryEntry } from "../../../../ui/src/lib/draft.ts"; export type { Draft, DraftConfiguration, HandoverPending, HistoryEntry };

type Dependencies = {
  key: () => string;
  workspace: () => string | null;
  generation: () => number;
  project: () => string;
  projects: () => Project[];
  sources: () => Source[] | null | undefined;
  prepareAttachments: (paths: string[], project: string) => Promise<string[]>;
  /** Where the drafts wait out a reload; the tab's `sessionStorage` by default, `null` for none. */
  keep?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
};

/** The drafts written before a reload toward a new version, until the next load of the same workspace takes them back. */
export { DRAFTS_KEPT_KEY };
type Kept = { workspace: string; drafts: Record<string, Draft> };
const tabStorage = () => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};
/** What a reload would lose: text, files or material; the undo history stays behind. */
const worthKeeping = (draft: Draft) => draft.input.trim() !== "" || draft.archivos.length > 0 || draft.sourceIds.length > 0;
function readKept(store: Dependencies["keep"]): Kept | null {
  try {
    const raw = store?.getItem(DRAFTS_KEPT_KEY);
    const kept = raw ? JSON.parse(raw) as Partial<Kept> : null;
    return kept && typeof kept.workspace === "string" && kept.drafts && typeof kept.drafts === "object" ? kept as Kept : null;
  } catch {
    return null;
  }
}

type DraftMeta = Omit<Draft, "input">;
const EMPTY_META: DraftMeta = { sourceIds: [], excludedSourceIds: [], archivos: [] };
const EMPTY: Draft = { input: "", ...EMPTY_META };
const entry = (draft: Pick<Draft, "input" | "task_mentions" | "recipients">): HistoryEntry => ({
  text: draft.input,
  task_mentions: draft.task_mentions,
  recipients: draft.recipients,
});
type Span = { start: number; end: number; text: string };
function sameSpans(a: readonly Span[] | undefined, b: readonly Span[] | undefined): boolean {
  const left = a ?? [];
  const right = b ?? [];
  return left.length === right.length && left.every((s, i) => s.start === right[i].start && s.end === right[i].end && s.text === right[i].text);
}
type MentionStack = { past: HistoryEntry[]; future: HistoryEntry[]; refPast: number; refFuture: number };
const hasEntryRefs = (item: HistoryEntry) => Boolean(item.task_mentions?.length || item.recipients?.length);
const pushPast = (stack: MentionStack, item: HistoryEntry) => {
  stack.past.push(item);
  if (hasEntryRefs(item)) stack.refPast++;
  if (stack.past.length > 100) {
    const dropped = stack.past.shift();
    if (dropped && hasEntryRefs(dropped)) stack.refPast--;
  }
};
const popPast = (stack: MentionStack) => {
  const item = stack.past.pop();
  if (item && hasEntryRefs(item)) stack.refPast--;
  return item;
};
const pushFuture = (stack: MentionStack, item: HistoryEntry) => {
  stack.future.push(item);
  if (hasEntryRefs(item)) stack.refFuture++;
};
const popFuture = (stack: MentionStack) => {
  const item = stack.future.pop();
  if (item && hasEntryRefs(item)) stack.refFuture--;
  return item;
};
const clearFuture = (stack: MentionStack) => {
  stack.future.length = 0;
  stack.refFuture = 0;
};
type DraftSlot = { present: Signal<boolean>; input: Signal<string>; meta: Signal<DraftMeta>; view: Draft };

/** Draft text, references and material survive view switches, but never workspace switches. */
export function createDraftsStore(deps: Dependencies) {
  const slots = new Map<string, DraftSlot>();
  const slotOf = (key: string): DraftSlot => {
    let slot = slots.get(key);
    if (slot) return slot;
    const present = createSignal(false);
    const input = createSignal("");
    const meta = createSignal<DraftMeta>(EMPTY_META);
    const view: Draft = {
      get input() { return input[0](); },
      get archivos() { return meta[0]().archivos; },
      get sourceIds() { return meta[0]().sourceIds; },
      get excludedSourceIds() { return meta[0]().excludedSourceIds; },
      get task_mentions() { return meta[0]().task_mentions; },
      get recipients() { return meta[0]().recipients; },
      get configuration() { return meta[0]().configuration; },
      get provider() { return meta[0]().provider; },
    };
    slot = { present, input, meta, view };
    slots.set(key, slot);
    return slot;
  };
  const snapshot = (slot: DraftSlot): Draft => ({ input: slot.input[0](), ...slot.meta[0]() });
  const readSlot = (slot: DraftSlot): Draft => (getListener() ? slot.view : snapshot(slot));
  const [attached, setAttached] = createSignal<string[]>([]);
  const mentionHistories = new Map<string, MentionStack>();
  const stackOf = (key: string) => {
    let stack = mentionHistories.get(key);
    if (!stack) {
      stack = { past: [], future: [], refPast: 0, refFuture: 0 };
      mentionHistories.set(key, stack);
    }
    return stack;
  };
  let epoch = 0;
  let disposed = false;
  const keep = deps.keep === undefined ? tabStorage() : deps.keep;
  let kept = readKept(keep);
  const writeSlot = (key: string, next: Draft) => {
    const slot = slotOf(key);
    const { input: nextInput, mentionHistory: _, mentionFuture: __, ...nextMeta } = next;
    batch(() => {
      slot.present[1](true);
      slot.input[1](nextInput);
      slot.meta[1](nextMeta);
    });
  };
  /** The drafts kept before the reload come back once, into the same workspace, without covering anything typed since. */
  const takeKept = () => {
    const workspace = untrack(deps.workspace);
    if (!kept || !workspace || workspace !== kept.workspace) return;
    const saved = kept.drafts;
    kept = null;
    try {
      keep?.removeItem(DRAFTS_KEPT_KEY);
    } catch {
      // Already read: it is not taken back twice in this load.
    }
    batch(() => {
      for (const [key, draft] of Object.entries(saved)) {
        const slot = slotOf(key);
        const present = untrack(slot.present[0]);
        const cur = untrack(() => snapshot(slot));
        if (!present || !worthKeeping(cur)) writeSlot(key, draft);
      }
    });
  };
  if (kept && getOwner()) createEffect(() => { deps.workspace(); takeKept(); });
  const unkeep = keepBeforeReload(() => {
    const workspace = untrack(deps.workspace);
    if (!keep || !workspace || disposed) return;
    const worth: [string, Draft][] = [];
    for (const [key, slot] of slots) {
      if (!untrack(slot.present[0])) continue;
      const draft = untrack(() => snapshot(slot));
      if (!worthKeeping(draft)) continue;
      const { mentionHistory: _, mentionFuture: __, ...rest } = draft;
      worth.push([key, rest]);
    }
    if (worth.length) keep.setItem(DRAFTS_KEPT_KEY, JSON.stringify({ workspace, drafts: Object.fromEntries(worth) } satisfies Kept));
  });
  const peek = (key: string): Draft => {
    const slot = slotOf(key);
    return (slot.present[0]() ? readSlot(slot) : undefined) as unknown as Draft;
  };
  const draftFor = (key: string) => readSlot(slotOf(key));
  const current = () => draftFor(deps.key());
  const edit = (key: string, update: (draft: Draft) => Draft) => {
    const slot = slotOf(key);
    const cur = untrack(() => (slot.present[0]() ? snapshot(slot) : EMPTY));
    writeSlot(key, update(cur));
  };
  const files = createMemo(() => slotOf(deps.key()).meta[0]().archivos, undefined, { equals: sameSources });
  const sourceIds = createMemo(() => slotOf(deps.key()).meta[0]().sourceIds, undefined, { equals: sameSources });
  const excludedSourceIds = createMemo(() => slotOf(deps.key()).meta[0]().excludedSourceIds, undefined, { equals: sameSources });
  const projectSources = createMemo(() => deps.projects().find(project => project.id === deps.project())?.sources ?? []);
  const inherited = createMemo(() => fuentesHeredadas(deps.projects(), deps.project(), excludedSourceIds()));
  const sourcesOf = (ids: string[]) => ids.map(id => deps.sources()?.find(source => source.id === id)).filter((source): source is Source => !!source);
  const pendingMaterial = createMemo(() => sourcesOf(sourceIds()));
  const context = createMemo(() => sourcesOf(unirFuentes(inherited(), attached())));

  function changeTextAt(key: string, value: string, inputType?: string, change?: TextEdit) {
    const slot = slotOf(key);
    const prevInput = untrack(slot.input[0]);
    const prevMeta = untrack(slot.meta[0]);
    const snap: HistoryEntry = { text: prevInput, task_mentions: prevMeta.task_mentions, recipients: prevMeta.recipients };
    const stack = stackOf(key);
    pushPast(stack, snap);
    clearFuture(stack);

    let nextMentions: TaskMention[] | undefined;
    let nextRecipients: Recipient[] | undefined;
    if (stack.refPast > 0) {
      const restored = inputType?.startsWith("history") ? [...stack.past].reverse().find(item => item.text === value) : undefined;
      const next = editDraft(snap, value, change);
      nextMentions = restored?.task_mentions ?? next.task_mentions;
      nextRecipients = restored?.recipients ?? next.recipients;
    }

    batch(() => {
      slot.present[1](true);
      slot.input[1](value);
      if (!sameSpans(prevMeta.task_mentions, nextMentions) || !sameSpans(prevMeta.recipients, nextRecipients)) {
        slot.meta[1]({ ...prevMeta, task_mentions: nextMentions, recipients: nextRecipients });
      }
    });
  }
  const changeText = (value: string, inputType?: string, change?: TextEdit) =>
    changeTextAt(deps.key(), value, inputType, change);
  function historyAt(key: string, redo: boolean) {
    const slot = slotOf(key);
    const draft = untrack(() => snapshot(slot));
    const stack = mentionHistories.get(key);
    if (!stack || (!stack.refPast && !stack.refFuture && !draft.task_mentions?.length && !draft.recipients?.length)) return false;
    const next = redo ? popFuture(stack) : popPast(stack);
    if (!next) return false;
    if (redo) pushPast(stack, entry(draft));
    else pushFuture(stack, entry(draft));
    batch(() => {
      slot.present[1](true);
      slot.input[1](next.text);
      const meta = untrack(slot.meta[0]);
      slot.meta[1]({ ...meta, task_mentions: next.task_mentions, recipients: next.recipients });
    });
    return true;
  }
  const history = (redo: boolean) => historyAt(deps.key(), redo);
  function insertAt(key: string, next: (before: HistoryEntry) => HistoryEntry) {
    const slot = slotOf(key);
    const prev = untrack(() => snapshot(slot));
    const snap = entry(prev);
    const stack = stackOf(key);
    pushPast(stack, snap);
    clearFuture(stack);
    const after = next(snap);
    batch(() => {
      slot.present[1](true);
      slot.input[1](after.text);
      const meta = untrack(slot.meta[0]);
      slot.meta[1]({ ...meta, task_mentions: after.task_mentions, recipients: after.recipients });
    });
  }
  const insert = (next: (before: HistoryEntry) => HistoryEntry) => insertAt(deps.key(), next);
  async function addFilesAt(key: string, projectId: string, paths: string[]) {
    if (disposed) return;
    const workspace = deps.workspace(), generation = deps.generation(), requestEpoch = epoch;
    const prepared = await deps.prepareAttachments(paths, projectId);
    if (disposed || workspace !== deps.workspace() || generation !== deps.generation() || requestEpoch !== epoch) return;
    edit(key, draft => ({ ...draft, archivos: [...new Set([...draft.archivos, ...prepared])] }));
  }
  const addFiles = (paths: string[]) => addFilesAt(deps.key(), deps.project(), paths);
  function addSource(id: string) {
    const projectIds = untrack(projectSources), attachedIds = untrack(attached);
    edit(deps.key(), draft => ({ ...draft,
      sourceIds: projectIds.includes(id) || draft.sourceIds.includes(id) || attachedIds.includes(id) ? draft.sourceIds : [...draft.sourceIds, id],
      excludedSourceIds: draft.excludedSourceIds.filter(source => source !== id),
    }));
  }
  function removeSource(id: string) {
    const projectIds = untrack(projectSources);
    edit(deps.key(), draft => ({ ...draft, sourceIds: draft.sourceIds.filter(source => source !== id),
      excludedSourceIds: projectIds.includes(id) && !draft.excludedSourceIds.includes(id) ? [...draft.excludedSourceIds, id] : draft.excludedSourceIds,
    }));
    setAttached(ids => ids.filter(source => source !== id));
  }
  const promote = (from: string, to: string) => {
    const stack = mentionHistories.get(from);
    mentionHistories.delete(from);
    if (stack) mentionHistories.set(to, stack);
    const fromSlot = slots.get(from);
    if (!fromSlot || !untrack(fromSlot.present[0])) return;
    const moved = untrack(() => snapshot(fromSlot));
    batch(() => {
      writeSlot(to, moved);
      fromSlot.present[1](false);
      fromSlot.input[1]("");
      fromSlot.meta[1](EMPTY_META);
    });
  };
  return {
    peek, current, sourceIds, excludedSourceIds, attached, pendingMaterial, context,
    draftFor,
    input: () => slotOf(deps.key()).input[0](),
    files,
    changeText, changeTextAt, history, historyAt, addFiles, addFilesAt, addSource, removeSource,
    recipient: (name: string, label: string, trigger: Trigger) => insert(before => insertRecipient(before, trigger, name, label)),
    recipientAt: (key: string, name: string, label: string, trigger: Trigger) => insertAt(key, before => insertRecipient(before, trigger, name, label)),
    reference: (target: MentionTarget, label: string, trigger: Trigger) => insert(before => insertMention(before, trigger, target, label)),
    referenceAt: (key: string, target: MentionTarget, label: string, trigger: Trigger) => insertAt(key, before => insertMention(before, trigger, target, label)),
    replaceFiles: (files: string[]) => edit(deps.key(), draft => ({ ...draft, archivos: files })),
    replaceFilesAt: (key: string, files: string[]) => edit(key, draft => ({ ...draft, archivos: files })),
    replaceAttached: (ids: string[]) => setAttached(ids),
    acceptSources: (ids: string[]) => setAttached(before => unirFuentes(before, ids)),
    configure: (configuration: DraftConfiguration, key = deps.key()) => edit(key, draft => ({ ...draft,
      configuration: { ...configuration, mode: configuration.mode ?? draft.configuration?.mode },
    })),
    handover: (provider: HandoverPending | null | undefined, key = deps.key()) => edit(key, draft => ({ ...draft, provider: provider ?? undefined })),
    invalidateProvider: (key: string, provider: string) => {
      const slot = slots.get(key);
      if (!slot || !untrack(slot.present[0])) return;
      const meta = untrack(slot.meta[0]);
      if (!meta.provider || meta.provider.from === provider) return;
      const { provider: _, ...rest } = meta;
      slot.meta[1](rest);
    },
    restoreSession: (key: string, excluded: string[]) => edit(key, draft => ({ ...draft, excludedSourceIds: excluded })),
    retryText: (text: string, mentions?: TaskMention[]) => edit(deps.key(), draft => ({ ...draft, input: text, task_mentions: mentions })),
    takeFiles: (key: string, files: string[]) => edit(key, draft => ({ ...draft, archivos: adjuntosSinMandar(draft.archivos, files) })),
    restoreFailed: (key: string, message: HistoryEntry, files: string[]) => edit(key, draft => ({
      ...(draft.input.trim() ? draft : { ...draft, input: message.text, task_mentions: message.task_mentions, recipients: message.recipients }),
      archivos: adjuntosDevueltos(draft.archivos, files),
    })),
    /** Un mensaje que no llegó a la cola vuelve a su caja, delante de lo que se escribió mientras tanto. */
    giveBack: (key: string, message: HistoryEntry, files: string[]) => edit(key, draft => {
      const later = draft.input ? editDraft(entry(draft), [message.text, draft.input].filter(Boolean).join("\n\n"), { start: 0, end: 0 }) : null;
      return { ...draft,
        input: later?.text ?? message.text,
        task_mentions: [...(message.task_mentions ?? []), ...(later?.task_mentions ?? [])],
        recipients: [...(message.recipients ?? []), ...(later?.recipients ?? [])],
        archivos: adjuntosDevueltos(draft.archivos, files),
      };
    }),
    sentSources: (key: string, ids: string[]) => edit(key, draft => ({ ...draft, sourceIds: draft.sourceIds.filter(id => !ids.includes(id)) })),
    continueFrom: (prompt: string, path: string, sources: string[], excluded: string[]) => edit(deps.key(), draft => ({ ...draft,
      input: [prompt, draft.input].filter(Boolean).join("\n\n"), archivos: [...draft.archivos, path],
      sourceIds: unirFuentes(draft.sourceIds, sources), excludedSourceIds: unirFuentes(draft.excludedSourceIds, excluded),
    })),
    promote,
    /**
     * Lo escrito acompaña a la persona al cambiar de carpeta en un chat nuevo. Si en la
     * de destino ya había algo a medias, cada borrador se queda en su carpeta: nada se pisa.
     */
    carry: (from: string, to: string) => {
      const written = (key: string) => {
        const draft = untrack(() => peek(key));
        return Boolean(draft && (draft.input.trim() || draft.archivos.length || draft.sourceIds.length));
      };
      if (from !== to && written(from) && !written(to)) promote(from, to);
    },
    drop: (key: string) => {
      mentionHistories.delete(key);
      const slot = slots.get(key);
      if (!slot || !untrack(slot.present[0])) return;
      batch(() => {
        slot.present[1](false);
        slot.input[1]("");
        slot.meta[1](EMPTY_META);
      });
    },
    reset: () => {
      epoch++;
      mentionHistories.clear();
      batch(() => {
        for (const slot of slots.values()) {
          slot.present[1](false);
          slot.input[1]("");
          slot.meta[1](EMPTY_META);
        }
      });
      setAttached([]);
      takeKept();
    },
    dispose: () => { disposed = true; epoch++; unkeep(); },
  };
}
