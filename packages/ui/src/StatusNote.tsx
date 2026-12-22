import { For, type JSX, Show } from "solid-js";
import { createCopied } from "../../host/src/clipboard.ts";
import { manifiesto, t } from "./lib/i18n";
import { reloadForNewVersion } from "./lib/new-version";
import { prosa } from "./lib/prose";
import {
  ACTION_LABEL_KEY,
  formatStatusPhrase,
  plainSentence,
  type Status,
  type StatusAction,
  statusPresentation,
} from "./lib/status/index";
import { cn } from "./lib/utils";
import { Pressable } from "./Pressable";
import { QuotaRing } from "./QuotaRing";
import { Spinner } from "./Spinner";

type StatusNoteVariant = "row" | "block" | "toast";
export type StatusActionHandlers = Partial<Record<StatusAction, () => void>>;

export type StatusNoteProps = {
  status: Status;
  variant?: StatusNoteVariant;
  /** Permite pasar texto ya resuelto (p. ej. avisos legados); por omisión sale del catálogo. */
  text?: string;
  /** En filas viejas del hilo, `false` oculta el botón «Reintentar». */
  allowRetry?: boolean;
  actions?: StatusActionHandlers;
  onAction?: (action: StatusAction) => void;
  extra?: JSX.Element;
  class?: string;
};

function toneClass(clase: Status["clase"]): string {
  switch (clase) {
    case "error":
      return "text-error-strong";
    case "transient":
      return "text-neutral-500";
    case "quota_limit":
    case "action_required":
      return "text-neutral-700";
    case "info":
      return "text-neutral-500";
  }
}

/**
 * Componente único por clase de estado para Desk y Web (`row` en el hilo, `block` en pantallas/paneles, `toast`).
 * Solo `clase === "error"` lleva rojo, «Hubo un error:», `role="alert"` y «Copiar detalle»: el detalle nunca se pinta.
 * @layer molecule — Estado o error de una operación en fila, bloque o toast; el único aviso de estado.
 */
export function StatusNote(props: StatusNoteProps) {
  const variant = () => props.variant ?? "block";
  const ui = () => statusPresentation(props.status);

  const lang = (): "es" | "en" => (manifiesto().codigo.startsWith("en") ? "en" : "es");
  const locale = () => manifiesto().formato;

  const { copied, copy } = createCopied();

  const message = () => {
    const given = props.text === undefined ? null : plainSentence(props.text);
    if (given) return given;
    const st = props.status;
    if (typeof st.what !== "string" && st.resumesAt === undefined && !st.retries) {
      return prosa(st.what);
    }
    return formatStatusPhrase(st, lang(), { say: t, locale: locale() });
  };

  const prefix = () => t("chat.failure.prefix");
  const showPrefix = () =>
    ui().showPrefix && !message().toLowerCase().startsWith(prefix().toLowerCase());

  const handlerFor = (action: StatusAction | undefined): (() => void) | null => {
    if (!action) return null;
    if (action === "retry" && props.allowRetry === false) return null;
    const explicit = props.actions?.[action];
    if (explicit) return explicit;
    if (props.onAction) return () => props.onAction?.(action);
    if (action === "reload") return reloadForNewVersion;
    return null;
  };

  const resolvedActions = (): { action: StatusAction; run: () => void }[] => {
    const out: { action: StatusAction; run: () => void }[] = [];
    const primary = props.status.action;
    const primaryRun = handlerFor(primary);
    if (primary && primaryRun) out.push({ action: primary, run: primaryRun });
    const secondary = props.status.secondaryAction;
    if (secondary && secondary !== primary) {
      const secondaryRun = handlerFor(secondary);
      if (secondaryRun) out.push({ action: secondary, run: secondaryRun });
    }
    return out;
  };

  const detailText = () => {
    if (props.status.clase !== "error") return "";
    const raw = [props.text, props.status.what].find((text) => typeof text === "string" && text.trim() && !plainSentence(text));
    const d = props.status.detail.trim() || (raw as string | undefined) || "";
    return d !== message() ? d : "";
  };

  const showSpinner = () => ui().icon === "spinner" && !resolvedActions().some((item) => item.action === "retry");

  const body = () => (
    <span class={cn("flex min-w-0 flex-col items-start", variant() === "row" ? "gap-0.5" : "gap-1")}>
      <span class={cn("inline-flex flex-wrap items-baseline gap-x-1.5 break-words", variant() !== "row" && "font-sans text-ui")}>
        <Show when={showSpinner()}>
          <Spinner size={12} class="self-center text-neutral-500" />
        </Show>
        <Show when={ui().icon === "quota"}>
          <span class="self-center">
            <QuotaRing remaining={0} inline toneClass="text-warning-strong" />
          </span>
        </Show>
        <span>
          <Show when={showPrefix()}>
            <strong class="font-medium">{prefix()} </strong>
          </Show>
          {message()}
          <For each={resolvedActions()}>
            {(item, idx) => (
              <>
                {idx() === 0 ? " — " : " · "}
                <Pressable
                  class="cursor-pointer underline underline-offset-2"
                  data-status-action={item.action}
                  onClick={item.run}
                >
                  {t(ACTION_LABEL_KEY[item.action])}
                </Pressable>
              </>
            )}
          </For>
          {props.extra}
        </span>
      </span>
      <Show when={detailText()}>
        {(detail) => (
          <Pressable class="cursor-pointer font-sans text-caption text-neutral-500 underline underline-offset-2" data-status-detail="" onClick={() => void copy(detail())}>
            {t(copied() ? "chat.actions.copied" : "common.failure.detail")}
          </Pressable>
        )}
      </Show>
    </span>
  );

  return (
    <Show
      when={variant() === "row"}
      fallback={
        <div
          class={cn(
            "flex flex-col gap-1",
            variant() === "block" && "py-3 pr-3.5 text-xs",
            toneClass(props.status.clase),
            props.class,
          )}
          role={ui().role}
          data-status-class={props.status.clase}
          data-status-code={props.status.code}
        >
          {body()}
        </div>
      }
    >
      <div
        class={cn(
          "col-start-1 flex items-start gap-3 py-2 text-xs",
          toneClass(props.status.clase),
          props.class,
        )}
        role={ui().role}
        data-sender="system"
        data-status-class={props.status.clase}
        data-status-code={props.status.code}
      >
        <span class="mt-[0.45rem] h-px w-6 shrink-0 bg-border" aria-hidden="true" />
        {body()}
        <span class="mt-[0.45rem] h-px flex-1 bg-border" aria-hidden="true" />
      </div>
    </Show>
  );
}
