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

const MAX_LOCAL_REPLAY_BYTES = 64 * 1024;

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
  const [bannerError, setBannerError] = createSignal<string | null>(null);

  let hostEl: HTMLDivElement | undefined;
  let term: Terminal | undefined;
  let fit: FitAddon | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;
  let disposed = false;
  let bootGeneration = 0;
  const localBuffers = new Map<string, Uint8Array>();

  const appendLocalBuffer = (id: string, chunk: Uint8Array) => {
    const prev = localBuffers.get(id);
    if (!prev || chunk.byteLength >= MAX_LOCAL_REPLAY_BYTES) {
      localBuffers.set(id, chunk.slice(Math.max(0, chunk.byteLength - MAX_LOCAL_REPLAY_BYTES)));
      return;
    }
    const merged = new Uint8Array(prev.byteLength + chunk.byteLength);
    merged.set(prev, 0);
    merged.set(chunk, prev.byteLength);
    localBuffers.set(
      id,
      merged.byteLength > MAX_LOCAL_REPLAY_BYTES
        ? merged.slice(merged.byteLength - MAX_LOCAL_REPLAY_BYTES)
        : merged,
    );
  };

  const syncSize = () => {
    if (!term || !fit || !hostEl || hostEl.clientWidth < 40 || hostEl.clientHeight < 40) return;
    try {
      fit.fit();
      const sid = activeId();
      if (sid && term.cols > 0 && term.rows > 0) {
        void terminalResize({ sessionId: sid, cols: term.cols, rows: term.rows }).catch((err) => {
          if (!isUnknownCommand(err)) {
            setBannerError(err instanceof Error ? err.message : String(err));
          }
        });
      }
    } catch {
      // FitAddon puede lanzar mientras el contenedor no tiene layout aún.
    }
  };

  const selectSession = (id: string) => {
    setActiveId(id);
    setBannerError(null);
    term?.reset();
    const buf = localBuffers.get(id);
    if (buf && buf.byteLength > 0) {
      term?.write(buf);
    }
    syncSize();
    term?.focus();
  };

  const openNewSession = async (gen = bootGeneration) => {
    setErrorMsg(null);
    setBannerError(null);
    try {
      const cols = term?.cols && term.cols > 0 ? term.cols : 100;
      const rows = term?.rows && term.rows > 0 ? term.rows : 30;
      const info = await terminalOpen({ cols, rows });
      if (disposed || gen !== bootGeneration) return;
      if (info.replay_b64) {
        try {
          localBuffers.set(info.id, decodeBase64Bytes(info.replay_b64));
        } catch {
          // Ignorar replay corrupto.
        }
      }
      setSessions((prev) => [...prev.filter((s) => s.id !== info.id), info]);
      setStatus("ready");
      selectSession(info.id);
    } catch (err) {
      if (disposed || gen !== bootGeneration) return;
      if (isUnknownCommand(err)) {
        setStatus("unsupported");
        return;
      }
      if (sessions().length > 0) {
        setBannerError(err instanceof Error ? err.message : String(err));
      } else {
        setStatus("error");
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const closeSession = async (id: string) => {
    const gen = bootGeneration;
    setBannerError(null);
    try {
      await terminalClose(id);
    } catch (err) {
      if (disposed || gen !== bootGeneration) return;
      setBannerError(err instanceof Error ? err.message : String(err));
      return;
    }
    if (disposed || gen !== bootGeneration) return;
    localBuffers.delete(id);
    const remaining = sessions().filter((s) => s.id !== id);
    setSessions(remaining);
    if (activeId() === id) {
      const next = remaining[remaining.length - 1]?.id ?? null;
      if (next) {
        selectSession(next);
      } else {
        setActiveId(null);
        term?.reset();
        void openNewSession(gen);
      }
    }
  };

  const bootstrap = async () => {
    const gen = ++bootGeneration;
    setStatus("loading");
    setErrorMsg(null);
    setBannerError(null);
    localBuffers.clear();
    try {
      const existing = await terminalList();
      if (disposed || gen !== bootGeneration) return;
      for (const s of existing) {
        if (s.replay_b64) {
          try {
            localBuffers.set(s.id, decodeBase64Bytes(s.replay_b64));
          } catch {
            // Ignorar replay corrupto.
          }
        }
      }
      if (existing.length > 0) {
        setSessions(existing);
        setStatus("ready");
        selectSession(existing[0].id);
      } else {
        setSessions([]);
        setActiveId(null);
        await openNewSession(gen);
      }
    } catch (err) {
      if (disposed || gen !== bootGeneration) return;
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
      void terminalWrite({ sessionId: sid, dataB64: encodeUtf8Base64(chunk) }).catch((err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      });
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
      if (p.workspace && props.workspace && p.workspace !== props.workspace) return;
      if (p.kind === "output") {
        try {
          const bytes = decodeBase64Bytes(p.data_b64);
          appendLocalBuffer(p.id, bytes);
          if (p.id === activeId()) {
            term?.write(bytes);
          }
        } catch {
          // Ignorar trozo base64 inválido.
        }
      } else if (p.kind === "exit") {
        localBuffers.delete(p.id);
        setSessions((prev) => prev.filter((s) => s.id !== p.id));
        if (p.id === activeId()) {
          setActiveId(null);
          term?.writeln(`\r\n[${t("shell.terminal.exited")}]`);
        }
      }
    })
      .then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlisten = stop;
        }
      })
      .catch((err) => {
        if (!disposed) setBannerError(err instanceof Error ? err.message : String(err));
      });

    void bootstrap();

    onCleanup(() => {
      disposed = true;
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
          <div class="flex min-w-0 items-center gap-1" role="tablist" aria-label={t("shell.terminal.title")}>
            <For each={sessions()}>
              {(s, idx) => {
                const label = () => `#${idx() + 1} · ${s.shell.split("/").pop() || "sh"}`;
                return (
                  <div
                    class={cn(
                      "flex items-center gap-1 rounded px-2 py-0.5 text-xs",
                      activeId() === s.id
                        ? "bg-surface text-ink shadow-xs"
                        : "text-neutral-500 hover:text-ink",
                    )}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeId() === s.id}
                      class="border-0 bg-transparent p-0 text-xs text-inherit"
                      onClick={() => selectSession(s.id)}
                    >
                      {label()}
                    </button>
                    <button
                      type="button"
                      class="border-0 bg-transparent p-0 text-neutral-400 hover:text-ink"
                      aria-label={`${t("shell.terminal.close")} ${label()}`}
                      onClick={() => void closeSession(s.id)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </div>
                );
              }}
            </For>
          </div>
        </div>
        <button
          type="button"
          disabled={status() === "unsupported" || status() === "loading"}
          class="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-xs text-ink hover:bg-surface-muted disabled:opacity-40"
          onClick={() => void openNewSession()}
        >
          <Plus size={12} aria-hidden="true" />
          <span>{t("shell.terminal.new")}</span>
        </button>
      </div>

      <Show when={bannerError()}>
        {(msg) => (
          <div role="alert" class="flex shrink-0 items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-3 py-1 text-xs text-danger">
            <span>{msg()}</span>
            <button
              type="button"
              aria-label={t("shell.window.close")}
              class="border-0 bg-transparent text-xs underline"
              onClick={() => setBannerError(null)}
            >
              ×
            </button>
          </div>
        )}
      </Show>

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
            {t("common.part.retry")}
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
