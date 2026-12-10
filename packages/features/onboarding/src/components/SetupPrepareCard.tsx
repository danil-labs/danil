import CircleCheck from "lucide-solid/icons/circle-check";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { For, Match, Show, Switch } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { MarcaAgente } from "../../../../ui/src/icons";
import { LazyPart, retryableLazy } from "../../../../ui/src/LazyPart";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Pressable } from "../../../../ui/src/Pressable";
import { StatusNote } from "../../../../ui/src/StatusNote";
import type { Falla } from "../model/bundled";
import type { Instalacion } from "./Prepare";
import { TarjetaVacia } from "../screens/SetupSkeleton";

type PreparationProgressProps = { i: Instalacion };
type FuncionesAfectadasProps = {
  fallas: Falla[];
  reparando: boolean;
  error: Failure | null;
  onReparar: () => void;
  onReiniciar: () => void;
};

const PreparationProgress = retryableLazy<PreparationProgressProps>(() =>
  import("./Prepare").then((m) => ({ default: m.PreparationProgress })),
);
const FuncionesAfectadas = retryableLazy<FuncionesAfectadasProps>(() =>
  import("./Repair").then((m) => ({ default: m.FuncionesAfectadas })),
);

const ACTION_PRIMARY =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-primary-dark";
const ACTION_SECONDARY =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-surface-muted";
const ACTION_GHOST =
  "outline-none focus-visible:outline-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:bg-neutral-100";

export type SetupPrepareCardProps = {
  titulo: string;
  instalacion: Instalacion;
  terminado: boolean;
  listoLimpio: boolean;
  conProblema: boolean;
  corriendo: boolean;
  falloEsencial: boolean;
  sinSoporte: boolean;
  conFallas: boolean;
  fallas: Falla[];
  reparando: boolean;
  falloDeReparar: Failure | null;
  falloVisible: string | null;
  sinEspacio: string | null;
  falloDelServicio: string | null;
  fallo: string | null;
  alta: boolean;
  entrando: boolean;
  puedeVolverAIa: boolean;
  consejos: [string, string][];
  consejo: number;
  onSelectConsejo: (index: number) => void;
  onRetry: () => void;
  onReparar: () => void;
  onReiniciar: () => void;
  onBackToAi: () => void;
  onContinue: () => void;
};

/**
 * Tarjeta centrada del paso «Preparar» (`checking`, `ready`, `failed`).
 * Comparte la misma gramática visual que la compuerta de migración en claro y oscuro.
 */
export function SetupPrepareCard(props: SetupPrepareCardProps) {
  return (
    <section
      class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 sm:px-10"
      data-setup-prepare={props.listoLimpio ? "ready" : props.conProblema ? "failed" : "checking"}
    >
      <div class="flex max-h-full w-full max-w-[30rem] flex-col rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8 motion-safe:animate-entrar">
        <div class="mb-5 flex items-center gap-3">
          <Switch
            fallback={
              <span
                class="grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-surface-muted text-neutral-950"
                aria-hidden="true"
              >
                <MarcaAgente id="danil" size={20} />
              </span>
            }
          >
            <Match when={props.listoLimpio}>
              <span
                class="grid size-11 shrink-0 place-items-center rounded-xl bg-success/15 text-success-strong"
                aria-hidden="true"
              >
                <CircleCheck size={22} />
              </span>
            </Match>
            <Match when={props.conProblema}>
              <span
                class="grid size-11 shrink-0 place-items-center rounded-xl bg-warning/15 text-warning-strong"
                aria-hidden="true"
              >
                <TriangleAlert size={22} />
              </span>
            </Match>
          </Switch>
        </div>

        <h1 class="m-0 font-display text-2xl leading-[1.15] font-bold tracking-[-0.03em] text-neutral-950 sm:text-[1.75rem]">
          {props.titulo}
        </h1>
        <p class="m-0 mt-2 text-body leading-relaxed text-neutral-500">
          {props.listoLimpio ? t("setup.done_body") : t("setup.bundled.description")}
        </p>

        <div class="mt-6">
          <LazyPart fallback={<TarjetaVacia />}>
            <PreparationProgress i={props.instalacion} />
          </LazyPart>
        </div>

        <Show when={props.falloVisible}>
          {(f) => (
            <div class="mt-4 w-full">
              <StatusNote status={statusFromFailure(asFailure(f()))} />
            </div>
          )}
        </Show>

        <Show when={!props.corriendo && props.conFallas}>
          <div class="mt-4 w-full">
            <LazyPart>
              <FuncionesAfectadas
                fallas={props.fallas}
                reparando={props.reparando}
                error={props.falloDeReparar}
                onReparar={() => props.onReparar()}
                onReiniciar={() => props.onReiniciar()}
              />
            </LazyPart>
          </div>
        </Show>

        <Show when={!props.corriendo && props.sinEspacio}>
          {(texto) => (
            <div class="mt-4 w-full">
              <StatusNote status={statusFromFailure({ what: texto(), detail: "" })} />
            </div>
          )}
        </Show>

        <Show when={!props.terminado && !props.conProblema}>
          <div class="mt-6 border-t border-border pt-5">
            <p class="m-0 text-caption font-medium text-neutral-500">{t("setup.tips.eyebrow")}</p>
            <h2 class="m-0 mt-1.5 text-ui font-semibold text-neutral-950">
              {props.consejos[props.consejo][0]}
            </h2>
            <p class="m-0 mt-1 min-h-[42px] text-label leading-relaxed text-neutral-500">
              {props.consejos[props.consejo][1]}
            </p>
            <div class="mt-3 flex items-center gap-1.5">
              <For each={props.consejos}>
                {(_, i) => (
                  <Pressable
                    class={cn(
                      "h-1.5 cursor-pointer rounded-full transition-[width,background-color] duration-200 outline-none focus-visible:outline-none focus-visible:ring-0 motion-reduce:transition-none",
                      i() === props.consejo ? "w-5 bg-primary" : "w-1.5 bg-neutral-300 hover:bg-neutral-500",
                    )}
                    aria-label={t("setup.tips.go", { number: i() + 1 })}
                    aria-pressed={i() === props.consejo}
                    onClick={() => props.onSelectConsejo(i())}
                  />
                )}
              </For>
            </div>
          </div>
        </Show>

        <div class="mt-6 flex flex-wrap items-center justify-end gap-2.5 border-t border-border pt-5">
          {/* Lo incluido se repara con «Reparar»; esto reintenta cuando no hay nada que reparar. */}
          <Show
            when={
              !props.sinSoporte &&
              (props.falloDelServicio ||
                (!props.corriendo && !props.conFallas && (props.fallo || props.falloEsencial)))
            }
          >
            <Button size="md" variant="secondary" class={ACTION_SECONDARY} onClick={() => props.onRetry()}>
              {t("setup.retry")}
            </Button>
          </Show>
          <Show when={!props.falloEsencial && !props.sinSoporte}>
            <Show when={props.puedeVolverAIa}>
              <Button size="md" variant="ghost" class={ACTION_GHOST} onClick={() => props.onBackToAi()}>
                {t("setup.back_to_ai")}
              </Button>
            </Show>
            <Button
              size="md"
              class={ACTION_PRIMARY}
              disabled={!props.terminado || props.entrando}
              onClick={() => props.onContinue()}
            >
              {props.alta ? t("setup.next.ai") : t("setup.next.app")}
            </Button>
          </Show>
        </div>
      </div>
    </section>
  );
}
