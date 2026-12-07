import Clock from "lucide-solid/icons/clock";
import CloudOff from "lucide-solid/icons/cloud-off";
import { For, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { df } from "../../../../ui/src/lib/format.ts";
import { t } from "../../../../ui/src/lib/i18n.ts";
import { haceCuanto } from "../../../../ui/src/lib/limits.ts";
import type { OutboxEntry } from "../model/outbox.ts";

const DAY = 86_400_000;
const seenAt = (ms: number) => (Date.now() - ms < DAY ? haceCuanto(ms) : df({ dateStyle: "medium", timeStyle: "short" }).format(ms));

/** Encima del hilo: lo que se ve es la copia de este cliente, no la máquina. */
export function OfflineCopyBanner(props: { view: { offline: boolean; savedAt: number } | null | undefined; name: string }) {
  return (
    <Show when={props.view?.offline ? props.view : null}>
      {(view) => (
        <div role="status" data-offline-copy class="mx-auto w-full max-w-[860px] shrink-0 px-4 py-1">
          <div class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-ui text-warning-strong">
            <CloudOff size={16} class="mt-0.5 shrink-0" aria-hidden="true" />
            <div class="flex min-w-0 flex-col gap-0.5">
              <span>{props.name ? t("chat.offline.copy", { name: props.name }) : t("chat.offline.copy_unnamed")}</span>
              <span class="text-caption text-neutral-600">{t("chat.offline.seen", { when: seenAt(view().savedAt) })}</span>
            </div>
          </div>
        </div>
      )}
    </Show>
  );
}

const label = (entry: OutboxEntry) =>
  entry.state === "sending" ? t("chat.outbox.sending") : entry.state === "failed" ? t("chat.outbox.failed") : t("chat.outbox.pending");

/** Lo escrito mientras la máquina no contestaba, en orden, al pie del hilo y con su salida. */
export function OutboxList(props: { entries: readonly OutboxEntry[]; onCancel: (id: string) => void; onRetry: (id: string) => void }) {
  return (
    <Show when={props.entries.length > 0}>
      <ul data-outbox class="m-0 mb-1.5 flex list-none flex-col items-end gap-1.5 p-0">
        <For each={props.entries}>
          {(entry, i) => (
            <li data-outbox-entry={entry.state} class="flex max-w-[85%] min-w-0 flex-col items-end gap-0.5">
              <div class="line-clamp-4 max-w-full rounded-lg border border-chat-user-border bg-chat-user px-3 py-1.5 text-ui break-words whitespace-pre-wrap text-neutral-700">
                {entry.text}
              </div>
              <div class="flex items-center gap-1.5 text-caption text-neutral-500">
                <Clock size={12} class="shrink-0" aria-hidden="true" />
                <span>{label(entry)}</span>
                <Show when={entry.state === "failed"}>
                  <Button variant="ghost" size="compact" onClick={() => props.onRetry(entry.id)}>{t("chat.outbox.retry")}</Button>
                </Show>
                <Show when={entry.state !== "sending"}>
                  <Button variant="ghost" size="compact" data-outbox-cancel aria-label={t("chat.outbox.cancel_aria", { n: i() + 1 })}
                    onClick={() => props.onCancel(entry.id)}>
                    {t("chat.outbox.cancel")}
                  </Button>
                </Show>
              </div>
              <Show when={entry.state === "failed" && entry.error}>
                <span class="text-caption text-error-strong">{entry.error}</span>
              </Show>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
