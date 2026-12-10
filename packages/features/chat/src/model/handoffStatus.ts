import type { HandoffPresentation } from "../../../../ui/src/lib/handoff.ts";
import { t } from "../../../../ui/src/lib/i18n";

export function handoffStatus(handoff: NonNullable<HandoffPresentation>): string {
  switch (handoff.phase) {
    case "waiting-close": return t("chat.activity.preparing");
    case "submitting": return t("chat.activity.preparing");
    case "awaiting-start": return t("chat.activity.preparing");
  }
}
