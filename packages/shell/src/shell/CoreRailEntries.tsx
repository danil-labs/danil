/**
 * Las pantallas de cajón del núcleo (Terminal y Navegador) como entradas del
 * riel: la misma fila que Nueva tarea y que las entradas de plugins
 * (`RAIL_ITEM_CLASS`), con la selección del riel (`isActive`) y no un color propio.
 */
import Globe from "lucide-solid/icons/globe";
import SquareTerminal from "lucide-solid/icons/square-terminal";
import { For } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { RAIL_ITEM_CLASS, SidebarMenuButton, SidebarMenuItem } from "../../../ui/src/sidebar";

export type CoreRailView = "terminal" | "browser";

export function CoreRailEntries(props: {
  active: CoreRailView | null;
  onOpenTerminal?: () => void;
  onOpenBrowser?: () => void;
}) {
  const entries = [
    { view: "terminal" as const, icon: SquareTerminal, label: () => t("shell.terminal.title"), open: () => props.onOpenTerminal?.() },
    { view: "browser" as const, icon: Globe, label: () => t("shell.browser.title"), open: () => props.onOpenBrowser?.() },
  ];
  return (
    <For each={entries}>
      {(entry) => (
        <SidebarMenuItem>
          <SidebarMenuButton
            data-rail-core={entry.view}
            isActive={props.active === entry.view}
            selectionMark={false}
            class={RAIL_ITEM_CLASS}
            aria-current={props.active === entry.view ? "page" : undefined}
            onClick={entry.open}
          >
            <entry.icon size={16} aria-hidden="true" />
            <span class="truncate">{entry.label()}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      )}
    </For>
  );
}
