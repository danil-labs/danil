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
import { subscribeServiceEvent } from "../../../../host/src/serviceEvents.ts";
import { BarButton } from "../../../../ui/src/BarButton";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure } from "../../../../ui/src/Failure";
import { IconButton } from "../../../../ui/src/IconButton";
import { InlineErrorBanner } from "../../../../ui/src/InlineErrorBanner";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { ScreenBar, ScreenBarTitle } from "../../../../ui/src/ScreenBar";
import { ScreenState } from "../../../../ui/src/ScreenState";
import { StatusNote } from "../../../../ui/src/StatusNote";

const MAX_LOCAL_REPLAY_BYTES = 64 * 1024;

/**
 * Los colores de xterm salen de la segunda capa (`--color-terminal-*`), la que
 * elige el workspace en `terminal_theme` (`styles/terminal.css`). xterm pinta en
 * su propio lienzo y no lee clases: se leen los tokens ya resueltos.
 */
function readTerminalTheme() {
  const cs = getComputedStyle(document.documentElement);
  const token = (name: string) => cs.getPropertyValue(`--color-terminal${name}`).trim() || undefined;
  const background = token("");
  return {
    background,
    foreground: token("-text"),
    cursor: token("-accent"),
    cursorAccent: background,
    selectionBackground: token("-line"),
    brightBlack: token("-muted"),
    red: token("-error"),
    green: token("-ok"),
    yellow: token("-warn"),
  };
}

function readMonoFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace";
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
      fontFamily: readMonoFont(),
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
      attributeFilter: ["data-theme", "data-light-style", "data-dark-style", "data-terminal-theme", "style"],
    });

    unlisten = subscribeServiceEvent<TerminalEventPayload>(
      "terminal",
      (p) => {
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
      },
      (err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      },
    );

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

  const failure = () => asFailure(errorMsg() ? new Error(errorMsg()!) : null);

  return (
    <div class="flex h-full min-h-0 w-full min-w-0 flex-col bg-surface" data-core-screen="terminal">
      <ScreenBar>
        <ScreenBarTitle icon={<TerminalIcon size={14} aria-hidden="true" />}>{t("shell.terminal.title")}</ScreenBarTitle>
        <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto" role="tablist" aria-label={t("shell.terminal.title")}>
          <For each={sessions()}>
            {(s, idx) => {
              const label = () => `#${idx() + 1} · ${(s.shell ?? "").split("/").pop() || "sh"}`;
              return (
                <span class="inline-flex shrink-0 items-center">
                  <BarButton role="tab" pressed={activeId() === s.id} onClick={() => selectSession(s.id)}>
                    {label()}
                  </BarButton>
                  <IconButton label={`${t("shell.terminal.close")} ${label()}`} onClick={() => void closeSession(s.id)}>
                    <X size={12} aria-hidden="true" />
                  </IconButton>
                </span>
              );
            }}
          </For>
        </div>
        <Button
          variant="ghost"
          size="compact"
          class="gap-1.5"
          disabled={status() === "unsupported" || status() === "loading"}
          onClick={() => void openNewSession()}
        >
          <Plus size={13} aria-hidden="true" />
          {t("shell.terminal.new")}
        </Button>
      </ScreenBar>

      <InlineErrorBanner message={bannerError()} onDismiss={() => setBannerError(null)} />

      <Show when={status() === "unsupported"}>
        <ScreenState>{t("shell.terminal.unsupported")}</ScreenState>
      </Show>

      <Show when={status() === "error"}>
        <ScreenState
          role="alert"
          action={
            <Button variant="secondary" size="sm" onClick={() => void bootstrap()}>
              {t("common.part.retry")}
            </Button>
          }
        >
          <StatusNote status={statusFromFailure(failure())} />
        </ScreenState>
      </Show>

      <div
        ref={hostEl}
        class={cn(
          "min-h-0 min-w-0 flex-1 overflow-hidden bg-terminal p-2",
          status() === "unsupported" || status() === "error" ? "hidden" : "block",
        )}
      />
    </div>
  );
}
