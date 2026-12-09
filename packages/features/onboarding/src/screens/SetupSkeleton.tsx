import { Show } from "solid-js";
import { connected } from "../../../../session/src/engineConnection.ts";
import { MarcaAgente } from "../../../../ui/src/icons";
import { t } from "../../../../ui/src/lib/i18n";
import { Spinner } from "../../../../ui/src/Spinner";
import { CabeceraDelAlta } from "../components/Phases";
import type { ControlesDeVentanaDelShell } from "../model/shell-port";

/** El hueco de una tarjeta mientras llega su trozo: mismo borde, sin contenido. */
export function TarjetaVacia() {
  return <div class="h-[74px] rounded-xl border border-border bg-surface-muted" aria-hidden="true" />;
}

/**
 * El primer frame, antes de saber si hace falta preparar. Con la foto del sidebar
 * de la vez anterior es neutro: a quien ya usa Danil no le parpadea el alta.
 */
export function Esqueleto(props: { preparando: boolean; ControlesDeVentana: ControlesDeVentanaDelShell }) {
  return (
    <Show
      when={props.preparando}
      fallback={
        <div class="flex h-full items-center justify-center bg-bg" aria-busy="true" data-setup-skeleton="neutral">
          <Show when={!connected()}>
            <p role="status" class="m-0 flex items-center gap-2 text-sm text-neutral-500">
              <Spinner size={14} class="text-primary" />
              {t("shell.engine.connecting")}
            </p>
          </Show>
        </div>
      }
    >
      <main class="flex h-full flex-col overflow-hidden bg-bg" aria-busy="true" data-setup-skeleton="preparing">
        <CabeceraDelAlta ControlesDeVentana={props.ControlesDeVentana} />
        <section class="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8 sm:px-10">
          <div class="flex w-full max-w-[30rem] flex-col rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-8">
            <span
              class="mb-5 grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-surface-muted text-neutral-950"
              aria-hidden="true"
            >
              <MarcaAgente id="danil" size={20} />
            </span>
            <h1 class="m-0 font-display text-2xl leading-[1.15] font-bold tracking-[-0.03em] text-neutral-950 sm:text-[1.75rem]">
              {t("setup.title")}
            </h1>
            <p class="m-0 mt-2 text-body leading-relaxed text-neutral-500">
              {t("setup.bundled.description")}
            </p>
            <div class="mt-6">
              <TarjetaVacia />
            </div>
          </div>
        </section>
      </main>
    </Show>
  );
}
