import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { keepBeforeReload } from "../../../../ui/src/lib/new-version.ts";
import type { TextEdit } from "../../../../ui/src/lib/taskMentions";

export const isSpecialComposerText = (text: string): boolean =>
  text.includes("@") || text.includes("/") || text.startsWith("!");

/**
 * Mantiene el tecleo cotidiano sin disparar la reactividad del borrador en cada letra:
 * el `<textarea>` conserva el texto mientras no haya marcadores ni referencias, y solo
 * sincroniza el estado reactivo al cruzar vacío/no-vacío, perder foco, pausar o mandar.
 */
export function createChatComposerBuffer(options: {
  input: () => string;
  conversation: () => string;
  draftKey?: () => string | undefined;
  getElement: () => HTMLTextAreaElement | undefined;
  onInput: (value: string, inputType?: string, edit?: TextEdit) => void;
  onFlushDraft?: (key: string, value: string) => void;
  debounceMs?: number;
}) {
  let dirtyText: string | null = null;
  let dirtyKey: string | undefined;
  let lastCommitted = untrack(options.input);
  let lastWasSpecial = isSpecialComposerText(lastCommitted);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const [hasText, setHasText] = createSignal(Boolean(lastCommitted.trim()));
  const debounceMs = options.debounceMs ?? 400;

  const cancelTimer = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  };

  const syncDom = (next: string) => {
    const el = options.getElement();
    if (el && el.value !== next) el.value = next;
  };

  const read = () => (dirtyText !== null ? dirtyText : untrack(options.input));
  const isTrackingCaret = () => lastWasSpecial || isSpecialComposerText(read());
  const needsSync = (valor: string, hasRefs: boolean, inputType: string | undefined, menuOpen: boolean) =>
    hasRefs || menuOpen || Boolean(inputType?.startsWith("history")) || lastWasSpecial || isSpecialComposerText(valor);

  const flush = (): boolean => {
    cancelTimer();
    if (dirtyText === null) return false;
    const text = dirtyText;
    dirtyText = null;
    dirtyKey = undefined;
    lastCommitted = text;
    lastWasSpecial = isSpecialComposerText(text);
    setHasText(Boolean(text.trim()));
    options.onInput(text);
    return true;
  };

  const stage = (valor: string) => {
    if (dirtyText === null) dirtyKey = options.draftKey?.();
    dirtyText = valor;
    lastWasSpecial = false;
    setHasText(Boolean(valor.trim()));
    cancelTimer();
    timer = setTimeout(() => {
      timer = undefined;
      flush();
    }, debounceMs);
  };

  const commit = (valor: string, inputType?: string, edit?: TextEdit) => {
    cancelTimer();
    dirtyText = null;
    dirtyKey = undefined;
    lastWasSpecial = isSpecialComposerText(valor);
    lastCommitted = valor;
    setHasText(Boolean(valor.trim()));
    options.onInput(valor, inputType, edit);
  };

  const clear = () => {
    cancelTimer();
    dirtyText = null;
    dirtyKey = undefined;
    lastWasSpecial = false;
    lastCommitted = "";
    setHasText(false);
    syncDom("");
    if (untrack(options.input) !== "") options.onInput("");
  };

  let prevScope: readonly [string, string | undefined] | undefined;
  createEffect(() => {
    const conv = options.conversation();
    const key = options.draftKey?.();
    const next = options.input();
    const scopeChanged = prevScope !== undefined && (prevScope[0] !== conv || prevScope[1] !== key);
    prevScope = [conv, key];
    if (scopeChanged) {
      if (dirtyText !== null) {
        cancelTimer();
        const staged = dirtyText;
        const stagedKey = dirtyKey;
        dirtyText = null;
        dirtyKey = undefined;
        if (stagedKey !== undefined && options.onFlushDraft) options.onFlushDraft(stagedKey, staged);
      }
      lastCommitted = next;
      lastWasSpecial = isSpecialComposerText(next);
      setHasText(Boolean(next.trim()));
      syncDom(next);
      return;
    }
    if (dirtyText === null && next === lastCommitted) {
      setHasText(Boolean(next.trim()));
      lastWasSpecial = isSpecialComposerText(next);
      return;
    }
    cancelTimer();
    dirtyText = null;
    dirtyKey = undefined;
    lastCommitted = next;
    lastWasSpecial = isSpecialComposerText(next);
    setHasText(Boolean(next.trim()));
    syncDom(next);
  });

  const unkeep = keepBeforeReload(() => {
    flush();
  });
  const onHide = () => {
    if (typeof document !== "undefined" && document.hidden) flush();
  };
  const onPageHide = () => {
    flush();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onHide);
  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide);
  onCleanup(() => {
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onHide);
    if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide);
    unkeep();
    cancelTimer();
    if (dirtyText !== null) {
      const staged = dirtyText;
      const stagedKey = dirtyKey;
      dirtyText = null;
      dirtyKey = undefined;
      if (stagedKey !== undefined && options.onFlushDraft) options.onFlushDraft(stagedKey, staged);
      else options.onInput(staged);
    }
  });

  return { clear, commit, flush, hasText, isTrackingCaret, needsSync, read, stage };
}
