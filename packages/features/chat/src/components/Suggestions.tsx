import Lock from "lucide-solid/icons/lock";
import Sparkles from "lucide-solid/icons/sparkles";
import { For, Show, createEffect, on, type JSX } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import type { HandlerStatus } from "../../../../ui/src/lib/model";
import { cn } from "../../../../ui/src/lib/utils";
import { MarcaAgente } from "../../../../ui/src/icons";
import { Pressable } from "../../../../ui/src/Pressable";

/** Una fila del menú. `clave` es lo que se inserta al elegirla. */
export type Suggestion = {
  value: string;
  title: string;
  /** Grupo al que pertenece: el alcance de la skill, el tipo de la fuente. */
  label?: string;
  detail?: string;
  /**
   * El grupo bajo cuya cabecera va la fila. Las filas de un grupo llegan
   * seguidas: la cabecera se pinta sobre la primera.
   */
  group?: string;
  /** Lo que la cabecera del grupo avisa con un candado: sus filas no se cambian aquí. */
  groupHint?: string;
  /** Quién resuelve la fila: el CLI de ese agente, o una skill que el agente carga. */
  mark?: { agent: string } | "skill";
  /**
   * La cara del encargado, cuando la fila nombra a alguien y no a algo.
   * Es la señal de especie: con el icono del material, un destinatario se lee
   * como un archivo más y quien llamó a alguien cree que adjuntó algo.
   */
  avatar?: { name: string; status: HandlerStatus; icon?: string | null };
  disabled?: boolean;
};

/**
 * El menú que se abre sobre la caja al escribir `@` o `/`. Uno solo para los
 * dos disparadores: dos listas flotantes con el mismo gesto y el mismo teclado
 * se separan al primer retoque.
 *
 * Sin cabecera de «N resultados» ni tira de atajos: una lista con una fila
 * resaltada ya dice cómo se recorre. Lo que sí se queda es lo que el sistema
 * hizo — sin coincidencias, o la lista cortada en su tope.
 */
export default function Suggestions(props: {
  items: Suggestion[];
  index: number;
  /** Qué decir cuando nada coincide. */
  empty: string;
  /** La lista de origen no cabía entera. */
  truncated?: boolean;
  renderAvatar: (props: { name: string; status: HandlerStatus; icon?: string | null; size?: number; class?: string }) => JSX.Element;
  onPick: (s: Suggestion) => void;
}) {
  let list: HTMLUListElement | undefined;

  // Con el teclado, la fila elegida tiene que estar a la vista: sin esto la
  // selección se va por debajo del borde y el menú parece no responder.
  // `defer: true` evita forzar un layout síncrono en el frame 0 del fade-in.
  createEffect(
    on(
      () => props.index,
      (i) => list?.children[i]?.scrollIntoView({ block: "nearest" }),
      { defer: true },
    ),
  );

  return (
    <div class="suggestions-panel absolute bottom-full left-0 z-50 mb-2.5 w-full origin-bottom overflow-hidden rounded-[var(--radius-menu)] border border-border bg-surface-muted">
      <Show
        when={props.items.length > 0}
        fallback={
          <p class="m-0 px-3.5 py-3 text-xs text-neutral-500">{props.empty}</p>
        }
      >
        <ul ref={list} class="scroll-visible m-0 flex max-h-72 list-none flex-col gap-0.5 overflow-y-auto p-1.5 [scrollbar-gutter:stable]">
          <For each={props.items}>
            {(s, i) => (
              <li>
                <Show when={s.group && s.group !== props.items[i() - 1]?.group}>
                  <p
                    class={cn(
                      "m-0 flex items-center gap-2 px-2.5 pb-1 text-caption font-medium text-neutral-500",
                      i() > 0 ? "mt-1 border-t border-border pt-2" : "pt-1",
                    )}
                  >
                    <span class="min-w-0 truncate">{s.group}</span>
                    <Show when={s.groupHint}>
                      {(hint) => (
                        <span class="ml-auto flex shrink-0 items-center gap-1 font-normal text-neutral-500">
                          <Lock size={10} aria-hidden="true" />
                          {hint()}
                        </span>
                      )}
                    </Show>
                  </p>
                </Show>
                <Pressable
                  disabled={s.disabled}
                  // `mousedown` y no `click`: el clic quitaría el foco de la
                  // caja antes de insertar, y el cursor volvería al principio.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    props.onPick(s);
                  }}
                  aria-selected={i() === props.index}
                  class={cn(
                    "flex min-h-[34px] w-full items-center gap-2.5 rounded-[var(--radius-tile)] px-2.5 py-1.5 text-left outline-none transition-colors duration-100",
                    s.disabled && "cursor-default opacity-50",
                    i() === props.index
                      ? "bg-surface-raised text-neutral-950"
                      : "hover:bg-surface-raised/60",
                  )}
                >
                  <Show when={s.mark}>
                    {(m) => (
                      <span class="flex size-6 shrink-0 items-center justify-center rounded-lg bg-surface-raised text-neutral-950">
                        <Show when={m() !== "skill"} fallback={<Sparkles size={13} class="text-neutral-500" />}>
                          <MarcaAgente id={(m() as { agent: string }).agent} size={14} />
                        </Show>
                      </span>
                    )}
                  </Show>
                  <Show when={s.avatar}>
                    {(a) => (
                      <span class="flex size-5 shrink-0 items-center justify-center">
                        {props.renderAvatar({ name: a().name, status: a().status, icon: a().icon, size: 20 })}
                      </span>
                    )}
                  </Show>
                  <span
                    class={cn(
                      "min-w-0 truncate text-xs text-neutral-950",
                      s.detail ? "max-w-[44%] shrink-0" : "flex-1",
                      s.mark ? "font-mono font-semibold" : "font-medium",
                    )}
                  >
                    {s.title}
                  </span>
                  <Show when={s.detail}>
                    {(d) => (
                      <span class="min-w-0 flex-1 truncate text-xs text-neutral-500">
                        {d()}
                      </span>
                    )}
                  </Show>
                  <Show when={s.label}>
                    {(e) => (
                      <span class="ml-auto shrink-0 rounded-full border border-border/70 bg-surface-raised/70 px-2 py-0.5 text-caption font-medium text-neutral-500">
                        {e()}
                      </span>
                    )}
                  </Show>
                </Pressable>
              </li>
            )}
          </For>
          <Show when={props.truncated}>
            <li aria-hidden="true">
              <p class="m-0 mt-1 border-t border-border/70 px-2.5 pt-2 pb-1 text-caption text-neutral-500">
                {t("chat.suggestions.truncated")}
              </p>
            </li>
          </Show>
        </ul>
      </Show>
    </div>
  );
}
