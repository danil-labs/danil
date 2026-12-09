import "../../../../ui/src/locales/onboardingPhrases";
import CircleCheck from "lucide-solid/icons/circle-check";
import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { Match, Switch } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Spinner } from "../../../../ui/src/Spinner";
import { cn } from "../../../../ui/src/lib/utils";

export type EstadoDeEtapa = "waiting" | "running" | "succeeded" | "failed" | "skipped";

export type Instalacion = {
  titulo: string;
  porcentaje: number;
  terminado: boolean;
  fallido: boolean;
};

export function PreparationProgress(props: { i: Instalacion }) {
  const barTone = () => {
    if (props.i.fallido) return "bg-warning";
    if (props.i.terminado) return "bg-success";
    return "bg-primary";
  };

  return (
    <section class="flex flex-col gap-3 rounded-xl border border-border bg-surface-muted p-4">
      <div class="flex items-center justify-between gap-3" role="status" aria-live="polite">
        <div class="flex min-w-0 items-center gap-2.5">
          <Switch fallback={<Spinner size={16} class="text-primary" />}>
            <Match when={props.i.fallido}>
              <TriangleAlert size={16} class="shrink-0 text-warning-strong" aria-hidden="true" />
            </Match>
            <Match when={props.i.terminado}>
              <CircleCheck size={16} class="shrink-0 text-success-strong" aria-hidden="true" />
            </Match>
          </Switch>
          <h2 class="m-0 min-w-0 truncate text-ui font-medium text-neutral-950">{props.i.titulo}</h2>
        </div>
        <span class="shrink-0 font-mono text-caption text-neutral-500 tabular-nums">
          {props.i.porcentaje}%
        </span>
      </div>
      <div
        class="h-1.5 overflow-hidden rounded-full bg-surface"
        role="progressbar"
        aria-label={t("setup.progress")}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={props.i.porcentaje}
      >
        <div
          class={cn(
            "h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none",
            barTone(),
          )}
          style={{ width: `${props.i.porcentaje}%` }}
        />
      </div>
    </section>
  );
}
