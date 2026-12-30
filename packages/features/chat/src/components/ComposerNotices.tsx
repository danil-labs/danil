import X from "lucide-solid/icons/x";
import { For, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { t } from "../../../../ui/src/lib/i18n";
import type { ComposerBanner } from "../model/composerBanners";

export type ComposerNoticesProps = {
  banners: readonly ComposerBanner[];
  busy?: boolean;
  onDismiss: (id: string) => void;
  onStopTurn?: () => void;
  onChangeModel?: () => void;
  onOpenMcpSettings?: () => void;
};

function bannerText(banner: ComposerBanner): string {
  const names = banner.names?.length ? banner.names.join(", ") : null;
  switch (banner.kind) {
    case "mode_unconfirmed":
      return t("chat.banner.mode_unconfirmed");
    case "mcp_free_router":
      return names
        ? t("chat.banner.mcp_free_router", { names })
        : t("chat.banner.mcp_free_router_generic");
    case "mcp_config":
      return names
        ? t("chat.banner.mcp_config", { names })
        : t("chat.banner.mcp_config_generic");
    case "handler_tool_missing":
      return t("chat.banner.handler_tool_missing");
    case "handler_no_memory":
      return t("chat.banner.handler_no_memory");
  }
}

/** Avisos compactos y descartables arriba del compositor (permisos no confirmados, MCP y encargado). */
export function ComposerNotices(props: ComposerNoticesProps) {
  return (
    <Show when={props.banners.length > 0}>
      <div class="mb-1.5 flex w-full flex-col gap-1" data-composer-banners="">
        <For each={props.banners}>
          {(banner) => {
            const action = () => {
              if (banner.kind === "mode_unconfirmed" && props.busy && props.onStopTurn) {
                return {
                  label: t("chat.banner.stop_turn"),
                  run: () => {
                    props.onDismiss(banner.id);
                    props.onStopTurn?.();
                  },
                };
              }
              if (banner.kind === "mcp_free_router" && props.onChangeModel) {
                return { label: t("chat.banner.change_model"), run: props.onChangeModel };
              }
              if (banner.kind === "mcp_config" && props.onOpenMcpSettings) {
                return { label: t("chat.banner.open_settings"), run: props.onOpenMcpSettings };
              }
              return null;
            };
            return (
              <div
                role="status"
                data-composer-banner={banner.kind}
                class="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-neutral-700"
              >
                <span class="min-w-0 flex-1 break-words">{bannerText(banner)}</span>
                <Show when={action()}>
                  {(act) => (
                    <Button
                      type="button"
                      variant="secondary"
                      size="compact"
                      data-banner-action={banner.kind}
                      onClick={act().run}
                    >
                      {act().label}
                    </Button>
                  )}
                </Show>
                <Button
                  type="button"
                  variant="ghost"
                  size="iconBar"
                  muted
                  aria-label={t("chat.banner.dismiss")}
                  title={t("chat.banner.dismiss")}
                  data-banner-dismiss={banner.kind}
                  onClick={() => props.onDismiss(banner.id)}
                >
                  <X size={13} />
                </Button>
              </div>
            );
          }}
        </For>
      </div>
    </Show>
  );
}
