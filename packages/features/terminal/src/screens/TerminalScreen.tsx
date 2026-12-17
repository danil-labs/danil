/**
 * Pantalla de cajón del núcleo: Terminal interactiva (xterm.js) conectada a una
 * sesión PTY real en la máquina/VM del workspace vía motor y relay.
 */
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { Plus, Terminal as TerminalIcon, X } from "lucide-solid";
import { For, Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import {
  decodeBase64Bytes,
  encodeUtf8Base64,
  isUnknownCommand,
  terminalClose,
  terminalList,
  terminalOpen,
  terminalResize,
  terminalWrite,
  type TerminalEventPayload,
  type TerminalSessionInfo,
} from "../../../../engine-client/src/index.ts";
import { listen } from "../../../../host/src/serviceEvents.ts";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";

function readTerminalTheme() {
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue("--surface").trim() || "#111214";
  const fg = cs.getPropertyValue("--ink").trim() || "#e5e7eb";
  const muted = cs.getPropertyValue("--neutral-500").trim() || "#8b949e";
  const accent = cs.getPropertyValue("--accent").trim() || "#3b82f6";
  return {
    background: bg,
    foreground: fg,
    cursor: accent,
    cursorAccent: bg,
    selectionBackground: "rgba(59, 130, 246, 0.28)",
    black: "#1f242c",
    brightBlack: muted,
    white: fg,
  };
}

export default function TerminalScreen(props: { workspace: string | null }) {
  const [sessions, setSessions] = createSignal<TerminalSessionInfo[]>([]);
  const [activeId, setActiveId] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<"loading" | "ready" | "unsupported" | "error">("loading");
  const [errorMsg, setErrorMsg] = createSignal<string | null>(null);

  let hostEl: HTMLDivElement | undefined;
  let term: Terminal | undefined;
  let fit: FitAddon | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;

  const syncSize = () => {
    if (!term || !fit || !hostEl || hostEl.clientWidth < 40 || hostEl.clientHeight < 40) return;
    try {
      fit.fit();
      const sid = activeId();
      if (sid && term.cols > 0 && term.rows > 0) {
        void terminalResize({ session_id: sid, cols: term.cols, rows: term.rows }).catch(() => {});
      }
    } catch {
      // FitAddon puede lanzar mientras el contenedor no tiene layout aún.
    }
  };

  const openNewSession = async () => {
    setErrorMsg(null);
    try {
      const cols = term?.cols && term.cols > 0 ? term.cols : 100;
      const rows = term?.rows && term.rows > 0 ? term.rows : 30;
      const info = await terminalOpen({ cols, rows });
      setSessions((prev) => [...prev.filter((s) => s.session_id !== info.session_id), info]);
      setActiveId(info.session_id);
      setStatus("ready");
      term?.reset();
      term?.focus();
    } catch (err) {
      if (isUnknownCommand(err)) {
        setStatus("unsupported");
        return;
      }
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const closeSession = async (id: string) => {
    await terminalClose(id).catch(() => {});
    const remaining = sessions().filter((s) => s.session_id !== id);
    setSessions(remaining);
    if (activeId() === id) {
      const next = remaining[remaining.length - 1]?.session_id ?? null;
      setActiveId(next);
      term?.reset();
      if (!next) void openNewSession();
    }
  };

  const bootstrap = async () => {
    setStatus("loading");
    setErrorMsg(null);
    try {
      const existing = await terminalList();
      if (existing.length > 0) {
        setSessions(existing);
        setActiveId(existing[0].session_id);
        setStatus("ready");
        syncSize();
        term?.focus();
      } else {
        await openNewSession();
      }
    } catch (err) {
      if (isUnknownCommand(err)) {
        setStatus("unsupported");
        return;
      }
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  onMount(() => {
    term = new Terminal({
      cursorBlink: true,
      fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
      fontSize: 13,
      lineHeight: 1.3,
      theme: readTerminalTheme(),
      scrollback: 5000,
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    if (hostEl) {
      term.open(hostEl);
      syncSize();
    }

    const dataSub = term.onData((chunk) => {
      const sid = activeId();
      if (!sid) return;
      void terminalWrite({ session_id: sid, data_b64: encodeUtf8Base64(chunk) }).catch(() => {});
    });

    const ro = new ResizeObserver(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(syncSize, 80);
    });
    if (hostEl) ro.observe(hostEl);

    const themeObserver = new MutationObserver(() => {
      if (term) term.options.theme = readTerminalTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-light-style", "data-dark-style", "style"],
    });

    void listen<TerminalEventPayload>("terminal", (event) => {
      const p = event.payload;
      if (!p || typeof p !== "object") return;
      if (p.kind === "output" && p.session_id === activeId()) {
        try {
          term?.write(decodeBase64Bytes(p.data_b64));
        } catch {
          // Ignorar trozo mal formado.
        }
      } else if (p.kind === "exit") {
        setSessions((prev) => prev.filter((s) => s.session_id !== p.session_id));
        if (p.session_id === activeId()) {
          term?.writeln(`\r\n[${t("shell.terminal.exited")}]`);
        }
      }
    }).then((stop) => {
      unlisten = stop;
    });

    void bootstrap();

    onCleanup(() => {
      if (resizeTimer) clearTimeout(resizeTimer);
      dataSub.dispose();
      ro.disconnect();
      themeObserver.disconnect();
      unlisten?.();
      term?.dispose();
    });
  });

  createEffect(
    on(
      () => props.workspace,
      (ws, prev) => {
        if (prev !== undefined && ws !== prev) {
          term?.reset();
          void bootstrap();
        }
      },
    ),
  );

  return (
    <div
      class="flex h-full min-h-0 w-full min-w-0 flex-col bg-surface text-ink"
      data-core-screen="terminal"
    >
      <div class="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-surface-muted/40 px-3 py-1.5">
        <div class="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          <TerminalIcon size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
          <span class="shrink-0 text-xs font-medium">{t("shell.terminal.title")}</span>
          <For each={sessions()}>
            {(s, idx) => (
              <div
                class={cn(
                  "flex items-center gap-1 rounded px-2 py-0.5 text-xs",
                  activeId() === s.session_id
                    ? "bg-surface text-ink shadow-xs"
                    : "text-neutral-500 hover:text-ink",
                )}
              >
                <button
                  type="button"
                  class="border-0 bg-transparent p-0 text-xs text-inherit"
                  onClick={() => {
                    setActiveId(s.session_id);
                    term?.focus();
                  }}
                >
                  #{idx() + 1} · {s.shell.split("/").pop() || "sh"}
                </button>
                <button
                  type="button"
                  class="border-0 bg-transparent p-0 text-neutral-400 hover:text-ink"
                  aria-label={t("shell.terminal.close")}
                  onClick={() => void closeSession(s.session_id)}
                >
                  <X size={12} />
                </button>
              </div>
            )}
          </For>
        </div>
        <button
          type="button"
          class="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-xs text-ink hover:bg-surface-muted"
          onClick={() => void openNewSession()}
        >
          <Plus size={12} aria-hidden="true" />
          <span>{t("shell.terminal.new")}</span>
        </button>
      </div>

      <Show when={status() === "unsupported"}>
        <div class="flex flex-1 items-center justify-center p-6 text-center text-xs text-neutral-500">
          {t("shell.terminal.unsupported")}
        </div>
      </Show>

      <Show when={status() === "error"}>
        <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-danger">
          <span>{errorMsg() || t("common.failure.generic")}</span>
          <button
            type="button"
            class="rounded-md border border-border bg-surface px-3 py-1 text-xs text-ink"
            onClick={() => void bootstrap()}
          >
            {t("common.retry")}
          </button>
        </div>
      </Show>

      <div
        ref={hostEl}
        class={cn(
          "min-h-0 min-w-0 flex-1 overflow-hidden p-2",
          status() === "unsupported" || status() === "error" ? "hidden" : "block",
        )}
      />
    </div>
  );
}
