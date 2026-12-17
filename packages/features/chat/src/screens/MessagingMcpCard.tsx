import { createEffect, createSignal, on, onCleanup, onMount, Show } from "solid-js";
import { openExternalTarget } from "../../../../host/src/file-preview";
import {
  invokeExtensionTool,
  issueExtensionBridgeToken,
} from "../../../../platform-client/src/extensions.ts";
import { t } from "../../../../ui/src/lib/i18n";
import {
  attachPluginBridge,
  isAllowedCrossOriginIframeTarget,
  PLUGIN_CARD_SANDBOX,
  type PluginBridgeHandle,
} from "../../../../ui/src/lib/plugin-bridge";
import type { MessagingCardTarget } from "../model/messagingMcpApp";
import { observeViewportSuspend } from "../model/viewportSuspend";
import { proxyMessagingCardHttp } from "../queries/messaging-connect";

const PROXY_HTTP_ALLOWED_ORIGINS = new Set<string>(["https://messaging.danil.ai"]);

function isInventoryProxyPath(rawPath: string): boolean {
  const path = rawPath.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return path === "/v1/inventory" || path.startsWith("/v1/inventory/");
}

/**
 * Tarjeta compacta de plugin en el chat (`?mode=card&entity=conversation|campaign&id=<id>`
 * o tarjeta `ui.chat[]` con `render: "iframe"` de un plugin revisado).
 * Reutiliza el puente único (`packages/ui/src/lib/plugin-bridge.ts`) con suspensión fuera de vista.
 */
export default function MessagingMcpCard(props: {
  target: MessagingCardTarget;
  extensionId?: string | null;
  orgId?: string | null;
  inventoryInstalled?: boolean;
  workspaceId?: string | null;
  contextId?: string | null;
}) {
  let container!: HTMLDivElement;
  let frame: HTMLIFrameElement | undefined;
  let bridge: PluginBridgeHandle | undefined;
  const [visible, setVisible] = createSignal(false);
  const [height, setHeight] = createSignal(220);

  const targetOrigin = () => isAllowedCrossOriginIframeTarget(props.target.url);
  const canMountFrame = () => Boolean(targetOrigin()) || props.target.url === "about:blank";
  const allowsProxyHttp = () => {
    const origin = targetOrigin();
    return Boolean(origin && PROXY_HTTP_ALLOWED_ORIGINS.has(origin));
  };

  onMount(() => {
    const viewport = observeViewportSuspend(container, {
      onEnter: () => setVisible(true),
      onSuspend: () => {
        frame = undefined;
        setVisible(false);
      },
    });
    onCleanup(() => {
      viewport.dispose();
      frame = undefined;
    });
  });

  createEffect(
    on([() => props.contextId, () => props.workspaceId, () => props.orgId], () => {
      bridge?.abortPending();
    }),
  );

  createEffect(() => {
    if (!visible()) {
      frame = undefined;
      bridge?.dispose();
      bridge = undefined;
      return;
    }
    const handle = attachPluginBridge({
      getFrame: () => frame,
      getTargetUrl: () => props.target.url,
      getContainer: () => container,
      legacyThemeEventType: "terminus:visual-theme",
      legacyHeightEventType: "terminus:visual-height",
      getContextPayload: (theme) => ({
        mode: allowsProxyHttp() ? "proxy" : "bridge",
        workspaceId: props.workspaceId ?? null,
        theme: theme.mode,
      }),
      getHostContextPayload: (theme) => ({
        theme: theme.mode,
        workspaceId: props.workspaceId ?? null,
      }),
      getHostCapabilities: () => ({
        proxyHttp: allowsProxyHttp(),
        extensionToken: Boolean(props.extensionId),
        toolInvoke: Boolean(props.extensionId),
      }),
      onHeight: (next) => setHeight(next),
      onHttpRpc: async (params) => {
        if (!allowsProxyHttp()) {
          return {
            status: 403,
            ok: false,
            headers: { "content-type": "application/problem+json" },
            body: {
              status: 403,
              code: "proxy_origin_forbidden",
              title: "Origin is not allowed to call danil/http",
            },
          };
        }
        if (props.inventoryInstalled === false && isInventoryProxyPath(params.path)) {
          return {
            status: 403,
            ok: false,
            headers: { "content-type": "application/problem+json" },
            body: {
              status: 403,
              code: "extension_not_installed",
              title: "Inventory extension is not installed",
            },
          };
        }
        return proxyMessagingCardHttp({
          method: params.method,
          path: params.path,
          headers: params.headers,
          body: params.body,
          context: props.contextId,
          workspaceId: props.workspaceId,
          signal: params.signal,
        });
      },
      onRequestToken: (signal) => {
        const extId = props.extensionId;
        if (!extId) return Promise.reject(new Error("extension_token_unavailable"));
        return issueExtensionBridgeToken(extId, {
          context: props.contextId,
          workspaceId: props.workspaceId,
          orgId: props.orgId,
          signal,
        });
      },
      onInvokeTool: ({ tool, arguments: args, signal }) => {
        const extId = props.extensionId;
        if (!extId) return Promise.reject(new Error("tool_invoke_unavailable"));
        return invokeExtensionTool(extId, tool, args, {
          context: props.contextId,
          workspaceId: props.workspaceId,
          orgId: props.orgId,
          signal,
        });
      },
      onOpenLink: (url) => {
        void openExternalTarget(url).catch(() => {});
      },
    });
    bridge = handle;
    onCleanup(() => {
      handle.dispose();
      if (bridge === handle) bridge = undefined;
    });
  });

  return (
    <div
      ref={container}
      class="my-2 overflow-hidden rounded-xl border border-border bg-surface-raised"
      style={{ height: `${height()}px` }}
      data-messaging-mcp-card={`${props.target.entity}:${props.target.id}`}
      data-messaging-mcp-card-suspended={visible() ? undefined : ""}
    >
      <Show when={visible()}>
        <Show
          when={canMountFrame()}
          fallback={
            <div class="flex h-full items-center justify-center p-4 text-xs text-neutral-500" role="alert">
              {t("common.failure.generic")}
            </div>
          }
        >
          <iframe
            ref={frame}
            src={props.target.url}
            title={t("chat.mcp_app.title", { name: props.target.entity })}
            sandbox={PLUGIN_CARD_SANDBOX}
            referrerPolicy="no-referrer"
            class="block w-full border-0 bg-transparent"
            style={{ height: `${height()}px` }}
            onLoad={() => {
              bridge?.sendContext();
              bridge?.syncTheme();
            }}
          />
        </Show>
      </Show>
    </div>
  );
}
