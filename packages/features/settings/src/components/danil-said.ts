/** La frase de un código del motor, sin traer la sesión de Danil entera (`danil-session.tsx`). */
import "../../../../ui/src/locales/danilPhrases";
import { t } from "../../../../ui/src/lib/i18n";

/** La frase de un código del motor: los de `Failure` (`danil.error.*`) o los del estado (`danil.status.*`). */
export function said(code: string | null | undefined): string {
  if (!code) return t("danil.account.failed");
  const known = (key: string, text: string) => (text === key ? null : text);
  return (
    known(`danil.error.${code}`, t(`danil.error.${code}`)) ??
    known(`danil.status.${code}`, t(`danil.status.${code}`)) ??
    t("danil.account.failed")
  );
}
