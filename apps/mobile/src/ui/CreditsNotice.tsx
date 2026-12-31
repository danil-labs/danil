import { creditsNotice } from "@danil/tasks";
import { openBilling } from "../lib/billing";
import type { CreditsReading } from "../lib/edge";
import { w } from "../lib/i18n";
import { NoticeCard } from "./NoticeStack";
import { StatusNote } from "./StatusNote";

type Words = Parameters<typeof w>[0];

/**
 * Antes de enviar con Danil Credits elegido: treasury dice que falta saldo o que no se admite, y qué se puede hacer.
 * No cambia el modelo ni bloquea el envío; sin respuesta no sale.
 * @layer molecule — Aviso de Danil Credits sin saldo o no admitido, encima del cuadro de escribir.
 */
export function CreditsNotice({ reading, onUseOther, onConnect }: { reading: CreditsReading | null; onUseOther?: () => void; onConnect?: () => void }) {
  const notice = creditsNotice(reading);
  if (!notice || !reading) return null;
  const other = onUseOther ?? onConnect;
  return (
    <NoticeCard testID={`credits-notice-${notice.reason}`} style={{ marginBottom: 8 }}>
      <StatusNote
        status={{
          code: notice.reason,
          clase: "action_required",
          what: `${w(notice.title as Words)} ${w(notice.body as Words)}`,
          action: "switch_account",
          secondaryAction: notice.buy ? "top_up" : undefined,
          detail: "",
          reportable: false,
        }}
        actionLabels={onUseOther ? undefined : { switch_account: w("chat.credits_notice.connect") }}
        actions={{ ...(other ? { switch_account: other } : {}), top_up: () => openBilling({ org: reading.org }) }}
        style={{ paddingVertical: 0 }}
      />
    </NoticeCard>
  );
}
