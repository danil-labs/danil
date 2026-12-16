import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show, untrack } from "solid-js";
import { openExternalTarget } from "../../../host/src/file-preview";
import { hasOrganizationSelector, openOrganizationSelector } from "../../../host/src/channels-upgrade";
import { listen } from "../../../host/src/serviceEvents";
import {
  executePluginProxyHttp,
  isInventoryProxyPath,
  subscribeMessagingEvents,
  unwrapPluginSseEvent,
  type PluginSseEvent,
} from "../../../platform-client/src/messaging-proxy";
import {
  ORG_SWITCHER_CAPABILITY,
  ORG_SWITCHER_OPEN_MESSAGE,
  type HostOrgKind,
  type HostPlanKey,
} from "../../../platform-client/src/plan-rules.ts";
import type { PluginNavigation } from "../../../ui/src/lib/activeView";
import { VISUAL_THEME_TOKENS, type VisualTheme } from "../../../ui/src/lib/chat/inlineVisual";
import { t } from "../../../ui/src/lib/i18n";
import { isSafeExternalUrl, originOf } from "../../../ui/src/lib/url";
import { Spinner } from "../../../ui/src/Spinner";
import { createSentTracker } from "./plugin-frame-sent";
import { buildPluginUrl } from "./inbox-plugin";

const PLUGIN_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads";
const PROXY_HTTP_ALLOWED_ORIGINS = new Set(["https://messaging.danil.ai"]);

/**
 * Contenedor `<iframe>` para una pestaña de aplicación o conector visual.
 *
 * Implementa el puente de Modalidad 1 (`proxy`, cero tokens en el `<iframe>`,
 * #398 / #400 / #401):
 * - Handshake `danil:ready` / `ui/initialize` → `danil:context` (`mode: 'proxy'`)
 * - RPC `danil/http` hacia el borde con allowlist y sesión del host
 * - Stream SSE de eventos de mensajería reenviado como `danil/event`
 * - Sincronización de tema (`terminus:visual-theme` y `ui/notifications/host-context-changed`)
 * - Utilidades `ui/open-link`, `ui/download`, `ui/badge` y `danil:channel-connected`
 */
