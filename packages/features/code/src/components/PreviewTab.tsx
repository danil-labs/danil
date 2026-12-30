import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import ExternalLink from "lucide-solid/icons/external-link";
import RefreshCw from "lucide-solid/icons/refresh-cw";
import { capabilities } from "../../../../host/src/platform";
import { Button } from "../../../../ui/src/Button";
import { IconButton } from "../../../../ui/src/IconButton";
import { Spinner } from "../../../../ui/src/Spinner";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import type { TaskPreviewTab } from "../../../../ui/src/lib/taskFiles";
import { previewSignal } from "../model/preview-message";
import type { Visores } from "../screens/file-viewer-model";

export default function PreviewTab(props: {
  tab: TaskPreviewTab;
  taskKey: string;
  visible: boolean;
  visores: Visores;
  onClosed: (reason?: string) => void;
}) {
  const [reloadNonce, setReloadNonce] = createSignal(0);
  const [frameLoaded, setFrameLoaded] = createSignal(false);
  let frame: HTMLIFrameElement | undefined;
  let loadFallback: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(loadFallback));

  const frameInstanceKey = () => (props.tab.url ? `${props.tab.url}::${reloadNonce()}` : null);

  createEffect(
    on(frameInstanceKey, (key) => {
      clearTimeout(loadFallback);
      setFrameLoaded(false);
      if (key) {
        // Respaldo para páginas en streaming o lentas que retrasan `load`.
        loadFallback = setTimeout(() => setFrameLoaded(true), 6000);
      }
    }),
  );

  const reload = () => {
    setFrameLoaded(false);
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
      const signal = previewSignal(event, frame, props.tab.tunnelId);
      if (signal === "closed") props.onClosed("closed");
      else if (signal === "auth-required") reload();
    };
    window.addEventListener("message", onMessage);
    onCleanup(() => window.removeEventListener("message", onMessage));
  });

  const markFrameReady = () => {
    clearTimeout(loadFallback);
    setFrameLoaded(true);
  };

  const loadingState = () => (
    <div
      role="status"
      class="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-bg px-4 text-center"
    >
      <Spinner size={20} class="text-primary" />
      <div class="grid gap-0.5">
        <span class="text-ui font-medium text-neutral-950">{t("code.preview.loading")}</span>
        <span class="font-mono text-caption text-neutral-500">
          :{props.tab.port}{props.tab.previewPath}
        </span>
      </div>
    </div>
  );

  return (
    <div class="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-bg" data-preview-tab={props.tab.id}>
      <div class="relative min-h-0 flex-1 overflow-hidden">
        <Show when={!props.tab.loading} fallback={loadingState()}>
          <Show
            when={!props.tab.closed && !props.tab.error && frameInstanceKey() ? props.tab.url : null}
            fallback={
              <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <p class="m-0 max-w-sm text-sm text-neutral-500">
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
                  <>
                    <For each={frameInstanceKey() ? [frameInstanceKey()!] : []}>
                      {() => (
                        <iframe
                          ref={(node) => {
                            frame = node;
                            onCleanup(() => {
                              if (frame === node) frame = undefined;
                            });
                          }}
                          src={url()}
                          title={props.tab.title}
                          onLoad={markFrameReady}
                          onError={markFrameReady}
                          class={cn(
                            "h-full w-full border-0 bg-bg transition-opacity duration-150",
                            frameLoaded() ? "opacity-100" : "opacity-0",
                          )}
                          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals"
                        />
                      )}
                    </For>
                    <Show when={!frameLoaded()}>
                      <div class="absolute inset-0 z-10">{loadingState()}</div>
                    </Show>
                    <Show when={frameLoaded()}>
                      <div class="absolute top-2 right-2 z-10 flex items-center gap-0.5 rounded-md border border-border bg-surface-raised/95 px-1 py-0.5 shadow-sm">
                        <IconButton label={t("code.preview.reload")} onClick={reload}>
                          <RefreshCw size={13} />
                        </IconButton>
                        <IconButton label={t("code.preview.open_outside")} onClick={openOutside}>
                          <ExternalLink size={13} />
                        </IconButton>
                      </div>
                    </Show>
                  </>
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
