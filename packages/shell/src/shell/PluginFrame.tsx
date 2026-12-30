import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show, untrack } from "solid-js";
import { openExternalTarget } from "../../../host/src/file-preview";
import { hasOrganizationSelector, openOrganizationSelector } from "../../../host/src/channels-upgrade";
import { listen } from "../../../host/src/serviceEvents";
import { createExtensionBridgeCapabilities } from "../../../platform-client/src/plugin-bridge-capabilities.ts";
import {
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
import {
  attachPluginBridge,
  isAllowedCrossOriginIframeTarget,
  PLUGIN_IFRAME_SANDBOX,
  readHostVisualTheme,
  type PluginBridgeErrorPayload,
  type PluginBridgeFilePayload,
  type PluginBridgeHandle,
} from "../../../ui/src/lib/plugin-bridge";
import { t } from "../../../ui/src/lib/i18n";
import { asFailure, statusFromFailure } from "../../../ui/src/Failure";
import { InlineErrorBanner } from "../../../ui/src/InlineErrorBanner";
import { ScreenState } from "../../../ui/src/ScreenState";
import { Spinner } from "../../../ui/src/Spinner";
import { StatusNote } from "../../../ui/src/StatusNote";
import { createSentTracker } from "./plugin-frame-sent";
import { buildPluginUrl } from "./inbox-plugin";

const PROXY_HTTP_ALLOWED_ORIGINS = new Set(["https://messaging.danil.ai"]);

/**
 * Contenedor `<iframe>` único para pantallas completas y visores de plugins revisados
 * (`first_party` y `verified`), en Desk (Tauri WebView) y Web.
 *
 * Usa el puente único (`packages/ui/src/lib/plugin-bridge.ts`):
 * - Handshake `danil:ready` / `ui/initialize` → `danil:context`
 * - Token corto `ext:<plugin>` (`danil/token`, `danil/token:refresh`, solo en memoria)
 * - Ejecución de herramientas gobernadas (`danil/tool:invoke`)
 * - Proxy HTTP de primera parte (`danil/http`, allowlist `messaging.danil.ai`) + SSE `danil/event`
 * - Tema (`danil:visual-theme` + compatibilidad), navegación, archivos (`danil:file`) y errores (`danil:error`)
 */
export default function PluginFrame(props: {
  pluginId: string;
  extensionId?: string;
  title: string;
  url: string;
  navigation?: PluginNavigation;
  filePayload?: PluginBridgeFilePayload | null;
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
  onError?: (error: PluginBridgeErrorPayload) => void;
}) {
  let container: HTMLDivElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let bridge: PluginBridgeHandle | undefined;
  const [loaded, setLoaded] = createSignal(false);
  const [ready, setReady] = createSignal(false);
  const [pluginError, setPluginError] = createSignal<PluginBridgeErrorPayload | null>(null);
  const targetOrigin = createMemo(() => isAllowedCrossOriginIframeTarget(props.url));
  const initialSrc = untrack(() => buildPluginUrl(props.url, props.navigation));

  const sent = createSentTracker();
  const postToFrame = (payload: unknown): boolean => bridge?.post(payload) ?? false;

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

  const hostContextPayload = (themeMode: "dark" | "light") => ({
    theme: themeMode,
    orgId: props.orgId ?? null,
    workspaceId: props.workspaceId ?? null,
    ...bridgeOrgFields(),
  });

  /** El contexto se reenvía por muchos motivos: sin `subject`, para no devolver a la persona a un aviso que ya dejó. */
  const contextNavigation = () => {
    if (!props.navigation) return null;
    const { subject: _subject, ...rest } = props.navigation;
    return rest;
  };

  const buildContextPayload = (themeMode: "dark" | "light") => ({
    mode: "proxy",
    orgId: props.orgId ?? null,
    workspaceId: props.workspaceId ?? null,
    theme: themeMode,
    navigation: contextNavigation(),
    ...bridgeOrgFields(),
  });

  const sendContext = () => {
    const theme = readHostVisualTheme(container);
    const message = { type: "danil:context", ...buildContextPayload(theme.mode) };
    sent.sendIfChanged("context", message, () => postToFrame(message));
  };

  const sendNavigation = () => {
    if (!props.navigation) return;
    const message = {
      type: "danil:navigate",
      module: props.navigation.module ?? null,
      agentId: props.navigation.agentId ?? null,
      hideAgentList: Boolean(props.navigation.hideAgentList),
      ...(props.navigation.subject ? { subject: { ...props.navigation.subject } } : {}),
    };
    sent.sendIfChanged("navigation", message, () => postToFrame(message));
  };

  const sendFilePayload = () => {
    if (!props.filePayload) return;
    sent.sendIfChanged("file", props.filePayload, () => bridge?.sendFile(props.filePayload!) ?? false);
  };

  const forwardSseEvent = (event: PluginSseEvent) => {
    postToFrame({ type: "danil/event", event: unwrapPluginSseEvent(event) });
  };

  createEffect(
    on([() => props.contextId, () => props.orgId, () => props.workspaceId], () => {
      bridge?.abortPending();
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
          params: hostContextPayload(readHostVisualTheme(container).mode),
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
        () => props.navigation?.subject,
      ],
      ([isReady, , , , subject], before) => {
        if (!isReady) return;
        // Otro toque al mismo aviso trae un objeto nuevo con lo mismo: se manda otra vez, y una sola.
        if (subject && before?.[0] && subject !== before[4]) sent.forget("navigation");
        sendNavigation();
      },
    ),
  );

  createEffect(
    on([ready, () => props.filePayload], ([isReady]) => {
      if (!isReady) return;
      sendFilePayload();
    }),
  );

  onMount(() => {
    bridge = attachPluginBridge({
      getFrame: () => frame,
      getTargetUrl: () => props.url,
      getContainer: () => container,
      legacyThemeEventType: "terminus:visual-theme",
      orgSwitcherMessageType: ORG_SWITCHER_OPEN_MESSAGE,
      getContextPayload: (theme) => buildContextPayload(theme.mode),
      getHostContextPayload: (theme) => hostContextPayload(theme.mode),
      getHostCapabilities: () => ({
        downloadFile: {},
        proxyHttp: Boolean(targetOrigin() && PROXY_HTTP_ALLOWED_ORIGINS.has(targetOrigin()!)),
        extensionToken: Boolean(props.extensionId),
        toolInvoke: Boolean(props.extensionId),
      }),
      onReady: () => {
        sent.onReady();
        setLoaded(true);
        setReady(true);
        sendNavigation();
        sendFilePayload();
      },
      ...createExtensionBridgeCapabilities(() => {
        const origin = targetOrigin();
        return {
          extensionId: props.extensionId,
          context: props.contextId,
          workspaceId: props.workspaceId,
          orgId: props.orgId,
          allowProxyHttp: Boolean(origin && PROXY_HTTP_ALLOWED_ORIGINS.has(origin)),
          inventoryInstalled: props.inventoryInstalled,
        };
      }),
      onOpenLink: (url) => {
        void openExternalTarget(url).catch(() => {});
      },
      onDownload: (url) => {
        void openExternalTarget(url).catch(() => {});
      },
      onBadge: (count) => props.onBadge?.(count),
      onModuleChanged: (module, agentId) => props.onModuleChanged?.(module, agentId),
      onAgentsChanged: () => {
        const origin = targetOrigin();
        if (!origin || !PROXY_HTTP_ALLOWED_ORIGINS.has(origin)) return;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("danil:inbox-agents-changed"));
        }
        props.onAgentsChanged?.();
      },
      onChannelConnected: (payload) => {
        const origin = targetOrigin();
        if (!origin || !PROXY_HTTP_ALLOWED_ORIGINS.has(origin)) return;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("danil:channels-changed"));
        }
        props.onChannelConnected?.(payload);
      },
      onOpenOrgSwitcher: () => openOrganizationSelector(),
      onError: (err) => {
        setPluginError(err);
        props.onError?.(err);
      },
    });

    const themeObserver = new MutationObserver(() => bridge?.syncTheme());
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-light-style", "data-dark-style", "style"],
    });
    onCleanup(() => {
      bridge?.dispose();
      bridge = undefined;
      themeObserver.disconnect();
    });
  });

  return (
    <div
      ref={container}
      class="relative flex h-full w-full flex-col overflow-hidden bg-surface"
      data-plugin-frame={props.pluginId}
    >
      <InlineErrorBanner
        failure={pluginError() ? { what: pluginError()!.message, detail: "" } : null}
        onDismiss={() => setPluginError(null)}
      />
      <Show when={!loaded()}>
        <div
          class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-surface text-ui text-neutral-500"
          role="status"
        >
          <Spinner size={16} />
          <span>{t("shell.plugin.loading", { name: props.title })}</span>
        </div>
      </Show>
      <Show
        when={targetOrigin() || props.url === "about:blank"}
        fallback={
          <ScreenState>
            <StatusNote status={statusFromFailure(asFailure(null))} />
          </ScreenState>
        }
      >
        <iframe
          ref={frame}
          src={initialSrc}
          title={props.title}
          sandbox={PLUGIN_IFRAME_SANDBOX}
          allow={targetOrigin() && PROXY_HTTP_ALLOWED_ORIGINS.has(targetOrigin()!) ? "clipboard-write; microphone" : "clipboard-write"}
          referrerPolicy="no-referrer"
          class="block h-full w-full flex-1 border-0 bg-surface"
          onLoad={() => {
            sent.onLoad();
            setLoaded(true);
            sendContext();
            sendNavigation();
            sendFilePayload();
            bridge?.syncTheme();
          }}
        />
      </Show>
    </div>
  );
}
