import { createMemo, createResource, Show, untrack } from "solid-js";
import type { GroupSend } from "../../../session/src/group-account";
import { t } from "../../../ui/src/lib/i18n";
import { formatCreditsCount } from "../../../ui/src/lib/tasks/danil-services.ts";
import type { watchOrganizationCredits } from "./organization-credits-watch";
import type { OrgTile } from "./organization-rail-model";
import { organizationDisplayLabel } from "./organization-label";

export function OrganizationWorkspaceTooltip(props: { tile: OrgTile; stale?: boolean; active: boolean; send: GroupSend; credits: ReturnType<typeof watchOrganizationCredits> }) {
  // Clave de texto: un objeto nuevo en cada emisión del riel relanzaba la lectura aunque nada hubiera cambiado.
  const key = createMemo(() => (props.active ? JSON.stringify([props.tile.context.context_id, props.tile.context.org, props.credits.revision()]) : null));
  const [balance] = createResource(key, () => untrack(() => {
    const { context_id: context, org, org_name, plan } = props.tile.context;
    return props.credits.read({ context, org, name: org_name ?? org, plan }, props.send);
  }));
  return <div class="grid gap-0.5" data-organization-tooltip={props.tile.context.context_id}>
    <span class="font-semibold">{props.tile.name}<Show when={props.stale}><span class="font-normal opacity-80"> · {t("shell.rail.attention_stale")}</span></Show></span>
    <span class="font-normal opacity-80">{t("shell.rail.tip_account", { org: organizationDisplayLabel({ name: props.tile.context.org_name ?? props.tile.context.org, plan: props.tile.context.plan, personal: props.tile.context.personal, type: props.tile.context.org_type }) || (props.tile.context.org_name ?? props.tile.context.org), email: props.tile.context.email ?? "" })}</span>
    <span class="font-normal tabular-nums"><Show when={!balance.loading} fallback={t("shell.rail.tip_balance_loading")}>{balance() == null ? t("shell.rail.tip_balance_unavailable") : t("shell.rail.tip_balance", { amount: t("chat.credits.amount", { count: formatCreditsCount(balance()!) }) })}</Show></span>
  </div>;
}
