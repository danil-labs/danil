import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import ExternalLink from "lucide-solid/icons/external-link";
import Globe from "lucide-solid/icons/globe";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import { capabilities } from "../../../../host/src/platform";
import { Button } from "../../../../ui/src/Button";
import { SignalDot } from "../../../../ui/src/SignalDot";
import { t } from "../../../../ui/src/lib/i18n";
import type { TaskPreviewTab } from "../../../../ui/src/lib/taskFiles";
import type { Visores } from "../screens/file-viewer-model";

export default function PreviewTab(props: {
  tab: TaskPreviewTab;
  taskKey: string;
  visible: boolean;
  visores: Visores;
  onClosed: (reason?: string) => void;
}) {
  const [reloadNonce, setReloadNonce] = createSignal(0);

  const reload = () => {
    setReloadNonce((n) => n + 1);
    window.dispatchEvent(
      new CustomEvent("harness:preview-reload", {
        detail: {
          taskKey: props.taskKey,
          tabId: props.tab.id,
          port: props.tab.port,
          path: props.tab.previewPath,
          machine: props.tab.machine,
          tunnelId: props.tab.tunnelId,
        },
      }),
    );
  };

  const openOutside = () => {
    window.dispatchEvent(
      new CustomEvent("harness:preview-open-outside", {
        detail: {
          taskKey: props.taskKey,
          tabId: props.tab.id,
          port: props.tab.port,
          path: props.tab.previewPath,
          machine: props.tab.machine,
          tunnelId: props.tab.tunnelId,
          externalUrl: props.tab.externalUrl,
          url: props.tab.url,
        },
      }),
    );
  };

  onMount(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; tunnelId?: unknown } | null;
      if (!data || typeof data !== "object") return;
      if (props.tab.tunnelId && typeof data.tunnelId === "string" && data.tunnelId !== props.tab.tunnelId) return;
      if (data.type === "danil:preview-closed") {
        props.onClosed("closed");
      } else if (data.type === "danil:preview-auth-required") {
        reload();
      }
    };
    window.addEventListener("message", onMessage);
    onCleanup(() => window.removeEventListener("message", onMessage));
  });

  const tone = () => {
    if (props.tab.error) return "error";
    if (props.tab.closed) return "off";
    if (props.tab.loading) return "warning";
    return "success";
  };

  const frameInstanceKey = () => (props.tab.url ? `${props.tab.url}::${reloadNonce()}` : null);

  return (
    <div class="flex h-full min-h-0 flex-col bg-bg" data-preview-tab={props.tab.id}>
      <div class="flex shrink-0 items-center justify-between gap-2 border-0 border-b border-solid border-border bg-surface-muted px-3 py-1.5">
        <div class="flex min-w-0 items-center gap-2">
          <Globe size={13} class="shrink-0 text-neutral-500" />
          <SignalDot tone={tone()} />
          <span class="truncate font-mono text-xs font-medium text-neutral-950">{props.tab.title}</span>
          <span class="truncate font-mono text-2xs text-neutral-500">:{props.tab.port}{props.tab.previewPath}</span>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="iconCompact"
            title={t("code.preview.reload")}
            aria-label={t("code.preview.reload")}
            onClick={reload}
          >
            <RefreshCw size={13} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="iconCompact"
            title={t("code.preview.open_outside")}
            aria-label={t("code.preview.open_outside")}
            onClick={openOutside}
          >
            <ExternalLink size={13} />
          </Button>
        </div>
      </div>
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <Show
          when={!props.tab.loading}
          fallback={
            <div class="flex h-full items-center justify-center px-4 text-center text-sm text-neutral-500">
              {t("code.preview.loading")}
            </div>
          }
        >
          <Show
            when={!props.tab.closed && !props.tab.error && frameInstanceKey() ? props.tab.url : null}
            fallback={
              <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <p class="m-0 max-w-sm text-sm text-neutral-600">
                  {props.tab.error ?? t("code.preview.closed")}
                </p>
                <Button type="button" variant="secondary" size="sm" onClick={reload}>
                  {t("code.preview.retry")}
                </Button>
              </div>
            }
          >
            {(url) => (
              <Show
                when={capabilities().nativeWindow && props.visores.sitio}
                fallback={
                  <For each={frameInstanceKey() ? [frameInstanceKey()!] : []}>
                    {() => (
                      <iframe
                        src={url()}
                        title={props.tab.title}
                        class="h-full w-full border-0 bg-white"
                        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
                      />
                    )}
                  </For>
                }
              >
                {(renderSitio) => renderSitio()({ url: url(), visible: props.visible })}
              </Show>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}
