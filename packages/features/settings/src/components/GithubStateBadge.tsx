import { Badge } from "../../../../ui/src/Badge";
import { t } from "../../../../ui/src/lib/i18n";
import type { GithubAccountState } from "./GithubAccountTypes";

/** El estado de GitHub en la cabecera de la sección. La acción que toca va en el cuerpo, nunca aquí. */
export function GithubStateBadge(props: { state: GithubAccountState }) {
  const s = () => props.state;
  const view = (): { tone: "neutral" | "success" | "warning"; text: string } => {
    if (s().waiting) return { tone: "neutral", text: t("providers.github.state.waiting") };
    if (s().license) return { tone: "neutral", text: t("providers.github.account.license_badge") };
    if (s().reauthorize) return { tone: "warning", text: t("providers.github.account.reauthorize_badge") };
    if (s().unavailable) return { tone: "warning", text: t("providers.github.state.unavailable") };
    if (s().connected) return { tone: "success", text: t("providers.github.state.connected") };
    return { tone: "neutral", text: t("providers.github.state.disconnected") };
  };
  return (
    <Badge tone={view().tone} data-github-state="">
      {view().text}
    </Badge>
  );
}
