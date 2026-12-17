import { createEffect, createSignal, onCleanup, onMount, Show } from "solid-js";
import { openExternalTarget } from "../../../../host/src/file-preview";
import { t } from "../../../../ui/src/lib/i18n";
import {
  attachPluginBridge,
  PLUGIN_CARD_SANDBOX,
  type PluginBridgeHandle,
} from "../../../../ui/src/lib/plugin-bridge";
import type { MessagingCardTarget } from "../model/messagingMcpApp";
import { observeViewportSuspend } from "../model/viewportSuspend";
import { proxyMessagingCardHttp } from "../queries/messaging-connect";

/**
 * Tarjeta compacta de plugin en el chat (`?mode=card&entity=conversation|campaign&id=<id>`).
 * Reutiliza el puente único (`packages/ui/src/lib/plugin-bridge.ts`) con suspensión fuera de vista.
 */
export default function MessagingMcpCard(props: {
  target: MessagingCardTarget;
  workspaceId?: string | null;
  contextId?: string | null;
}) {
  let container!: HTMLDivElement;
  let frame: HTMLIFrameElement | undefined;
  let bridge: PluginBridgeHandle | undefined;
  const [visible, setVisible] = createSignal(false);
  const [height, setHeight] = createSignal(220);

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
        mode: "proxy",
        workspaceId: props.workspaceId ?? null,
        theme: theme.mode,
      }),
      getHostContextPayload: (theme) => ({
        theme: theme.mode,
        workspaceId: props.workspaceId ?? null,
      }),
      onHeight: (next) => setHeight(next),
      onHttpRpc: (params) =>
        proxyMessagingCardHttp({
          method: params.method,
          path: params.path,
          headers: params.headers,
          body: params.body,
          context: props.contextId,
          workspaceId: props.workspaceId,
          signal: params.signal,
        }),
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
    </div>
  );
}
