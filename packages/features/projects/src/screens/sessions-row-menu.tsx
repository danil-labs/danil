import { Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { sharedLazy } from "../../../../ui/src/lib/sharedLazy";
import { Popover, PopoverContent } from "../../../../ui/src/Popover";
import { RowMenuTrigger } from "../../../../ui/src/RowMenuTrigger";
import type { SessionRow, SessionsProps } from "./sessions-model";
import type { SessionsState } from "./sessions-state";

const SessionRowMenuBody = sharedLazy(() => import("./sessions-row-menu-body"));

export function createFilaMenu(f: { s: SessionRow }, props: SessionsProps, state: SessionsState) {
  const { menu, setMenu, menuPoint, confirmando, setConfirmando } = state;
  const Menu = (m: { riel: boolean }) => (
    <Popover
      open={menu() === f.s.id}
      onOpenChange={(abierto) => {
        if (abierto) {
          setMenu(f.s.id, null);
        } else {
          setMenu((actual) => (actual === f.s.id ? null : actual));
          setConfirmando((actual) => (actual === f.s.id ? null : actual));
        }
      }}
      getAnchorRect={(anchor) => {
        const punto = menu() === f.s.id ? menuPoint() : null;
        return punto ? { x: punto.x, y: punto.y, width: 0, height: 0 } : anchor?.getBoundingClientRect();
      }}
      placement="right-start"
      gutter={6}
    >
      {/* Sin `onClick` propio: ver la cabecera del módulo. */}
      <RowMenuTrigger
        rail={m.riel}
        open={menu() === f.s.id}
        label={t("projects.sessions.actions_named", {
          title: f.s.title,
        })}
        title={t("projects.sessions.actions")}
      />
      <PopoverContent
        role={confirmando() === f.s.id ? "alertdialog" : "menu"}
        aria-label={confirmando() === f.s.id ? t("projects.sessions.delete") : undefined}
        class={confirmando() === f.s.id ? "w-72 p-3" : "max-h-72 w-56 overflow-y-auto p-1"}
      >
        <Show when={menu() === f.s.id}>
          <SessionRowMenuBody s={f.s} riel={m.riel} props={props} state={state} />
        </Show>
      </PopoverContent>
    </Popover>
  );
  return Menu;
}
