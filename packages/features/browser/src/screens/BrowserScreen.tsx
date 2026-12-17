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
import { listen } from "../../../../host/src/serviceEvents.ts";
import { t } from "../../../../ui/src/lib/i18n";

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
  const [status, setStatus] = createSignal<"loading" | "ready" | "unsupported" | "error">("loading");
  const [errorMsg, setErrorMsg] = createSignal<string | null>(null);

  let stageEl: HTMLDivElement | undefined;
  let imgEl: HTMLImageElement | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;
  let dragging = false;
  let lastMoveAt = 0;

  const measureStage = () => {
    const w = Math.max(320, Math.min(1920, Math.round(stageEl?.clientWidth || 1280)));
    const h = Math.max(240, Math.min(1200, Math.round(stageEl?.clientHeight || 800)));
    return { width: w, height: h };
  };

  const attachOrOpen = async () => {
    setStatus("loading");
    setErrorMsg(null);
    try {
      const existing = await browserStatus();
      const info = existing ?? (await browserOpen({ ...measureStage(), url: urlInput() }));
      setSession(info);
      setUrlInput(info.url || "https://danil.ai");
      setViewport({ width: info.width || 1280, height: info.height || 800 });
      setStatus("ready");
    } catch (err) {
      if (isUnknownCommand(err)) {
        setStatus("unsupported");
        return;
      }
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const submitUrl = (e: Event) => {
    e.preventDefault();
    const target = normalizeNavUrl(urlInput());
    setUrlInput(target);
    void browserNavigate({ url: target })
      .then((info) => {
        if (info) setSession(info);
      })
      .catch((err) => setErrorMsg(err instanceof Error ? err.message : String(err)));
  };

  const pointOf = (e: MouseEvent) => {
    const el = imgEl ?? stageEl;
    if (!el) return { x: 0, y: 0 };
    const vp = viewport();
    return scaleViewportPoint(e.clientX, e.clientY, el.getBoundingClientRect(), vp.width, vp.height);
  };

  const onMouseDown = (e: MouseEvent) => {
    if (status() !== "ready") return;
    stageEl?.focus();
    dragging = true;
    const pt = pointOf(e);
    void browserInput({
      kind: "mousePressed",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: e.detail || 1,
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  const onMouseUp = (e: MouseEvent) => {
    if (status() !== "ready") return;
    dragging = false;
    const pt = pointOf(e);
    void browserInput({
      kind: "mouseReleased",
      x: pt.x,
      y: pt.y,
      button: mouseButtonOf(e.button),
      click_count: 1,
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!dragging || status() !== "ready") return;
    const now = performance.now();
    if (now - lastMoveAt < 50) return;
    lastMoveAt = now;
    const pt = pointOf(e);
    void browserInput({
      kind: "mouseMoved",
      x: pt.x,
      y: pt.y,
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  const onWheel = (e: WheelEvent) => {
    if (status() !== "ready") return;
    e.preventDefault();
    const pt = pointOf(e);
    void browserInput({
      kind: "mouseWheel",
      x: pt.x,
      y: pt.y,
      delta_x: Math.round(e.deltaX),
      delta_y: Math.round(e.deltaY),
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (status() !== "ready") return;
    e.preventDefault();
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    void browserInput({
      kind: printable ? "char" : "keyDown",
      key: e.key,
      code: e.code,
      text: printable ? e.key : undefined,
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (status() !== "ready") return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
    void browserInput({
      kind: "keyUp",
      key: e.key,
      code: e.code,
      modifiers: modifiersOf(e),
    }).catch(() => {});
  };

  onMount(() => {
    void listen<BrowserEventPayload>("browser", (event) => {
      const p = event.payload;
      if (!p || typeof p !== "object") return;
      if (p.kind === "frame" && typeof p.data_b64 === "string") {
        setFrameSrc(`data:image/jpeg;base64,${p.data_b64}`);
        if (p.width > 0 && p.height > 0) setViewport({ width: p.width, height: p.height });
        if (p.url && document.activeElement?.tagName !== "INPUT") setUrlInput(p.url);
        setStatus("ready");
      } else if (p.kind === "navigated" && p.url) {
        if (document.activeElement?.tagName !== "INPUT") setUrlInput(p.url);
      } else if (p.kind === "closed") {
        setSession(null);
        setFrameSrc(null);
      }
    }).then((stop) => {
      unlisten = stop;
    });

    const ro = new ResizeObserver(() => {
      if (status() !== "ready") return;
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const next = measureStage();
        setViewport(next);
        void browserResize(next).catch(() => {});
      }, 220);
    });
    if (stageEl) ro.observe(stageEl);

    void attachOrOpen();

    onCleanup(() => {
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
          void attachOrOpen();
        }
      },
    ),
  );

  return (
    <div
      class="flex h-full min-h-0 w-full min-w-0 flex-col bg-surface text-ink"
      data-core-screen="browser"
    >
      <div class="flex shrink-0 items-center gap-1.5 border-b border-border/60 bg-surface-muted/40 px-3 py-1.5">
        <Globe size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
        <button
          type="button"
          class="rounded p-1 text-neutral-500 hover:bg-surface hover:text-ink"
          aria-label={t("shell.browser.back")}
          onClick={() => void browserNavigate({ action: "back" }).catch(() => {})}
        >
          <ArrowLeft size={14} />
        </button>
        <button
          type="button"
          class="rounded p-1 text-neutral-500 hover:bg-surface hover:text-ink"
          aria-label={t("shell.browser.forward")}
          onClick={() => void browserNavigate({ action: "forward" }).catch(() => {})}
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          class="rounded p-1 text-neutral-500 hover:bg-surface hover:text-ink"
          aria-label={t("shell.browser.reload")}
          onClick={() => void browserNavigate({ action: "reload" }).catch(() => {})}
        >
          <RotateCw size={13} />
        </button>
        <form class="flex min-w-0 flex-1 items-center" onSubmit={submitUrl}>
          <input
            type="text"
            value={urlInput()}
            onInput={(e) => setUrlInput(e.currentTarget.value)}
            aria-label={t("shell.browser.url")}
            class="h-7 w-full min-w-0 rounded-md border border-border bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
          />
        </form>
        <Show when={session()}>
          <span class="hidden shrink-0 rounded-full bg-surface px-2 py-0.5 text-[11px] text-neutral-500 sm:inline">
            {t("shell.browser.shared_session")}
          </span>
        </Show>
        <button
          type="button"
          class="rounded p-1 text-neutral-500 hover:bg-surface hover:text-danger"
          aria-label={t("shell.browser.close")}
          onClick={() =>
            void browserClose()
              .then(() => {
                setSession(null);
                setFrameSrc(null);
              })
              .catch(() => {})
          }
        >
          <Power size={13} />
        </button>
      </div>

      <Show when={status() === "unsupported"}>
        <div class="flex flex-1 items-center justify-center p-6 text-center text-xs text-neutral-500">
          {t("shell.browser.unsupported")}
        </div>
      </Show>

      <Show when={status() === "error"}>
        <div class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-danger">
          <span>{errorMsg() || t("common.failure.generic")}</span>
          <button
            type="button"
            class="rounded-md border border-border bg-surface px-3 py-1 text-xs text-ink"
            onClick={() => void attachOrOpen()}
          >
            {t("common.retry")}
          </button>
        </div>
      </Show>

      <Show when={status() === "loading" || status() === "ready"}>
        <div
          ref={stageEl}
          tabIndex={0}
          class="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-surface-muted/30 outline-none select-none"
          onMouseDown={onMouseDown}
          onMouseUp={onMouseUp}
          onMouseMove={onMouseMove}
          onWheel={onWheel}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onContextMenu={(e) => e.preventDefault()}
        >
          <Show
            when={frameSrc()}
            fallback={
              <div class="text-xs text-neutral-500" role="status">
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
      </Show>
    </div>
  );
}
