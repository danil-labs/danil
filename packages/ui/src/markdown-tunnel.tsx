import { createSignal, onCleanup, Show, type JSX } from "solid-js";
import Cloud from "lucide-solid/icons/cloud";
import { t } from "./lib/i18n";
import type { RemoteLoopback } from "./lib/chat/remoteLoopback";
import { copyText } from "../../host/src/clipboard";
import { prosaDe } from "./Failure";
import { ITEM_DE_MENU } from "./Popover";
import { SignalDot } from "./SignalDot";

/**
 * El menú de un `localhost` de una tarea que corre en otra máquina. **Los mismos
 * tres renglones y en el mismo orden** que cualquier enlace (Abrir aquí, Abrir en mi
 * navegador, Copiar enlace); lo que cambia es la línea de arriba —dónde corre— y que
 * los tres van por el túnel privado de esa máquina. Abierto tal cual, `localhost`
 * sería esta computadora, donde no escucha nada.
 */
export function MenuDeEnlaceRemoto(props: { remoto: RemoteLoopback; path?: string }) {
  const r = () => props.remoto;
  const estado = () => r().state();
  const conectando = () => estado()?.kind === "connecting";
  const [copiado, setCopiado] = createSignal(false);
  const [fallo, setFallo] = createSignal<string | null>(null);
  const [despertando, setDespertando] = createSignal(false);
  let apagar: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(apagar));

  const copiar = async () => {
    try {
      await copyText(await r().copyUrl(props.path));
      setFallo(null);
      setCopiado(true);
      clearTimeout(apagar);
      apagar = setTimeout(() => setCopiado(false), 1500);
    } catch (e) {
      // Un fallo del túnel lo dice su línea; aquí solo el del portapapeles.
      if (!estado() || estado()?.kind === "active") setFallo(prosaDe(e));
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
    <p role="status" class="m-0 flex max-w-72 items-start gap-2 px-2 py-1.5 text-label">
      <SignalDot tone={p.tone} pulse={p.tone === "working"} class="mt-1" />
      <span class="min-w-0">{p.children}</span>
    </p>
  );

  return (
    <div class="flex flex-col">
      <p class="m-0 flex items-center gap-1 px-2 pt-1.5 pb-1 text-caption text-neutral-500">
        <Cloud size={12} aria-hidden />
        {t("markdown.link.runs_on", vars())}
      </p>

      <Show
        when={r().status === "awake"}
        fallback={
          <>
            <Linea tone={r().status === "asleep" ? "off" : "warning"}>
              <span class={r().status === "asleep" ? "text-neutral-700" : "text-warning-strong"}>
                {t(r().status === "asleep" ? "markdown.link.asleep" : "markdown.link.offline", vars())}
              </span>
            </Linea>
            <button type="button" class={ITEM_DE_MENU} disabled={despertando()} onClick={() => void (r().status === "asleep" ? despertar() : r().retry())}>
              {r().status === "asleep" ? t("markdown.link.wake", vars()) : t("markdown.link.retry")}
            </button>
          </>
        }
      >
        <button type="button" class={ITEM_DE_MENU} disabled={conectando()} onClick={() => r().open("here", props.path)}>
          {t("markdown.link.here")}
        </button>
        <button type="button" class={ITEM_DE_MENU} disabled={conectando()} onClick={() => r().open("outside", props.path)}>
          {t("markdown.link.outside")}
        </button>
        <button type="button" class={ITEM_DE_MENU} disabled={conectando()} onClick={() => void copiar()}>
          {copiado() ? t("markdown.link.copied") : t("markdown.link.copy")}
        </button>
        <Show when={estado()?.kind === "active"}>
          {/* Cierra el túnel, no el servidor: el agente lo sigue teniendo. */}
          <button type="button" class={ITEM_DE_MENU} onClick={() => void r().stop()}>
            {t("markdown.link.stop")}
          </button>
        </Show>

        <Show when={conectando()}>
          <Linea tone="working">
            <span class="text-neutral-500">{t("markdown.link.connecting")}</span>
          </Linea>
        </Show>
        <Show when={estado()?.kind === "source_closed"}>
          <Linea tone="off">
            <span class="text-neutral-700">{t("markdown.link.source_closed", vars())}</span>
          </Linea>
        </Show>
        <Show when={(() => { const e = estado(); return e?.kind === "failed" ? e.reason : null; })()}>
          {(reason) => (
            <>
              <Linea tone="error">
                <span class="text-error-strong">{t(`markdown.link.failed.${reason()}`, vars())}</span>
              </Linea>
              {/* Un motor sin túneles no mejora reintentando. */}
              <Show when={reason() !== "unsupported"}>
                <button type="button" class={ITEM_DE_MENU} onClick={() => r().retry()}>
                  {t("markdown.link.retry")}
                </button>
              </Show>
            </>
          )}
        </Show>
        <Show when={fallo()}>
          {(texto) => (
            <Linea tone="error">
              <span class="text-error-strong">{texto()}</span>
            </Linea>
          )}
        </Show>
      </Show>
    </div>
  );
}
