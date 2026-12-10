import ChevronRight from "lucide-solid/icons/chevron-right";
import Pin from "lucide-solid/icons/pin";
import PinOff from "lucide-solid/icons/pin-off";
import { For, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { familySubtasks } from "../../../../ui/src/lib/tasks/index.ts";
import { taskTree } from "../model/taskTree";
import { ETAPAS } from "./TaskStage";
import type { SessionRow, SessionsProps } from "./sessions-model";
import type { SessionsState } from "./sessions-state";

export default function SessionRowMenuBody(p: {
  s: SessionRow;
  riel: boolean;
  props: SessionsProps;
  state: SessionsState;
}) {
  const { setMenu, confirmando, setConfirmando, fijada, setPinned, empezarARenombrar, destinosDe, projectOf, archiving, intentar, canBringHere, bringHereLabel } = p.state;
  return (
    <Show when={confirmando() === p.s.id} fallback={<>
      {/* En la tarjeta del riel fijar va primero: el alfiler ya no tiene botón propio en la fila. */}
      <Show when={p.props.onPin}>
        <Pressable
          role="menuitem"
          data-session-pin
          aria-label={fijada(p.s) ? t("projects.sessions.unpin_named", { title: p.s.title }) : t("projects.sessions.pin_named", { title: p.s.title })}
          class={`${ITEM_DE_MENU} flex items-center gap-2 font-semibold`}
          onClick={() => void setPinned(p.s)}
        >
          <Show when={fijada(p.s)} fallback={<Pin size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />}>
            <PinOff size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />
          </Show>
          {fijada(p.s) ? t("projects.sessions.unpin") : t("projects.sessions.pin")}
        </Pressable>
        <span class="my-1 block h-px bg-border" />
      </Show>
      {/* La etapa no se marca desde la tarjeta del riel, que no la enseña. */}
      <Show when={!p.riel}>
        <Popover placement="right-start" gutter={6}>
          <div onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <PopoverTrigger as={(trigger: object) => (
              <Pressable {...trigger} role="menuitem" aria-haspopup="menu" class={`${ITEM_DE_MENU} flex items-center justify-between gap-2`}>
                {t("projects.sessions.stage")}<ChevronRight size={14} />
              </Pressable>
            )} />
          </div>
          <PopoverContent role="menu" class="w-56 p-1">
            <For each={ETAPAS}>
              {(e) => (
                <Pressable
                  role="menuitemradio"
                  aria-checked={p.s.stage === e.id}
                  class={cn(
                    ITEM_DE_MENU,
                    "truncate",
                    p.s.stage === e.id && "font-semibold",
                  )}
                  onClick={() => {
                    setMenu(null);
                    p.props.onEtapa(p.s.id, e.id);
                  }}
                >
                  {e.rotulo()}
                </Pressable>
              )}
            </For>
            <Pressable
              role="menuitemradio"
              aria-checked={!p.s.stage}
              class={cn(
                ITEM_DE_MENU,
                "truncate",
                !p.s.stage && "font-semibold",
              )}
              onClick={() => {
                setMenu(null);
                p.props.onEtapa(p.s.id, null);
              }}
            >
              {t("projects.stage.none")}
            </Pressable>
          </PopoverContent>
        </Popover>
        <span class="my-1 block h-px bg-border" />
      </Show>

      <Pressable
        role="menuitem"
        class={ITEM_DE_MENU}
        onClick={() => empezarARenombrar(p.s)}
      >
        {t("projects.sessions.rename")}
      </Pressable>
      <span class="my-1 block h-px bg-border" />

      <Show when={!p.s.parent && destinosDe(p.s).length > 0}>
        <Popover placement="right-start" gutter={6}>
          <div onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <PopoverTrigger as={(trigger: object) => (
              <Pressable {...trigger} role="menuitem" aria-haspopup="menu" class={`${ITEM_DE_MENU} flex items-center justify-between gap-2`}>
                {t("projects.sessions.move_to")}<ChevronRight size={14} />
              </Pressable>
            )} />
          </div>
          <PopoverContent role="menu" class="max-h-72 w-56 overflow-y-auto p-1">
            <For each={destinosDe(p.s)}>
              {(d) => (
                <Pressable
                  role="menuitem"
                  class={`${ITEM_DE_MENU} truncate`}
                  onClick={() => {
                    setMenu(null);
                    p.props.onMove(p.s.id, d.id);
                  }}
                >
                  {d.name}
                </Pressable>
              )}
            </For>
          </PopoverContent>
        </Popover>
        <span class="my-1 block h-px bg-border" />
      </Show>

      <Show when={!p.s.parent && projectOf(p.s) !== ""}>
        <Pressable
          role="menuitem"
          class={ITEM_DE_MENU}
          onClick={() => {
            setMenu(null);
            p.props.onMove(p.s.id, "");
          }}
        >
          {t("projects.sessions.remove_from_project")}
        </Pressable>
      </Show>

      <Show when={p.props.onBringHere && p.s.machine && canBringHere()}>
        <Pressable
          role="menuitem"
          class={ITEM_DE_MENU}
          data-bring-here-menu
          onClick={() => {
            setMenu(null);
            p.props.onBringHere?.(p.s.id);
          }}
        >
          {bringHereLabel()}
        </Pressable>
      </Show>

      <Show when={!p.s.archived && !fijada(p.s)}>
        <Pressable
          role="menuitem"
          class={ITEM_DE_MENU}
          disabled={archiving().includes(p.s.id)}
          onClick={() => void intentar(p.s.id, false)}
        >
          {t("projects.sessions.archive")}
        </Pressable>
      </Show>
      <Show when={p.riel}><span class="my-1 block h-px bg-border" /></Show>
      <Pressable
        role="menuitem"
        class={`${ITEM_DE_MENU} text-error-strong`}
        onClick={() => {
          setConfirmando(p.s.id);
        }}
      >
        {t("projects.sessions.delete")}
      </Pressable>
    </>}>
      <div
        data-session-confirm
        class="min-w-0"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") { setConfirmando(null); setMenu(null); }
        }}
      >
        <p class="m-0 mb-1.5 text-xs leading-[1.4] text-neutral-500">
          <Show when={familySubtasks(taskTree(p.props.relatedSessions ?? p.props.sessions, false), p.s, fijada)} fallback={t("projects.sessions.delete_confirm")}>{count => t("projects.sessions.delete_confirm_family", { count: count() })}</Show>
        </p>
        <div class="flex gap-1.5">
          <Button
            variant="danger"
            size="compact"
            ref={(el: HTMLElement) =>
              queueMicrotask(() => el.focus({ preventScroll: true }))
            }
            onClick={() => {
              setConfirmando(null);
              setMenu(null);
              p.props.onDelete(p.s.id, 1 + familySubtasks(taskTree(p.props.relatedSessions ?? p.props.sessions, false), p.s, fijada));
            }}
          >
            {t("projects.sessions.delete")}
          </Button>
          <Button
            variant="outline"
            size="compact"
            onClick={() => { setConfirmando(null); setMenu(null); }}
          >
            {t("projects.sessions.keep")}
          </Button>
        </div>
      </div>
    </Show>
  );
}
