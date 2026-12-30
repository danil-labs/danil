import Bell from "lucide-solid/icons/bell";
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js";
import type { CapabilityList } from "../../../platform-client/src/capabilities.ts";
import {
  NO_NOTICES,
  type Notice,
  noticeRailItem,
  type NoticeRow as Row,
  noticeSections,
  type NoticeState,
  type NoticeWatch,
  watchNotices,
} from "../../../platform-client/src/notifications.ts";
import type { PluginRailItem } from "../../../platform-client/src/extensions.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../session/src/workspace-context";
import { Button } from "../../../ui/src/Button";
import { EmptyState } from "../../../ui/src/EmptyState";
import { KeyedList } from "../../../ui/src/KeyedList";
import type { ActiveViewStore } from "../../../ui/src/lib/activeView";
import { manifiesto, t } from "../../../ui/src/lib/i18n";
import { haceCuanto } from "../../../ui/src/lib/limits";
import { cn } from "../../../ui/src/lib/utils";
import { PluginIcon } from "../../../ui/src/PluginIcon";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../ui/src/Popover";
import { Pressable } from "../../../ui/src/Pressable";
import { SectionLabel } from "../../../ui/src/SectionLabel";
import { SignalDot } from "../../../ui/src/SignalDot";
import { queryClient } from "../app/query-client";
import { pluginTargetFromRailItem } from "./inbox-plugin";
import { resolveActivePlatformContext, resolveActiveWorkspaceName } from "./session-groups";

export type NoticeCenterProps = { workspace: string | null; workspaceName: string | undefined; rail: readonly PluginRailItem[]; activeView: ActiveViewStore };

function NoticeRow(props: { row: Row; disabled: boolean; onOpen: () => void }) {
  return (
    <li>
      <Pressable class={cn(ITEM_DE_MENU, "flex w-full items-start gap-2.5 py-2")} data-notice={props.row.notice.key} disabled={props.disabled} onClick={() => props.onOpen()}>
        <PluginIcon name={props.row.notice.icon} size={16} class="mt-0.5 shrink-0 text-neutral-500" />
        <span class="grid min-w-0 flex-1">
          <span class="font-medium">{props.row.title}</span>
          <span class="flex items-baseline gap-2 text-xs text-neutral-500">
            <span class="line-clamp-2 min-w-0 flex-1">{[props.row.plugin, props.row.body].filter(Boolean).join(" · ")}</span>
            <span class="shrink-0">{haceCuanto(props.row.openedAt)}</span>
          </span>
        </span>
      </Pressable>
    </li>
  );
}

/**
 * La campana: lo que espera a alguien en este workspace, la misma lista en Web, Desk y teléfono. Pinta lo que declara
 * cada plugin sin conocer ninguno. Nada se marca como leído: un aviso se quita cuando se resuelve.
 */
export default function NotificationCenter(props: NoticeCenterProps) {
  const [open, setOpen] = createSignal(false);
  const [state, setState] = createSignal<NoticeState>(NO_NOTICES);
  let watch: NoticeWatch | undefined;
  // La barra se refresca seguido y arma un contexto nuevo cada vez: solo otro workspace vuelve a empezar.
  const context = createMemo(() => resolveActivePlatformContext(props.workspace, activeWorkspaceContext() ?? displayWorkspaceContext()), undefined, {
    equals: (a, b) => a.contextId === b.contextId && a.workspaceId === b.workspaceId && a.orgId === b.orgId,
  });
  createEffect(on(context, ({ contextId, workspaceId, orgId }) => {
    setState(NO_NOTICES);
    if (!contextId || !workspaceId) return;
    const mine = watchNotices({ scope: { context: contextId, workspaceId, orgId }, onState: setState, capabilities: () => queryClient.getQueryData<CapabilityList | null>(["capabilities"]) });
    watch = mine;
    onCleanup(() => { mine.stop(); watch = undefined; });
  }));
  const lang = () => (manifiesto().codigo.startsWith("en") ? "en" as const : "es" as const);
  const sections = createMemo(() => {
    const list = state().list;
    return list ? noticeSections(list, { lang: lang(), workspace: resolveActiveWorkspaceName(props.workspace, props.workspaceName), names: state().names }) : [];
  });
  const total = () => state().list?.total ?? 0;
  const openNotice = (notice: Notice, direct: boolean) => {
    const item = noticeRailItem(props.rail, notice);
    if (!item) return;
    setOpen(false);
    // Con `subject`, la pantalla se abre directo en lo que trata el aviso.
    const target = pluginTargetFromRailItem(item, manifiesto().codigo);
    const subject = { type: notice.subject.type, id: notice.subject.id };
    props.activeView.openPlugin({ ...target, ...(direct && target.render === "iframe" ? { navigation: { ...target.navigation, subject } } : {}) });
  };
  return (
    <Show when={state().list}>
      <Popover open={open()} onOpenChange={(next: boolean) => { setOpen(next); if (next) watch?.refresh(); }} placement="right-end" gutter={8}>
        <PopoverTrigger
          as={(p: object) => (
            <Button type="button" variant="chrome" size="iconCompact" muted {...p} class="relative" data-notification-bell="" title={t("shell.notices.title")} aria-label={total() ? t("shell.notices.label", { count: total() }) : t("shell.notices.title")}>
              <Bell size={17} aria-hidden="true" />
              <Show when={total()}><SignalDot tone="error" class="absolute top-1 right-1" /></Show>
            </Button>
          )}
        />
        <PopoverContent class="grid max-h-[var(--kb-popper-content-available-height)] w-80 grid-cols-1 gap-2 overflow-y-auto p-2" aria-label={t("shell.notices.title")} data-notification-center="">
          <h2 class="m-0 px-2 pt-1 text-sm font-semibold">{t("shell.notices.title")}</h2>
          <Show when={state().stale}><p class="m-0 px-2 text-xs text-neutral-500" role="status">{t("shell.notices.stale")}</p></Show>
          <KeyedList each={sections()} by={(section) => section.key}>
            {(section) => (
              <section class="grid grid-cols-1 gap-0.5">
                <div class="px-2 pt-1"><SectionLabel as="h3">{`${section().title} · ${section().count}`}</SectionLabel></div>
                <ul class="m-0 grid list-none grid-cols-1 p-0">
                  <KeyedList each={section().rows} by={(row) => row.notice.id}>
                    {(row) => <NoticeRow row={row()} disabled={!noticeRailItem(props.rail, row().notice)} onOpen={() => openNotice(row().notice, true)} />}
                  </KeyedList>
                </ul>
                <Show when={section().hidden > 0 && section().rows[0]}>
                  {(first) => <Button variant="ghost" size="sm" class="justify-self-start" disabled={!noticeRailItem(props.rail, first().notice)} onClick={() => openNotice(first().notice, false)}>{t("shell.notices.see_all", { count: section().count })}</Button>}
                </Show>
              </section>
            )}
          </KeyedList>
          <Show when={!total()}>
            <EmptyState title={t("shell.notices.empty")} />
          </Show>
        </PopoverContent>
      </Popover>
    </Show>
  );
}