export default function PluginFrame(props: {
  pluginId: string;
  title: string;
  url: string;
  navigation?: PluginNavigation;
  contextId?: string | null;
  workspaceId?: string | null;
  orgId?: string | null;
  inventoryInstalled?: boolean;
  orgName?: string | null;
  orgKind?: HostOrgKind | null;
  planKey?: HostPlanKey | null;
  planLabel?: string | null;
  capabilities?: readonly string[];
  onBadge?: (count: number) => void;
  onChannelConnected?: (payload: unknown) => void;
  onModuleChanged?: (module: string, agentId: string | null) => void;
  onAgentsChanged?: () => void;
}) {
  let container: HTMLDivElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  const [loaded, setLoaded] = createSignal(false);
  const [ready, setReady] = createSignal(false);
  const targetOrigin = createMemo(() => originOf(props.url));
  const initialSrc = untrack(() => buildPluginUrl(props.url, props.navigation));
  let pendingRequests = new AbortController();

  const postToFrame = (payload: unknown): boolean => {
    const origin = targetOrigin();
    if (!origin || origin === "null" || !frame?.contentWindow) return false;
    frame.contentWindow.postMessage(payload, origin);
    return true;
  };

  const readTheme = (): VisualTheme => {
    const root = document.documentElement;
    const tokens = getComputedStyle(root);
    const text = getComputedStyle(container ?? root);
    return {
      mode: root.dataset.theme === "dark" ? "dark" : "light",
      tokens: Object.fromEntries(VISUAL_THEME_TOKENS.map((key) => [key, tokens.getPropertyValue(key).trim()])),
      fontFamily: text.fontFamily,
      fontSize: text.fontSize,
      lineHeight: text.lineHeight,
    };
  };

  const sent = createSentTracker();
  const sendNavigation = () => {
    if (!props.navigation) return;
    const message = {
      type: "danil:navigate",
      module: props.navigation.module ?? null,
      agentId: props.navigation.agentId ?? null,
      hideAgentList: Boolean(props.navigation.hideAgentList),
    };
    sent.sendIfChanged("navigation", message, () => postToFrame(message));
  };

  const resolvedCapabilities = () =>
    props.capabilities
      ? [...props.capabilities]
      : hasOrganizationSelector()
        ? [ORG_SWITCHER_CAPABILITY]
        : [];

  const bridgeOrgFields = () => {
    const capabilities = resolvedCapabilities();
    return {
      ...(props.orgName ? { orgName: props.orgName } : {}),
      ...(props.orgKind ? { orgKind: props.orgKind } : {}),
      ...(props.planKey ? { planKey: props.planKey } : {}),
      ...(props.planLabel ? { planLabel: props.planLabel } : {}),
      ...(capabilities.length > 0 ? { capabilities } : {}),
    };
  };

  const hostContextPayload = (themeMode: VisualTheme["mode"]) => ({
    theme: themeMode,
    orgId: props.orgId ?? null,
    workspaceId: props.workspaceId ?? null,
    ...bridgeOrgFields(),
  });

  const sendContext = () => {
    const theme = readTheme();
    const message = {
      type: "danil:context",
      mode: "proxy",
      orgId: props.orgId ?? null,
      workspaceId: props.workspaceId ?? null,
      theme: theme.mode,
      navigation: props.navigation ?? null,
      ...bridgeOrgFields(),
    };
    sent.sendIfChanged("context", message, () => postToFrame(message));
  };

  const syncTheme = () => {
    const theme = readTheme();
    postToFrame({ type: "terminus:visual-theme", theme });
    postToFrame({
      jsonrpc: "2.0",
      method: "ui/notifications/host-context-changed",
      params: hostContextPayload(theme.mode),
    });
  };

  const forwardSseEvent = (event: PluginSseEvent) => {
    postToFrame({ type: "danil/event", event: unwrapPluginSseEvent(event) });
  };

  const handleHttpRpc = async (id: unknown, rawParams: unknown) => {
    const origin = targetOrigin();
    if (!origin || !PROXY_HTTP_ALLOWED_ORIGINS.has(origin)) {
      postToFrame({
        jsonrpc: "2.0",
        id,
        result: {
          status: 403,
          ok: false,
          headers: { "content-type": "application/problem+json" },
          body: { status: 403, code: "proxy_origin_forbidden", title: "Origin is not allowed to call danil/http" },
        },
      });
      return;
    }
    const params = (rawParams && typeof rawParams === "object" ? rawParams : {}) as Record<string, unknown>;
    const path = typeof params.path === "string" ? params.path : "";
    if (props.inventoryInstalled === false && isInventoryProxyPath(path)) {
      postToFrame({
        jsonrpc: "2.0",
        id,
        result: {
          status: 403,
          ok: false,
          headers: { "content-type": "application/problem+json" },
          body: { status: 403, code: "extension_not_installed", title: "Inventory extension is not installed" },
        },
      });
      return;
    }
    const controller = pendingRequests;
    try {
      const result = await executePluginProxyHttp({
        method: typeof params.method === "string" ? params.method : "GET",
        path,
        headers:
          params.headers && typeof params.headers === "object" && !Array.isArray(params.headers)
            ? (params.headers as Record<string, string>)
            : undefined,
        body: params.body,
        context: props.contextId,
        workspaceId: props.workspaceId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      postToFrame({ jsonrpc: "2.0", id, result });
    } catch (error) {
      if (controller.signal.aborted) return;
      postToFrame({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: error instanceof Error ? error.message : "proxy_request_failed",
        },
      });
    }
  };

  createEffect(
    on([() => props.contextId, () => props.orgId, () => props.workspaceId], () => {
      const controller = new AbortController();
      pendingRequests = controller;
      onCleanup(() => controller.abort());
    }),
  );

  createEffect(
    on([ready, () => props.contextId, () => props.workspaceId, () => props.orgId], ([isReady]) => {
      if (!isReady) return;
      sendContext();
      if (targetOrigin() !== "https://messaging.danil.ai") return;
      const stopSse = subscribeMessagingEvents({
        context: props.contextId,
        workspaceId: props.workspaceId,
        deskListen: (cb) => listen("person-session-sse", (ev) => cb(ev.payload)),
        onEvent: forwardSseEvent,
      });
      const onUnload = () => stopSse();
      window.addEventListener("beforeunload", onUnload);
      onCleanup(() => {
        window.removeEventListener("beforeunload", onUnload);
        stopSse();
      });
    }),
  );

  createEffect(
    on(
      [
        ready,
        () => props.orgName,
        () => props.orgKind,
        () => props.planKey,
        () => props.planLabel,
        () => resolvedCapabilities().join(","),
      ],
      ([isReady]) => {
        if (!isReady) return;
        sendContext();
        postToFrame({
          jsonrpc: "2.0",
          method: "ui/notifications/host-context-changed",
          params: hostContextPayload(readTheme().mode),
        });
      },
    ),
  );

  createEffect(
    on(
      [
        ready,
        () => props.navigation?.module,
        () => props.navigation?.agentId,
        () => props.navigation?.hideAgentList,
      ],
      ([isReady]) => {
        if (!isReady) return;
        sendNavigation();
      },
    ),
  );

  onMount(() => {
    const onMessage = (event: MessageEvent) => {
      const origin = targetOrigin();
      if (!origin || origin === "null" || !frame?.contentWindow || event.source !== frame.contentWindow || event.origin !== origin) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "danil:ready") {
        sent.onReady();
        setLoaded(true);
        setReady(true);
        sendContext();
        sendNavigation();
        syncTheme();
        return;
      }

      if (msg.method === "ui/initialize") {
        sent.onReady();
        setLoaded(true);
        setReady(true);
        if (msg.id !== undefined) {
          const proxyHttp = Boolean(origin && PROXY_HTTP_ALLOWED_ORIGINS.has(origin));
          postToFrame({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: "2025-11-25",
              hostInfo: { name: "Danil", version: "0.3.5" },
              hostCapabilities: { openLinks: {}, downloadFile: {}, proxyHttp },
              hostContext: hostContextPayload(readTheme().mode),
            },
          });
        }
        sendContext();
        sendNavigation();
        syncTheme();
        return;
      }

      if (msg.method === "danil/http" && msg.id !== undefined) {
        void handleHttpRpc(msg.id, msg.params);
        return;
      }

      if ((msg.method === "ui/open-link" || msg.method === "ui/download") && isSafeExternalUrl(msg.params?.url)) {
        void openExternalTarget(msg.params.url).catch(() => {});
        return;
      }

      if (msg.method === "ui/badge" && typeof msg.params?.count === "number" && Number.isFinite(msg.params.count)) {
        props.onBadge?.(Math.max(0, Math.floor(msg.params.count)));
        return;
      }

      if (msg.type === "danil:agents-changed") {
        if (!PROXY_HTTP_ALLOWED_ORIGINS.has(origin)) return;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("danil:inbox-agents-changed"));
        }
        props.onAgentsChanged?.();
        return;
      }

      if (msg.type === "danil:module-changed" && typeof msg.module === "string") {
        props.onModuleChanged?.(msg.module, typeof msg.agentId === "string" ? msg.agentId : null);
        return;
      }

      if (msg.jsonrpc === "2.0" && msg.method === ORG_SWITCHER_OPEN_MESSAGE) {
        openOrganizationSelector();
        if (msg.id !== undefined) {
          postToFrame({ jsonrpc: "2.0", id: msg.id, result: { ok: true } });
        }
        return;
      }

      if (msg.type === "danil:channel-connected" || msg.method === "ui/notifications/channel-connected") {
        if (!PROXY_HTTP_ALLOWED_ORIGINS.has(origin)) return;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("danil:channels-changed"));
        }
        props.onChannelConnected?.(msg.params ?? msg);
      }
    };

    window.addEventListener("message", onMessage);
    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-light-style", "data-dark-style", "style"],
    });
    onCleanup(() => {
      pendingRequests.abort();
      window.removeEventListener("message", onMessage);
      themeObserver.disconnect();
    });
  });

  return (
    <div
      ref={container}
      class="relative flex h-full w-full flex-col overflow-hidden bg-surface"
      data-plugin-frame={props.pluginId}
    >
      <Show when={!loaded()}>
        <div
          class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-surface text-xs text-neutral-500"
          role="status"
        >
          <Spinner size={16} label={t("shell.plugin.loading", { name: props.title })} />
          <span>{t("shell.plugin.loading", { name: props.title })}</span>
        </div>
      </Show>
      <iframe
        ref={frame}
        src={initialSrc}
        title={props.title}
        sandbox={PLUGIN_SANDBOX}
        allow={targetOrigin() && PROXY_HTTP_ALLOWED_ORIGINS.has(targetOrigin()!) ? "clipboard-write; microphone" : "clipboard-write"}
        referrerPolicy="no-referrer"
        class="block h-full w-full flex-1 border-0 bg-surface"
        onLoad={() => {
          sent.onLoad();
          setLoaded(true);
          sendContext();
          sendNavigation();
          syncTheme();
        }}
      />
    </div>
  );
}
