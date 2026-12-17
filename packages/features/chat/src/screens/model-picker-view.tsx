import Check from "lucide-solid/icons/check";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Lock from "lucide-solid/icons/lock";
import Search from "lucide-solid/icons/search";
import Star from "lucide-solid/icons/star";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { For, Show, createEffect, createMemo, createSignal, lazy, on } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { left, type Query } from "../../../../ui/src/lib/limits";
import { modelPresentation, esFavorito } from "../../../../ui/src/lib/models";
import { prosa } from "../../../../ui/src/lib/prose";
import { cn } from "../../../../ui/src/lib/utils";
import { MarcaAgente } from "../../../../ui/src/icons";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { DISPARADOR, nombreDeNivel, type SelectorDeModeloProps } from "../components/model-picker-types";
import { createSelectorDeModelo } from "./model-picker-state";
import { Input } from "../../../../ui/src/Input";

const DanilServices = lazy(() => import("./DanilServices"));

const modeLimitKey = (source: string) =>
  source === "launcher" ? "chat.mode.limit.launcher"
    : source === "handler_read_only" ? "chat.mode.limit.handler_read_only"
    : "chat.mode.limit.agent_cli";

/** Selector buscable; el proveedor sigue visible incluso al filtrar. */
export default function SelectorDeModelo(props: SelectorDeModeloProps) {
  let campo: HTMLInputElement | undefined;
  const { abierto, busqueda, activo, setActivo, seccion, setSeccion, favoritos, cupoGo, filas, consent, estadoRouter, elegido, todosLosGrupos, bloqueado, disponible, creditsModel, creditsTiers, routerModel, servicio, grupos, visibles, niveles, nivel, rotuloDeNivel, selectedName, nombre, abrir, buscar, mover, elegir, alternarFavorito } = createSelectorDeModelo(props, { campo: () => campo });

  const effortIdx = createMemo(() => {
    const list = niveles();
    const idx = list.findIndex((o) => o.value === nivel());
    return idx >= 0 ? idx : 0;
  });
  const effortStepPct = (index: number) => {
    const max = niveles().length - 1;
    if (max <= 0) return 100;
    return 24 + (index / max) * 76;
  };
  const effortFillPct = createMemo(() => effortStepPct(effortIdx()));
  const effortDotRows = createMemo<1 | 2 | 3>(() => {
    const max = niveles().length - 1;
    const idx = effortIdx();
    if (max <= 0 || idx === 0) return 1;
    if (idx >= max || idx / max >= 0.65) return 3;
    return 2;
  });
  const effortUsageAlert = createMemo<"high" | "max" | null>(() => {
    const list = niveles();
    const cur = list[effortIdx()];
    if (!cur) return null;
    const v = cur.value.toLowerCase();
    if (v === "max" || v === "xhigh") return "max";
    if (v === "high") return "high";
    if (list.length >= 4 && effortIdx() === list.length - 1) return "max";
    return null;
  });
  const modosVisibles = createMemo(() => props.modos ?? []);
  const modoActual = createMemo(() => modosVisibles().find((m) => m.id === props.modo));
  const modeRefs = new Map<string, HTMLElement>();
  const [modoPill, setModoPill] = createSignal<{ left: number; width: number } | null>(null);
  const medirModoPill = () => {
    const id = props.modo;
    const el = id ? modeRefs.get(id) : undefined;
    if (el && el.offsetWidth > 0) {
      setModoPill({ left: el.offsetLeft, width: el.offsetWidth });
    } else {
      setModoPill(null);
    }
  };
  createEffect(on([abierto, () => props.modo, modosVisibles], () => {
    if (!abierto()) return;
    queueMicrotask(medirModoPill);
  }));
  const mostrarInsigniaModo = createMemo(() => {
    const m = modoActual();
    if (!m) return false;
    return m.id !== "auto" && m.id !== "default" && modosVisibles().length > 1;
  });
  const modoLimiteEtiqueta = createMemo(() => {
    const lim = props.modoLimite;
    if (!lim) return null;
    const found = modosVisibles().find((m) => m.id === lim.mode);
    return found ? prosa(found.label) : lim.mode;
  });

  return (
    <>
    {consent.dialogo()}
    <Popover
      open={abierto()}
      onOpenChange={abrir}
      placement="bottom-end"
      gutter={8}
      overflowPadding={12}
      fitViewport
    >
      <PopoverTrigger
        as={(p: object) => (
          <Pressable
            {...p}
            disabled={props.disabled}
            class={cn(
              DISPARADOR,
              props.pildora
                ? "h-[34px] max-w-[20rem] gap-1.5 rounded-full border border-border bg-neutral-100 px-3 text-neutral-950 transition-[background-color,border-color,transform] duration-150 hover:border-border-strong hover:bg-neutral-200 active:scale-[0.98] data-[expanded]:border-border-strong data-[expanded]:bg-neutral-200"
                : "min-h-8 max-w-[11rem] gap-1 rounded-sm px-1.5 hover:bg-neutral-100 hover:text-neutral-950",
            )}
            title={props.disabledReason ?? t("chat.model.title")}
            aria-label={
              rotuloDeNivel()
                ? t("chat.model.aria_effort", { model: nombre(), effort: rotuloDeNivel()! })
                : t("chat.model.aria", { model: nombre() })
            }
          >
            <Show when={props.marca}>
              {(marca) => (
                <span class="flex size-4 shrink-0 items-center justify-center text-neutral-950">
                  <MarcaAgente id={marca()} size={14} />
                </span>
              )}
            </Show>
            <span class={cn("min-w-0 truncate", props.pildora && "font-medium text-neutral-950")}>
              {selectedName() ?? (props.missingModelLabel || t("chat.model.placeholder"))}
            </span>
            <Show when={rotuloDeNivel()}>
              {(rotulo) => (
                <>
                  <span class="shrink-0 text-neutral-500" aria-hidden="true">·</span>
                  {/* Reserva el ancho del rótulo más largo del modelo actual para que el botón no brinque al cambiar de nivel. */}
                  <span class="inline-grid shrink-0 items-center text-left text-neutral-500">
                    <For each={niveles()}>
                      {(opcion) => (
                        <span class="invisible col-start-1 row-start-1 whitespace-nowrap" aria-hidden="true">
                          {nombreDeNivel(opcion.label)}
                        </span>
                      )}
                    </For>
                    <span class="col-start-1 row-start-1 whitespace-nowrap">{rotulo()}</span>
                  </span>
                </>
              )}
            </Show>
            <Show when={props.pildora && mostrarInsigniaModo() ? modoActual() : null}>
              {(actualModo) => (
                <span class="shrink-0 rounded-full bg-neutral-200 px-1.5 py-0.5 text-caption leading-none font-medium text-neutral-950">
                  {prosa(actualModo().label)}
                </span>
              )}
            </Show>
            <ChevronDown size={13} class="shrink-0 text-neutral-500" />
          </Pressable>
        )}
      />

      {/* Panel adaptable al espacio real disponible en pantalla (`fitViewport`) para que nunca se corte arriba ni abajo. */}
      <PopoverContent class="flex h-[min(27rem,var(--kb-popper-content-available-height,calc(100vh-2rem)))] w-[min(28.5rem,calc(100vw-2rem))] flex-col overflow-hidden p-0" data-owns-escape>
        <div class="flex min-h-9 shrink-0 items-center gap-2 border-b border-border px-3 text-neutral-500">
          <Search size={15} class="shrink-0" />
          <Input
            variant="plain"
            ref={(element) => (campo = element)}
            value={busqueda()}
            placeholder={t("chat.model.search")}
            class="min-w-0 flex-1 border-0 bg-transparent text-sm text-neutral-950 outline-none placeholder:text-neutral-500"
            spellcheck={false}
            autocomplete="off"
            onInput={(event) => buscar(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                mover(1);
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                mover(-1);
              } else if (event.key === "Enter" && visibles().some((opcion) => opcion.key === activo())) {
                event.preventDefault();
                elegir(activo());
              }
            }}
          />
        </div>

        <div class="grid min-h-0 flex-1 grid-cols-[3rem_minmax(0,1fr)]">
          <nav class="scroll-visible flex min-h-0 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto border-r border-border p-1" aria-label={t("chat.model.providers")}>
            <Pressable
              class={cn("flex size-9 shrink-0 items-center justify-center rounded-sm text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary", seccion() === "favorites" && "bg-surface-muted text-primary")}
              aria-label={t("chat.model.favorites")}
              title={t("chat.model.favorites")}
              onClick={() => setSeccion("favorites")}
            >
              <Star size={17} fill={seccion() === "favorites" ? "currentColor" : "none"} />
            </Pressable>
            <Pressable
              class={cn("flex size-9 shrink-0 items-center justify-center rounded-sm text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary", seccion() === "danil" && "bg-surface-muted text-neutral-950")}
              aria-label={t("chat.services.label")}
              aria-pressed={seccion() === "danil"}
              title={t("chat.services.label")}
              onClick={() => { setSeccion("danil"); setActivo(""); }}
            >
              <MarcaAgente id="danil" size={17} />
            </Pressable>
            <For each={todosLosGrupos()}>
              {(grupo) => (
                <Pressable
                  class={cn("flex size-9 shrink-0 flex-col items-center justify-center gap-px rounded-sm text-neutral-500 outline-none hover:bg-surface-muted hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary", seccion() === grupo.id && "bg-surface-muted text-neutral-950")}
                  aria-label={grupo.label}
                  title={grupo.label}
                  onClick={() => setSeccion(grupo.id)}
                >
                  <MarcaAgente id={grupo.logo} size={17} />
                </Pressable>
              )}
            </For>
          </nav>
          <div class="scroll-visible min-h-0 overflow-y-auto p-1" role={seccion() === "danil" ? undefined : "listbox"} aria-label={t("chat.model.listbox")}>
          <Show when={seccion() === "danil"} fallback={
          <Show
            when={grupos().some((grupo) => grupo.models.length > 0)}
            fallback={
              <p class="m-0 px-2 py-3 text-sm text-neutral-500">
                {t("chat.model.empty")}
              </p>
            }
          >
            <For each={grupos()}>
              {(grupo) => (
                <section role="group" aria-label={grupo.label}>
                  <div class="flex items-center gap-1.5 px-2 pb-1 pt-2 text-xs font-medium text-neutral-500">
                    <span class="flex size-4 shrink-0 items-center justify-center text-neutral-950">
                      <MarcaAgente id={grupo.logo} size={14} />
                    </span>
                    <span>{grupo.label}</span>
                    <Show when={grupo.models.some((opcion) => opcion.proveedor.id === "opencode-go") && cupoGo()?.mode === "read"}>
                      <span class="ml-auto truncate font-normal">
                        {t("chat.model.go_remaining", {
                          left: Math.min(...((cupoGo() as Extract<Query, { mode: "read" }>).windows.map(left))),
                        })}
                      </span>
                    </Show>
                  </div>
                  <For each={grupo.models}>
                    {(opcion) => (
                      <div
                        ref={(element) => filas.set(opcion.key, element)}
                        role="option"
                        tabindex={disponible(opcion) ? 0 : -1}
                        aria-selected={opcion.key === elegido()?.key}
                        aria-disabled={!disponible(opcion)}
                        class={cn(
                          "grid w-full grid-cols-[16px_minmax(0,1fr)_auto_auto] items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-neutral-950",
                          activo() === opcion.key && "bg-surface-muted",
                          !disponible(opcion) && "cursor-not-allowed opacity-50",
                        )}
                        title={
                          bloqueado(opcion)
                            ? undefined
                            : opcion.model.note ? prosa(opcion.model.note) : undefined
                        }
                        onMouseEnter={() => disponible(opcion) && setActivo(opcion.key)}
                        onClick={() => elegir(opcion.key)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            elegir(opcion.key);
                          }
                        }}
                      >
                        <span class="text-primary">
                          <Show when={opcion.key === elegido()?.key}>
                            <Check size={14} />
                          </Show>
                        </span>
                        <span class="flex min-w-0 items-center gap-1 truncate">
                          <Show when={bloqueado(opcion)}>
                            <Lock size={12} class="shrink-0" aria-hidden="true" />
                          </Show>
                          <span class="truncate">{modelPresentation(opcion.model.id, opcion.model.label).label}</span>
                        </span>
                        <Pressable
                          class={cn("rounded-sm p-0.5 text-neutral-500 outline-none hover:text-primary focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary", esFavorito(opcion.key, favoritos()) && "text-primary")}
                          aria-label={esFavorito(opcion.key, favoritos()) ? t("chat.model.unfavorite", { model: modelPresentation(opcion.model.id, opcion.model.label).label }) : t("chat.model.favorite", { model: modelPresentation(opcion.model.id, opcion.model.label).label })}
                          title={esFavorito(opcion.key, favoritos()) ? t("chat.model.unfavorite", { model: modelPresentation(opcion.model.id, opcion.model.label).label }) : t("chat.model.favorite", { model: modelPresentation(opcion.model.id, opcion.model.label).label })}
                          onClick={(event) => {
                            event.stopPropagation();
                            alternarFavorito(opcion.key);
                          }}
                        >
                          <Star size={15} fill={esFavorito(opcion.key, favoritos()) ? "currentColor" : "none"} />
                        </Pressable>
                        <Show when={modelPresentation(opcion.model.id, opcion.model.label).creator}>
                          <span class="rounded-sm border border-border px-1 text-xs text-neutral-500">
                            {modelPresentation(opcion.model.id, opcion.model.label).creator}
                          </span>
                        </Show>
                      </div>
                    )}
                  </For>
                </section>
              )}
            </For>
          </Show>
          }><DanilServices
            credits={{ ...servicio(creditsModel()), tiers: creditsTiers() }}
            router={{
              ...servicio(routerModel()),
              state: estadoRouter(),
              activating: consent.guardando(),
              onActivate: () => { abrir(false); void consent.preguntar(); },
            }}
          /></Show>
        </div>
        </div>

        <Show when={seccion() !== "danil" && (niveles().length > 0 || modosVisibles().length > 0)}>
          <div class="flex shrink-0 flex-col gap-2 border-t border-border px-3 py-2.5">
            <Show when={niveles().length > 0}>
              <div class="grid min-h-8 grid-cols-[5.25rem_minmax(0,1fr)] items-center gap-2">
                <span class="truncate text-xs font-medium text-neutral-500">
                  {t("chat.effort.label")}
                </span>
                <div class="flex min-w-0 items-center gap-2.5">
                  <div
                    class="relative h-[26px] flex-1 overflow-hidden rounded-full border border-border-strong bg-surface-muted"
                    onClick={(e) => {
                      if (e.target === e.currentTarget) {
                        const first = niveles()[0];
                        if (first) props.onEffort?.(first.value);
                      }
                    }}
                  >
                    {/* Puntos guía del riel sin rellenar */}
                    <For each={niveles()}>
                      {(_, i) => (
                        <span
                          aria-hidden="true"
                          class={cn(
                            "pointer-events-none absolute top-1/2 size-[3.5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-neutral-500/50 transition-opacity duration-150",
                            i() <= effortIdx() ? "opacity-0" : "opacity-100",
                          )}
                          style={{ left: `calc(${effortStepPct(i())}% - 13px)` }}
                        />
                      )}
                    </For>
                    {/* Cápsula activa con matriz de puntos creciente (1 → 2 → 3 filas) */}
                    <div
                      aria-hidden="true"
                      class="effort-capsule-fill pointer-events-none absolute inset-y-0 left-0 overflow-hidden rounded-full transition-[width] duration-250 ease-spring motion-reduce:transition-none"
                      style={{ width: `max(44px, ${effortFillPct()}%)` }}
                    >
                      <span
                        class={cn(
                          "effort-capsule-dots effort-dots-1 absolute inset-y-0 left-2 right-[24px] transition-opacity duration-200",
                          effortDotRows() === 1 ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span
                        class={cn(
                          "effort-capsule-dots effort-dots-2 absolute inset-y-0 left-2 right-[24px] transition-opacity duration-200",
                          effortDotRows() === 2 ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span
                        class={cn(
                          "effort-capsule-dots effort-dots-3 absolute inset-y-0 left-2 right-[24px] transition-opacity duration-200",
                          effortDotRows() === 3 ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span class="effort-capsule-thumb absolute top-1/2 right-[3px] size-5 -translate-y-1/2 rounded-full transition-transform duration-150 ease-spring motion-reduce:transition-none" />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, niveles().length - 1)}
                      step={1}
                      value={effortIdx()}
                      aria-label={t("chat.effort.title")}
                      aria-valuetext={nombreDeNivel(niveles()[effortIdx()]?.label)}
                      class="absolute inset-y-0 right-0 z-10 m-0 h-full w-[86%] cursor-pointer opacity-0"
                      onInput={(e) => {
                        const target = niveles()[Number(e.currentTarget.value)];
                        if (target) props.onEffort?.(target.value);
                      }}
                    />
                  </div>
                  <span
                    class={cn(
                      "inline-grid shrink-0 items-center text-right text-xs font-semibold transition-colors duration-150",
                      effortUsageAlert() ? "text-warning-strong" : "text-neutral-950",
                    )}
                  >
                    <For each={niveles()}>
                      {(opcion) => (
                        <span class="invisible col-start-1 row-start-1 whitespace-nowrap" aria-hidden="true">
                          {nombreDeNivel(opcion.label)}
                        </span>
                      )}
                    </For>
                    <span class="col-start-1 row-start-1 whitespace-nowrap">
                      {nombreDeNivel(niveles()[effortIdx()]?.label)}
                    </span>
                  </span>
                </div>
              </div>
              <div
                class={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-spring motion-reduce:transition-none",
                  effortUsageAlert() ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                )}
              >
                <div class="overflow-hidden">
                  <div class="mt-2.5 mb-1 ml-[5.75rem] flex items-start gap-2.5 rounded-xl bg-warning/10 px-3.5 py-2.5 text-caption leading-relaxed font-medium text-warning-strong">
                    <TriangleAlert size={13} class="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      {effortUsageAlert() === "max"
                        ? t("chat.effort.usage_max")
                        : t("chat.effort.usage_high")}
                    </span>
                  </div>
                </div>
              </div>
            </Show>

            <Show when={modosVisibles().length > 0}>
              <div class="flex min-h-7 items-center justify-between gap-2">
                <span class="shrink-0 text-xs font-medium text-neutral-500">
                  {t("chat.mode.listbox")}
                </span>
                <div
                  role="radiogroup"
                  aria-label={t("chat.mode.listbox")}
                  class="relative flex items-center rounded-[9px] border border-border bg-surface-muted p-0.5"
                >
                  <Show when={modoPill()}>
                    {(pill) => (
                      <span
                        aria-hidden="true"
                        class="pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-[7px] bg-surface-raised shadow-sm transition-[transform,width] duration-200 ease-spring motion-reduce:transition-none"
                        style={{
                          width: `${pill().width}px`,
                          transform: `translateX(${pill().left}px)`,
                        }}
                      />
                    )}
                  </Show>
                  <For each={modosVisibles()}>
                    {(m) => {
                      const elegidoModo = () => m.id === props.modo;
                      const deshabilitado = () => Boolean(props.modoDisabled || m.falta);
                      return (
                        <Pressable
                          ref={(el) => {
                            modeRefs.set(m.id, el);
                            if (elegidoModo()) queueMicrotask(medirModoPill);
                          }}
                          role="radio"
                          aria-checked={elegidoModo()}
                          disabled={deshabilitado()}
                          title={m.falta ? prosa(m.falta) : prosa(m.label)}
                          class={cn(
                            "relative z-[1] flex h-6 shrink-0 items-center justify-center rounded-[7px] px-2 text-caption font-medium whitespace-nowrap outline-none transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45",
                            elegidoModo()
                              ? "font-semibold text-neutral-950"
                              : "text-neutral-500 hover:text-neutral-950",
                          )}
                          onClick={() => {
                            if (!deshabilitado()) props.onModo?.(m.id);
                          }}
                        >
                          {prosa(m.label)}
                        </Pressable>
                      );
                    }}
                  </For>
                </div>
              </div>
              <Show when={props.modoLimite && modoLimiteEtiqueta()}>
                <p class="mt-1 mb-0 rounded-xl bg-surface-muted px-3.5 py-2.5 text-caption leading-relaxed text-neutral-500">
                  {t(modeLimitKey(props.modoLimite!.source), { mode: modoLimiteEtiqueta()! })}
                </p>
              </Show>
            </Show>
          </div>
        </Show>
      </PopoverContent>
    </Popover>
    </>
  );
}
