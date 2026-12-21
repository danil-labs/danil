import UserRound from "lucide-solid/icons/user-round";
import { type JSX } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { Button } from "../../../ui/src/Button";

/** El pie representa las preferencias del equipo, independientemente de la cuenta abierta. */
export default function DanilFooterEntry(props: { collapsed: boolean; onOpen: () => void; fallback?: JSX.Element }) {
  return <Button type="button" variant="chrome" size="iconCompact" muted data-danil-foot="preferences" aria-label={t("shell.profile.preferences")} title={t("shell.profile.preferences")} onClick={() => props.onOpen()}>
    <UserRound size={17} aria-hidden="true" />
  </Button>;
}
