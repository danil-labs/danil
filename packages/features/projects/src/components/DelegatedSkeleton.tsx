import { For } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { Skeleton } from "../../../../ui/src/Skeleton";
import { Spinner } from "../../../../ui/src/Spinner";

/**
 * Las delegadas que todavía no llegaron, con la forma de la tarjeta del riel.
 *
 * Sustituye al «Leyendo tareas…». Tres tarjetas de su misma medida (52px,
 * esquinas de 10px) con dos `Skeleton` del riel donde irán el título y la línea de abajo, y
 * el giro lento en la ranura del estado. Con `prefers-reduced-motion` se quedan
 * quietas: las barras siguen diciendo que viene algo.
 */
export function DelegatedSkeleton(props: { rows?: number }) {
  const rows = () => Array.from({ length: props.rows ?? 3 }, (_, i) => i);
  return (
    <div data-delegated-loading role="status" aria-busy="true" class="flex flex-col gap-0.5">
      <span class="sr-only">{t("chat.delegation.loading")}</span>
      <For each={rows()}>
        {() => (
          <div aria-hidden="true" class="flex h-[52px] flex-col justify-center rounded-lg border border-transparent py-[7px] pr-2.5 pl-2.5">
            <div class="task-card-lines">
              <div class="task-card-main">
                <div class="flex h-[22px] min-w-0 items-center gap-1.5">
                  <Skeleton tone="rail" class="h-[9px] w-[150px]" />
                </div>
                <div class="flex h-4 min-w-0 items-center gap-1.5">
                  <Skeleton tone="rail" class="h-2 w-[90px]" />
                </div>
              </div>
              <div class="task-card-end">
                <span class="task-card-end-mark">
                  <span class="task-card-mark">
                    <Spinner size={14} speed="slow" class="text-primary" />
                  </span>
                </span>
              </div>
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
