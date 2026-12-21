/**
 * Pantalla de cajón del núcleo: Navegador en vivo compartido con el agente.
 * Muestra el screencast CDP del Chromium de la VM/máquina (con perfil
 * persistente en disco) y reenvía clics, rueda y teclado a la misma sesión.
 */
import { ArrowLeft, ArrowRight, Bot, Globe, Power, RotateCw, ShieldAlert } from "lucide-solid";
import { Show, createEffect, createSignal, on, onCleanup, onMount } from "solid-js";
import {
  browserClose,
  browserDecideDomain,
  browserNavigate,
  browserOpen,
  browserReleaseControl,
  browserResize,
  browserStatus,
  browserStopAgent,
  browserTakeControl,
  isUnknownCommand,
  type BrowserEventPayload,
  type BrowserSessionInfo,
} from "../../../../engine-client/src/index.ts";
import { createBrowserInput } from "./browser-input";
import { subscribeServiceEvent } from "../../../../host/src/serviceEvents.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { asFailure, statusFromFailure, type Failure } from "../../../../ui/src/Failure";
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

export default function BrowserScreen(props: { workspace: string | null }) {
  const [session, setSession] = createSignal<BrowserSessionInfo | null>(null);
  const [urlInput, setUrlInput] = createSignal("https://danil.ai");
  const [frameSrc, setFrameSrc] = createSignal<string | null>(null);
  const [viewport, setViewport] = createSignal<{ width: number; height: number }>({
    width: 1280,
    height: 800,
  });
  const [status, setStatus] = createSignal<"loading" | "ready" | "closed" | "unsupported" | "error">("loading");
  const [failure, setFailure] = createSignal<Failure | null>(null);
  const [bannerError, setBannerError] = createSignal<Failure | null>(null);
  // Lo dice el motor en cada `state`; sin esos campos (motor anterior) no se pinta nada.
  const [agent, setAgent] = createSignal<{ connected: boolean; controller: "agent" | "person" }>({
    connected: false,
    controller: "person",
  });
  const [approvalDomain, setApprovalDomain] = createSignal<string | null>(null);

  let stageEl: HTMLDivElement | undefined;
  let imgEl: HTMLImageElement | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;
  let disposed = false;
  let bootGeneration = 0;

  const controlsDisabled = () => status() !== "ready" || !session();

  const measureStage = () => {
    const w = Math.max(320, Math.min(1920, Math.round(stageEl?.clientWidth || 1280)));
    const h = Math.max(240, Math.min(1200, Math.round(stageEl?.clientHeight || 800)));
    return { width: w, height: h };
  };

  const attachOrOpen = async () => {
    const gen = ++bootGeneration;
    setStatus("loading");
    setFailure(null);
    setBannerError(null);
    try {
      const existing = await browserStatus();
      if (disposed || gen !== bootGeneration) return;
      const stageSize = measureStage();
      const info = existing ?? (await browserOpen({ ...stageSize, url: urlInput() }));
      if (disposed || gen !== bootGeneration) return;
      setSession(info);
      syncAgent(info);
      setUrlInput(info.url || "https://danil.ai");
      setViewport({ width: info.width || stageSize.width, height: info.height || stageSize.height });
      setStatus("ready");
      if (existing) {
        void browserResize({ sessionId: existing.session_id, ...stageSize }).catch((err) => {
          if (!disposed && session()?.session_id === existing.session_id) {
            setBannerError(asFailure(err));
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
      setFailure(asFailure(err));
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
        syncAgent(info);
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(asFailure(err));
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
        syncAgent(info);
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(asFailure(err));
      });
  };

  /** Una orden de control sobre la sesión viva; el estado nuevo llega por el evento `state`. */
  const control = (run: (sessionId: string) => Promise<unknown>, onFailure?: () => void) => {
    const cur = session();
    if (!cur) return;
    const sid = cur.session_id;
    setBannerError(null);
    void run(sid).catch((err) => {
      if (disposed || session()?.session_id !== sid) return;
      onFailure?.();
      setBannerError(asFailure(err));
    });
  };

  const decideDomain = (allow: boolean) => {
    const domain = approvalDomain();
    if (!domain) return;
    setApprovalDomain(null);
    // Si la decisión no llegó al motor, el agente sigue esperando: la pregunta vuelve.
    control(
      (sessionId) => browserDecideDomain({ sessionId, domain, allow }),
      () => setApprovalDomain(domain),
    );
  };

  const resetAgent = () => {
    setAgent({ connected: false, controller: "person" });
    setApprovalDomain(null);
  };

  /** Lo que el motor dice del agente, venga en la sesión o en un evento. */
  const syncAgent = (from: {
    controller?: "agent" | "person";
    agent_connected?: boolean;
    pending_approval_domain?: string | null;
  }) => {
    if (from.agent_connected !== undefined) {
      setAgent({ connected: from.agent_connected, controller: from.controller ?? "person" });
    }
    // Una navegación que dejó plantada el agente puede pedir permiso cuando él ya se fue;
    // un motor sin ese campo no retiene nada, y ahí la pregunta se va con el agente.
    if (from.pending_approval_domain !== undefined) setApprovalDomain(from.pending_approval_domain);
    else if (from.agent_connected === false) setApprovalDomain(null);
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
        resetAgent();
        setStatus("closed");
      })
      .catch((err) => {
        if (disposed || session()?.session_id !== sid) return;
        setBannerError(asFailure(err));
      });
  };

  const input = createBrowserInput({
    session,
    viewport,
    disabled: controlsDisabled,
    stage: () => stageEl,
    image: () => imgEl,
    onError: (err) => setBannerError(asFailure(err)),
  });

  onMount(() => {
    unlisten = subscribeServiceEvent<BrowserEventPayload>(
      "browser",
      (p) => {
        if (!p || typeof p !== "object") return;
        if (p.workspace && props.workspace && p.workspace !== props.workspace) return;
        const cur = session();
        if (!cur || p.session_id !== cur.session_id) return;

        if (p.kind === "frame" && typeof p.data_b64 === "string") {
          syncAgent(p);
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
          syncAgent(p);
          if (p.url && document.activeElement?.tagName !== "INPUT") setUrlInput(p.url);
          setSession((prev) =>
            prev && prev.session_id === p.session_id
              ? { ...prev, url: p.url || prev.url, title: p.title ?? prev.title }
              : prev,
          );
        } else if (p.kind === "approval_needed") {
          setApprovalDomain(p.domain);
        } else if (p.kind === "closed") {
          setSession(null);
          setFrameSrc(null);
          resetAgent();
          setStatus("closed");
        }
      },
      (err) => {
        setBannerError(asFailure(err));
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
          setBannerError(asFailure(err));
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
          resetAgent();
          void attachOrOpen();
        }
      },
    ),
  );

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

      <InlineErrorBanner failure={bannerError()} onDismiss={() => setBannerError(null)} />

      <Show when={status() === "ready" && agent().connected}>
        <Callout
          class="mx-2 mt-2"
          role="status"
          tone={agent().controller === "agent" ? "raised" : "neutral"}
          icon={<Bot size={14} aria-hidden="true" />}
          title={agent().controller === "agent" ? t("shell.browser.agent.active") : t("shell.browser.agent.paused")}
          actions={
            <>
              <Show
                when={agent().controller === "agent"}
                fallback={
                  <Button variant="secondary" size="sm" onClick={() => control(browserReleaseControl)}>
                    {t("shell.browser.agent.release")}
                  </Button>
                }
              >
                <Button variant="secondary" size="sm" onClick={() => control(browserTakeControl)}>
                  {t("shell.browser.agent.take_control")}
                </Button>
              </Show>
              <Button variant="danger" size="sm" onClick={() => control(browserStopAgent)}>
                {t("shell.browser.agent.stop")}
              </Button>
            </>
          }
        >
          <Show when={agent().controller === "agent"}>{t("shell.browser.agent.active_hint")}</Show>
        </Callout>
      </Show>

      <Show when={status() === "ready" && approvalDomain()}>
        {(domain) => (
          <Callout
            class="mx-2 mt-2"
            role="alert"
            tone="warning"
            icon={<ShieldAlert size={14} aria-hidden="true" />}
            title={t("shell.browser.agent.approval_title", { domain: domain() })}
            actions={
              <>
                <Button variant="secondary" size="sm" onClick={() => decideDomain(false)}>
                  {t("shell.browser.agent.deny")}
                </Button>
                <Button variant="primary" size="sm" onClick={() => decideDomain(true)}>
                  {t("shell.browser.agent.allow")}
                </Button>
              </>
            }
          >
            {t("shell.browser.agent.approval_hint")}
          </Callout>
        )}
      </Show>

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
          action={
            <Button variant="secondary" size="sm" onClick={() => void attachOrOpen()}>
              {t("common.part.retry")}
            </Button>
          }
        >
          <StatusNote status={statusFromFailure(failure() ?? asFailure(null))} />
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
        onMouseDown={input.onMouseDown}
        onMouseUp={input.onMouseUp}
        onMouseMove={input.onMouseMove}
        onMouseLeave={input.onMouseLeave}
        onWheel={input.onWheel}
        onKeyDown={input.onKeyDown}
        onKeyUp={input.onKeyUp}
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
