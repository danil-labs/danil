import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { createEffect, createMemo, onCleanup, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { t } from "../../../../ui/src/lib/i18n";
import { CREDITS_RECHECK_MS, type CreditsAccess, creditsNotice } from "../../../../ui/src/lib/tasks/credits-access.ts";
import { createDanilCreditsBalance } from "../queries/danil-credits-balance";

/**
 * El aviso antes de enviar cuando la tarea va con Danil Credits y treasury dice que no se puede usar: sin saldo o no
 * admitida. Se monta solo con ese modelo elegido: sin él no se lee el saldo. Avisa y ofrece la salida; no cambia el modelo elegido ni bloquea el envío. Sin respuesta no sale. A la vista, relee al volver a la
 * ventana y cada 30 s, para quitarse solo cuando ya hay créditos.
 * @layer organism — Aviso de Danil Credits sin saldo o no admitido, encima del composer.
 */
export function CreditsGate(props: {
  /** Elegir otra cuenta ya conectada; sin ninguna, se ofrece conectar. */
  onUseOther?: () => void;
  onConnect?: () => void;
  onBuy?: () => void;
  /** El veredicto; solo las pruebas lo cambian. */
  access?: () => CreditsAccess | null;
}) {
  const balance = createDanilCreditsBalance({ enabled: () => !props.access });
  const notice = () => creditsNotice(props.access ? props.access() : balance.access());
  const shown = createMemo(() => Boolean(notice()));
  createEffect(() => {
    if (!shown() || props.access) return;
    const recheck = () => { if (document.visibilityState === "visible") void balance.refresh(); };
    const timer = setInterval(recheck, CREDITS_RECHECK_MS);
    document.addEventListener("visibilitychange", recheck);
    onCleanup(() => { clearInterval(timer); document.removeEventListener("visibilitychange", recheck); });
  });
  return (
    <Show when={notice()}>
      {(value) => (
        <Callout
          role="status"
          tone="warning"
          layout="stacked"
          data-credits-notice={value().reason}
          class="mb-1.5 w-full"
          icon={<TriangleAlert size={16} />}
          title={t(value().title)}
          actions={
            <>
              <Show when={value().buy && props.onBuy}>
                <Button size="sm" variant="secondary" data-credits-buy="" onClick={() => props.onBuy?.()}>
                  {t("chat.failure.top_up")}
                </Button>
              </Show>
              <Show
                when={props.onUseOther}
                fallback={
                  <Show when={props.onConnect}>
                    <Button size="sm" variant="terminal" data-credits-connect="" onClick={() => props.onConnect?.()}>
                      {t("chat.credits_notice.connect")}
                    </Button>
                  </Show>
                }
              >
                <Button size="sm" variant="terminal" data-credits-other="" onClick={() => props.onUseOther?.()}>
                  {t("chat.failure.other_account")}
                </Button>
              </Show>
            </>
          }
        >
          <p class="m-0">{t(value().body)}</p>
        </Callout>
      )}
    </Show>
  );
}
