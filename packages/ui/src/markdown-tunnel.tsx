import { createSignal, onCleanup, Show, type JSX } from "solid-js";
import Check from "lucide-solid/icons/check";
import Cloud from "lucide-solid/icons/cloud";
import Copy from "lucide-solid/icons/copy";
import ExternalLink from "lucide-solid/icons/external-link";
import LoaderCircle from "lucide-solid/icons/loader-circle";
import PanelRight from "lucide-solid/icons/panel-right";
import RotateCcw from "lucide-solid/icons/rotate-ccw";
import Square from "lucide-solid/icons/square";
import { t } from "./lib/i18n";
import type { RemoteLoopback } from "./lib/chat/remoteLoopback";
import { copyText } from "../../host/src/clipboard";
import { prosaDe } from "./Failure";
import { SignalDot } from "./SignalDot";

const ACTION_ROW =
  "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui text-neutral-950 outline-none transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-50";

/**
 * El menú de un `localhost` de una tarea que corre en otra máquina. **Los mismos
 * tres renglones y en el mismo orden** que cualquier enlace (Abrir aquí, Abrir en mi
 * navegador, Copiar enlace); lo que cambia es la línea de arriba —dónde corre— y que
 * los tres van por el túnel privado de esa máquina. Abierto tal cual, `localhost`
 * sería esta computadora, donde no escucha nada.
 * @layer molecule — Menú de un `localhost` de una tarea que corre en otra máquina.
 */
