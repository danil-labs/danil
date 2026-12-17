/**
 * Pantalla de cajón del núcleo: Navegador en vivo compartido con el agente.
 * Muestra el screencast CDP del Chromium de la VM/máquina (con perfil
 * persistente en disco) y reenvía clics, rueda y teclado a la misma sesión.
 */
import { ArrowLeft, ArrowRight, Globe, Power, RotateCw } from "lucide-solid";
import { Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import {
  browserClose,
  browserInput,
  browserNavigate,
  browserOpen,
  browserResize,
  browserStatus,
  isUnknownCommand,
  scaleViewportPoint,
  type BrowserEventPayload,
  type BrowserSessionInfo,
} from "../../../../engine-client/src/index.ts";
import { subscribeServiceEvent } from "../../../../host/src/serviceEvents.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, statusFromFailure } from "../../../../ui/src/Failure";
import { IconButton } from "../../../../ui/src/IconButton";
import { InlineErrorBanner } from "../../../../ui/src/InlineErrorBanner";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { ScreenBar, ScreenBarTitle } from "../../../../ui/src/ScreenBar";
import { ScreenState } from "../../../../ui/src/ScreenState";
import { StatusNote } from "../../../../ui/src/StatusNote";

function normalizeNavUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "https://danil.ai";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function mouseButtonOf(button: number): "left" | "middle" | "right" {
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return "left";
}

function modifiersOf(e: MouseEvent | KeyboardEvent | WheelEvent): number {
  let mask = 0;
  if (e.altKey) mask |= 1;
  if (e.ctrlKey) mask |= 2;
  if (e.metaKey) mask |= 4;
  if (e.shiftKey) mask |= 8;
  return mask;
}

export default function BrowserScreen(props: { workspace: string | null }) {
  const [session, setSession] = createSignal<BrowserSessionInfo | null>(null);
  const [urlInput, setUrlInput] = createSignal("https://danil.ai");
  const [frameSrc, setFrameSrc] = createSignal<string | null>(null);
  const [viewport, setViewport] = createSignal<{ width: number; height: number }>({
    width: 1280,
    height: 800,
  });
  const [status, setStatus] = createSignal<"loading" | "ready" | "closed" | "unsupported" | "error">("loading");
  const [errorMsg, setErrorMsg] = createSignal<string | null>(null);
  const [bannerError, setBannerError] = createSignal<string | null>(null);

  let stageEl: HTMLDivElement | undefined;
  let imgEl: HTMLImageElement | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;
  let disposed = false;
  let bootGeneration = 0;
  let dragging = false;
  let lastMoveAt = 0;

  const controlsDisabled = () => status() !== "ready" || !session();

  const measureStage = () => {
    const w = Math.max(320, Math.min(1920, Math.round(stageEl?.clientWidth || 1280)));
    const h = Math.max(240, Math.min(1200, Math.round(stageEl?.clientHeight || 800)));
    return { width: w, height: h };
  };

  const attachOrOpen = async () => {
    const gen = ++bootGeneration;
    setStatus("loading");
    setErrorMsg(null);
    setBannerError(null);
    try {
      const existing = await browserStatus();
      if (disposed || gen !== bootGeneration) return;
      const stageSize = measureStage();
      const info = existing ?? (await browserOpen({ ...stageSize, url: urlInput() }));
      if (disposed || gen !== bootGeneration) return;
      setSession(info);
      setUrlInput(info.url || "https://danil.ai");
      setViewport({ width: info.width || stageSize.width, height: info.height || stageSize.height });
      setStatus("ready");
      if (existing) {
        void browserResize({ sessionId: existing.session_id, ...stageSize }).catch((err) => {
          if (!disposed && session()?.session_id === existing.session_id) {
            setBannerError(err instanceof Error ? err.message : String(err));
          }
        });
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

  const runNavAction = (action: "back" | "forward" | "reload") => {
    const cur = session();
    if (!cur) return;
    const sid = cur.session_id;
    setBannerError(null);
    void browserNavigate({ sessionId: sid, action })
      .then((info) => {
        if (disposed || session()?.session_id !== sid) return;
        setSession(info);
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(err instanceof Error ? err.message : String(err));
      });
  };

  const submitUrl = (e: Event) => {
    e.preventDefault();
    const cur = session();
    if (!cur) return;
    const sid = cur.session_id;
    const target = normalizeNavUrl(urlInput());
    setUrlInput(target);
    setBannerError(null);
    void browserNavigate({ sessionId: sid, action: "goto", url: target })
      .then((info) => {
        if (disposed || session()?.session_id !== sid) return;
        setSession(info);
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(err instanceof Error ? err.message : String(err));
      });
  };

  const closeCurrent = () => {
    const cur = session();
    if (!cur) return;
    const sid = cur.session_id;
    setBannerError(null);
    void browserClose(sid)
      .then(() => {
        if (disposed || session()?.session_id !== sid) return;
        setSession(null);
        setFrameSrc(null);
        setStatus("closed");
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(err instanceof Error ? err.message : String(err));
      });
  };

  const pointOf = (e: MouseEvent) => {
    const el = imgEl ?? stageEl;
    if (!el) return { x: 0, y: 0 };
    const vp = viewport();
    return scaleViewportPoint(e.clientX, e.clientY, el.getBoundingClientRect(), vp.width, vp.height);
  };

  const sendInput = (input: Parameters<typeof browserInput>[0]["input"]) => {
    const cur = session();
    if (!cur || status() !== "ready") return;
    void browserInput({ sessionId: cur.session_id, input }).catch((err) => {
      setBannerError(err instanceof Error ? err.message : String(err));
    });
  };

  const onMouseDown = (e: MouseEvent) => {
    if (controlsDisabled()) return;
    stageEl?.focus();
    dragging = true;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: e.detail || 1,
      modifiers: modifiersOf(e),
    });
  };

  const onMouseUp = (e: MouseEvent) => {
    if (controlsDisabled()) return;
    dragging = false;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: 1,
      modifiers: modifiersOf(e),
    });
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!dragging || controlsDisabled()) return;
    const now = performance.now();
    if (now - lastMoveAt < 50) return;
    lastMoveAt = now;
    const pt = pointOf(e);
    sendInput({
      kind: "mouse",
      event_type: "mouseMoved",
      x: pt.x,
      y: pt.y,
      modifiers: modifiersOf(e),
    });
  };

  const onWheel = (e: WheelEvent) => {
    if (controlsDisabled()) return;
    e.preventDefault();
    const pt = pointOf(e);
    sendInput({
      kind: "wheel",
      x: pt.x,
      y: pt.y,
      delta_x: Math.round(e.deltaX),
      delta_y: Math.round(e.deltaY),
      modifiers: modifiersOf(e),
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (controlsDisabled()) return;
    e.preventDefault();
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (printable) {
      sendInput({ kind: "text", text: e.key });
      return;
    }
    sendInput({
      kind: "key",
      event_type: "keyDown",
      key: e.key,
      code: e.code,
      modifiers: modifiersOf(e),
      ...(e.keyCode ? { windows_virtual_key_code: e.keyCode } : {}),
    });
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (controlsDisabled()) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
    sendInput({
      kind: "key",
      event_type: "keyUp",
      key: e.key,
      code: e.code,
      modifiers: modifiersOf(e),
      ...(e.keyCode ? { windows_virtual_key_code: e.keyCode } : {}),
    });
  };

  onMount(() => {
    unlisten = subscribeServiceEvent<BrowserEventPayload>(
      "browser",
      (p) => {
        if (!p || typeof p !== "object") return;
        if (p.workspace && props.workspace && p.workspace !== props.workspace) return;
        const cur = session();
        if (!cur || p.session_id !== cur.session_id) return;

        if (p.kind === "frame" && typeof p.data_b64 === "string") {
          setFrameSrc(`data:image/jpeg;base64,${p.data_b64}`);
          if (p.width > 0 && p.height > 0) setViewport({ width: p.width, height: p.height });
          if (p.url && document.activeElement?.tagName !== "INPUT") setUrlInput(p.url);
          if (p.url || p.title !== undefined) {
            setSession((prev) =>
              prev && prev.session_id === p.session_id
                ? { ...prev, url: p.url || prev.url, title: p.title ?? prev.title }
                : prev,
            );
          }
        } else if (p.kind === "state") {
          if (p.url && document.activeElement?.tagName !== "INPUT") setUrlInput(p.url);
          setSession((prev) =>
            prev && prev.session_id === p.session_id
              ? { ...prev, url: p.url || prev.url, title: p.title ?? prev.title }
              : prev,
          );
        } else if (p.kind === "closed") {
          setSession(null);
          setFrameSrc(null);
          setStatus("closed");
        }
      },
      (err) => {
        setBannerError(err instanceof Error ? err.message : String(err));
      },
    );

    const ro = new ResizeObserver(() => {
      const cur = session();
      if (!cur || status() !== "ready") return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const latest = session();
        if (!latest || status() !== "ready") return;
        const next = measureStage();
        setViewport(next);
        void browserResize({ sessionId: latest.session_id, ...next }).catch((err) => {
          setBannerError(err instanceof Error ? err.message : String(err));
        });
      }, 220);
    });
    if (stageEl) ro.observe(stageEl);

    void attachOrOpen();

    onCleanup(() => {
      disposed = true;
      if (resizeTimer) clearTimeout(resizeTimer);
      ro.disconnect();
      unlisten?.();
    });
  });

  createEffect(
    on(
      () => props.workspace,
      (ws, prev) => {
        if (prev !== undefined && ws !== prev) {
          setFrameSrc(null);
          setSession(null);
          void attachOrOpen();
        }
      },
    ),
  );

  const failure = () => asFailure(errorMsg() ? new Error(errorMsg()!) : null);

  return (
    <div class="flex h-full min-h-0 w-full min-w-0 flex-col bg-surface" data-core-screen="browser">
      <ScreenBar>
        <ScreenBarTitle icon={<Globe size={14} aria-hidden="true" />}>{t("shell.browser.title")}</ScreenBarTitle>
        <IconButton label={t("shell.browser.back")} disabled={controlsDisabled()} onClick={() => runNavAction("back")}>
          <ArrowLeft size={14} aria-hidden="true" />
        </IconButton>
        <IconButton label={t("shell.browser.forward")} disabled={controlsDisabled()} onClick={() => runNavAction("forward")}>
          <ArrowRight size={14} aria-hidden="true" />
        </IconButton>
        <IconButton label={t("shell.browser.reload")} disabled={controlsDisabled()} onClick={() => runNavAction("reload")}>
          <RotateCw size={13} aria-hidden="true" />
        </IconButton>
        <form class="flex min-w-0 flex-1 items-center" onSubmit={submitUrl}>
          <Input
            density="sm"
            disabled={controlsDisabled()}
            value={urlInput()}
            onInput={(e) => setUrlInput(e.currentTarget.value)}
            aria-label={t("shell.browser.url")}
            spellcheck={false}
            autocomplete="off"
          />
        </form>
        <Show when={session()}>
          <Badge class="hidden sm:inline-flex">{t("shell.browser.shared_session")}</Badge>
        </Show>
        <IconButton label={t("shell.browser.close")} disabled={controlsDisabled()} onClick={closeCurrent}>
          <Power size={13} aria-hidden="true" />
        </IconButton>
      </ScreenBar>

      <InlineErrorBanner message={bannerError()} onDismiss={() => setBannerError(null)} />

      <Show when={status() === "unsupported"}>
        <ScreenState>{t("shell.browser.unsupported")}</ScreenState>
      </Show>

      <Show when={status() === "closed"}>
        <ScreenState
          action={
            <Button variant="secondary" size="sm" onClick={() => void attachOrOpen()}>
              {t("shell.browser.reopen")}
            </Button>
          }
        >
          {t("shell.browser.closed")}
        </ScreenState>
      </Show>

      <Show when={status() === "error"}>
        <ScreenState
          role="alert"
          action={
            <Button variant="secondary" size="sm" onClick={() => void attachOrOpen()}>
              {t("common.part.retry")}
            </Button>
          }
        >
          <StatusNote status={statusFromFailure(failure())} />
        </ScreenState>
      </Show>

      <div
        ref={stageEl}
        tabIndex={0}
        role="application"
        aria-label={t("shell.browser.canvas_label")}
        class={cn(
          "relative min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-surface-muted outline-none select-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
          status() === "loading" || status() === "ready" ? "flex" : "hidden",
        )}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        onMouseMove={onMouseMove}
        onMouseLeave={() => {
          dragging = false;
        }}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Show
          when={frameSrc()}
          fallback={
            <div class="text-ui text-neutral-500" role="status">
              {session() ? t("shell.browser.connecting") : t("shell.browser.starting")}
            </div>
          }
        >
          {(src) => (
            <img
              ref={imgEl}
              src={src()}
              alt={t("shell.browser.title")}
              draggable={false}
              class="max-h-full max-w-full cursor-pointer object-contain"
            />
          )}
        </Show>
      </div>
    </div>
  );
}
