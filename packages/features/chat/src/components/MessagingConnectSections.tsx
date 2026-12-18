import Check from "lucide-solid/icons/check";
import Copy from "lucide-solid/icons/copy";
import { Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Input } from "../../../../ui/src/Input";
import { Spinner } from "../../../../ui/src/Spinner";
import { t } from "../../../../ui/src/lib/i18n";

export function MessagingConnectWebForm(props: {
  allowedOrigins: string;
  onAllowedOrigins: (value: string) => void;
  welcomeMessage: string;
  onWelcomeMessage: (value: string) => void;
  completing: boolean;
  onSubmit: () => void;
}) {
  return (
    <div class="flex flex-col gap-2">
      <Input
        type="text"
        aria-label={t("chat.messaging_connect.web_origins_label")}
        placeholder={t("chat.messaging_connect.web_origins_placeholder")}
        value={props.allowedOrigins}
        onInput={(e) => props.onAllowedOrigins(e.currentTarget.value)}
      />
      <Input
        type="text"
        aria-label={t("chat.messaging_connect.web_welcome_label")}
        placeholder={t("chat.messaging_connect.web_welcome_placeholder")}
        value={props.welcomeMessage}
        onInput={(e) => props.onWelcomeMessage(e.currentTarget.value)}
      />
      <Button variant="terminal" class="w-full" disabled={props.completing} onClick={() => props.onSubmit()}>
        <Show when={props.completing} fallback={t("chat.messaging_connect.web_submit")}>
          <Spinner size={14} label={t("chat.messaging_connect.completing")} />
          <span>{t("chat.messaging_connect.completing")}</span>
        </Show>
      </Button>
    </div>
  );
}

export function MessagingConnectedBanner(props: {
  channelName: string | null;
  channelLabel: string;
  publishableKey: string | null;
  copiedKey: boolean;
  onCopyKey: () => void;
}) {
  return (
    <div class="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3 py-2.5 text-xs text-neutral-700">
      <p class="m-0 font-medium text-neutral-950">
        {props.channelName
          ? t("chat.messaging_connect.connected_named", { name: props.channelName })
          : t("chat.messaging_connect.connected_generic", { channel: props.channelLabel })}
      </p>
      <Show when={props.publishableKey}>
        {(key) => (
          <div class="flex items-center gap-2">
            <code class="min-w-0 flex-1 truncate rounded-sm bg-surface-muted px-2 py-1 font-mono text-2xs text-neutral-950">
              {key()}
            </code>
            <Button variant="outline" size="sm" onClick={() => props.onCopyKey()}>
              <Show when={props.copiedKey} fallback={<Copy size={12} aria-hidden="true" />}>
                <Check size={12} aria-hidden="true" />
              </Show>
              <span>{props.copiedKey ? t("chat.messaging_connect.copied") : t("chat.messaging_connect.copy_key")}</span>
            </Button>
          </div>
        )}
      </Show>
    </div>
  );
}