export function MenuDeEnlaceRemoto(props: { remoto: RemoteLoopback; path?: string; onClose?: () => void }) {
  const r = () => props.remoto;
  const estado = () => r().state();
  const conectando = () => estado()?.kind === "connecting";
  const [copiado, setCopiado] = createSignal(false);
  const [copiando, setCopiando] = createSignal(false);
  const [fallo, setFallo] = createSignal<string | null>(null);
  const [despertando, setDespertando] = createSignal(false);
  let apagar: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    clearTimeout(apagar);
    clearTimeout(closeTimer);
  });

  const copiar = async () => {
    setCopiando(true);
    try {
      const url = await r().copyUrl(props.path);
      await copyText(url);
      setFallo(null);
      setCopiado(true);
      clearTimeout(apagar);
      apagar = setTimeout(() => setCopiado(false), 1500);
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => props.onClose?.(), 650);
    } catch (e) {
      // Un fallo del túnel lo dice su línea; aquí solo el del portapapeles.
      if (!estado() || estado()?.kind === "active") setFallo(prosaDe(e));
    } finally {
      setCopiando(false);
    }
  };
  const despertar = async () => {
    setDespertando(true);
    try {
      await r().wake();
    } finally {
      setDespertando(false);
    }
  };
  const vars = () => ({ machine: r().machine, port: r().port });

  /** Un renglón con su punto: el estado del enlace o de la máquina. */
  const Linea = (p: { tone: "working" | "error" | "off" | "warning"; children: JSX.Element }) => (
    <p role="status" class="m-0 flex items-start gap-2 rounded-md px-2.5 py-2 text-label">
      <SignalDot tone={p.tone} pulse={p.tone === "working"} class="mt-1 shrink-0" />
      <span class="min-w-0">{p.children}</span>
    </p>
  );

  return (
    <div class="flex w-60 flex-col">
      <div class="mb-1 flex items-center justify-between gap-2 border-b border-border px-2.5 pt-1.5 pb-2">
        <span class="flex min-w-0 items-center gap-1.5 text-caption text-neutral-500">
          <Cloud size={12} class="shrink-0" aria-hidden />
          <span class="truncate">{t("markdown.link.runs_on", vars())}</span>
        </span>
        <Show when={estado()?.kind === "active"}>
          <SignalDot tone="success" class="shrink-0" />
        </Show>
      </div>

      <Show
        when={r().status === "awake"}
        fallback={
          <>
            <div class="my-0.5 rounded-md bg-surface-muted px-2.5 py-2">
              <p role="status" class="m-0 flex items-start gap-2 text-label">
                <SignalDot tone={r().status === "asleep" ? "off" : "warning"} class="mt-1 shrink-0" />
                <span class={r().status === "asleep" ? "text-neutral-700" : "text-warning-strong"}>
                  {t(r().status === "asleep" ? "markdown.link.asleep" : "markdown.link.offline", vars())}
                </span>
              </p>
            </div>
            <button
              type="button"
              class={ACTION_ROW}
              disabled={despertando()}
              onClick={() => void (r().status === "asleep" ? despertar() : r().retry())}
            >
              <Show
                when={despertando()}
                fallback={<RotateCcw size={13} class="shrink-0 text-neutral-500" aria-hidden />}
              >
                <LoaderCircle size={13} class="shrink-0 animate-spin text-primary" aria-hidden />
              </Show>
              {r().status === "asleep" ? t("markdown.link.wake", vars()) : t("markdown.link.retry")}
            </button>
          </>
        }
      >
        <Show
          when={!conectando() && !copiando()}
          fallback={
            <div role="status" class="flex items-center gap-2.5 px-2.5 py-3 text-ui text-neutral-500">
              <LoaderCircle size={15} class="shrink-0 animate-spin text-primary" aria-hidden />
              <span>{t("markdown.link.connecting")}</span>
            </div>
          }
        >
          <button
            type="button"
            class={ACTION_ROW}
            onClick={() => {
              r().open("here", props.path);
              props.onClose?.();
            }}
          >
            <PanelRight size={14} class="shrink-0 text-neutral-500" aria-hidden />
            {t("markdown.link.here")}
          </button>
          <button
            type="button"
            class={ACTION_ROW}
            onClick={() => {
              r().open("outside", props.path);
              props.onClose?.();
            }}
          >
            <ExternalLink size={14} class="shrink-0 text-neutral-500" aria-hidden />
            {t("markdown.link.outside")}
          </button>
          <button type="button" class={ACTION_ROW} onClick={() => void copiar()}>
            <Show
              when={copiado()}
              fallback={<Copy size={14} class="shrink-0 text-neutral-500" aria-hidden />}
            >
              <Check size={14} class="shrink-0 text-success-strong" aria-hidden />
            </Show>
            {copiado() ? t("markdown.link.copied") : t("markdown.link.copy")}
          </button>
          <Show when={estado()?.kind === "active"}>
            <div class="my-1 border-t border-border" />
            {/* Cierra el túnel, no el servidor: el agente lo sigue teniendo. */}
            <button
              type="button"
              class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-ui text-neutral-600 outline-none transition-colors hover:bg-error/10 hover:text-error-strong focus-visible:bg-error/10 focus-visible:text-error-strong focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              onClick={() => {
                props.onClose?.();
                void r().stop();
              }}
            >
              <Square size={13} class="shrink-0" aria-hidden />
              {t("markdown.link.stop")}
            </button>
          </Show>
        </Show>

        <Show when={estado()?.kind === "source_closed"}>
          <Linea tone="off">
            <span class="text-neutral-700">{t("markdown.link.source_closed", vars())}</span>
          </Linea>
        </Show>
        <Show when={(() => { const e = estado(); return e?.kind === "failed" ? e.reason : null; })()}>
          {(reason) => (
            <>
              <p role="status" class="m-0 mt-1 rounded-md bg-error/10 px-2.5 py-2 text-xs text-error-strong">
                {t(`markdown.link.failed.${reason()}`, vars())}
              </p>
              {/* Un motor sin túneles no mejora reintentando. */}
              <Show when={reason() !== "unsupported"}>
                <button type="button" class={ACTION_ROW} onClick={() => r().retry()}>
                  <RotateCcw size={13} class="shrink-0 text-neutral-500" aria-hidden />
                  {t("markdown.link.retry")}
                </button>
              </Show>
            </>
          )}
        </Show>
        <Show when={fallo()}>
          {(texto) => (
            <p role="status" class="m-0 mt-1 rounded-md bg-error/10 px-2.5 py-2 text-xs text-error-strong">
              {texto()}
            </p>
          )}
        </Show>
      </Show>
    </div>
  );
}
