import { Bot, Globe, History, PanelTop, Search } from "lucide-solid";
import { For, Show, createMemo, createSignal } from "solid-js";
import { leerPref } from "../../../../session/src/prefs";
import { Input } from "../../../../ui/src/Input";
import { Pressable } from "../../../../ui/src/Pressable";
import { isSearchEngine, resolveAddress, SEARCH_ENGINE_PREF, type SearchEngine } from "../../../../ui/src/lib/browserAddress";
import { t } from "../../../../ui/src/lib/i18n";
import type { AddressSuggestion } from "../../../../ui/src/lib/taskLinks";
import { cn } from "../../../../ui/src/lib/utils";

/** The search engine chosen in Settings › General (Google unless changed); read when the bar submits. */
export const chosenEngine = (): SearchEngine => {
  const saved = leerPref<unknown>(SEARCH_ENGINE_PREF, "google");
  return isSearchEngine(saved) ? saved : "google";
};

type Row =
  | { kind: "suggestion"; suggestion: AddressSuggestion }
  | { kind: "ask"; text: string };

const GROUP_TITLE: Record<AddressSuggestion["group"], () => string> = {
  task: () => t("shell.browser.suggest.task"),
  recent: () => t("shell.browser.suggest.recent"),
  tabs: () => t("shell.browser.suggest.tabs"),
};

const GROUP_ICON = { task: Globe, recent: History, tabs: PanelTop } as const;

/**
 * The Browser's address bar: an address opens, anything else is searched (`browserAddress.ts`).
 * While typing, a menu below suggests this task's links, recent pages and open tabs, and last
 * «Pregúntale al agente», which puts the text in the task's composer without sending it.
 */
export function AddressBar(props: {
  value: string;
  disabled: boolean;
  onInput: (value: string) => void;
  /** The resolved URL to open. */
  onGo: (url: string) => void;
  suggestions?: (typed: string) => AddressSuggestion[];
  onAskAgent?: (text: string) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [typed, setTyped] = createSignal("");
  const [highlight, setHighlight] = createSignal(-1);
  const rows = createMemo((): Row[] => {
    if (!open()) return [];
    const list: Row[] = (props.suggestions?.(typed()) ?? []).map((suggestion) => ({ kind: "suggestion", suggestion }));
    const text = typed().trim();
    if (text && props.onAskAgent) list.push({ kind: "ask", text });
    return list;
  });
  const close = () => {
    setOpen(false);
    setHighlight(-1);
  };
  const choose = (row: Row) => {
    close();
    if (row.kind === "ask") props.onAskAgent?.(row.text);
    else props.onGo(row.suggestion.url);
  };
  const submit = (event: Event) => {
    event.preventDefault();
    const row = rows()[highlight()];
    if (row) return choose(row);
    close();
    props.onGo(resolveAddress(props.value, chosenEngine()));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const count = rows().length;
    if (event.key === "Escape" && open()) {
      event.preventDefault();
      close();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && count > 0) {
      event.preventDefault();
      setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      // -1 is the typed text itself: the arrows go around the list through it.
      const next = highlight() + step;
      setHighlight(next < -1 ? count - 1 : next >= count ? -1 : next);
    }
  };
  return (
    <form class="relative flex min-w-0 flex-1 items-center" onSubmit={submit} data-address-bar="">
      <Input
        density="sm"
        disabled={props.disabled}
        value={props.value}
        placeholder={t("shell.browser.placeholder")}
        onFocus={(e) => { setTyped(""); setOpen(true); e.currentTarget.select(); }}
        onBlur={close}
        onInput={(e) => {
          props.onInput(e.currentTarget.value);
          setTyped(e.currentTarget.value);
          setHighlight(-1);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        aria-label={t("shell.browser.url")}
        aria-autocomplete="list"
        aria-expanded={rows().length > 0}
        role="combobox"
        spellcheck={false}
        autocomplete="off"
      />
      <Show when={rows().length > 0}>
        <div role="listbox" aria-label={t("shell.browser.suggest.label")} data-address-suggestions=""
          class="absolute inset-x-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded-lg border border-border bg-surface-raised p-1 shadow-md">
          <For each={rows()}>{(row, index) => {
            const first = () => {
              const previous = rows()[index() - 1];
              if (row.kind !== "suggestion") return true;
              return !previous || previous.kind !== "suggestion" || previous.suggestion.group !== row.suggestion.group;
            };
            return (
              <>
                <Show when={row.kind === "suggestion" && first()}>
                  <div class="px-2 pt-1.5 pb-0.5 text-caption font-semibold text-neutral-500">
                    {row.kind === "suggestion" ? GROUP_TITLE[row.suggestion.group]() : ""}
                  </div>
                </Show>
                <Show when={row.kind === "ask" && index() > 0}><div class="my-1 h-px bg-border" /></Show>
                <Pressable role="option" aria-selected={highlight() === index()}
                  data-address-option={row.kind === "ask" ? "ask" : row.suggestion.group}
                  class={cn("flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-label text-neutral-950 hover:bg-neutral-950/5",
                    highlight() === index() && "bg-neutral-950/5")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(row)}>
                  <Show when={row.kind === "suggestion" ? row.suggestion : null} fallback={
                    <>
                      <Bot size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
                      <span class="shrink-0 font-medium">{t("shell.browser.suggest.ask")}</span>
                      <span class="min-w-0 truncate text-neutral-500">{row.kind === "ask" ? `«${row.text}»` : ""}</span>
                    </>
                  }>
                    {(suggestion) => {
                      // A search reads as one («Buscar: ballena»), not as an address.
                      const Icon = suggestion().query ? Search : GROUP_ICON[suggestion().group];
                      return (
                        <>
                          <Icon size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
                          <span class="min-w-0 truncate">
                            {suggestion().query ? t("shell.browser.search_for", { query: suggestion().query! }) : suggestion().label}
                          </span>
                          <span class="ml-auto min-w-0 max-w-[45%] shrink truncate text-caption text-neutral-500">{suggestion().url}</span>
                        </>
                      );
                    }}
                  </Show>
                </Pressable>
              </>
            );
          }}</For>
        </div>
      </Show>
    </form>
  );
}
