import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { createResource, createUniqueId, onCleanup, Show } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { formatCreditsCount } from "../../../../ui/src/lib/tasks/danil-services.ts";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { desktopDownload, noticeContext, personalSwitch, readPlanNotice, reactivate } from "../queries/plan-notice";

const credits = (amount: number) => t("chat.credits.amount", { count: formatCreditsCount(amount) });

/**
 * El aviso de vencimiento pegado encima del composer, según plan y rol (`model/plan-notice.ts`). Solo avisa y
 * ofrece la salida: no bloquea el envío ni toca lo que el composer hace. Sin workspace, o si treasury no
 * responde, no sale.
 */
export function PlanNotice(props: { workspace?: string | null }) {
  const titleId = createUniqueId();
  // Una lectura por workspace y contexto; la anterior se suelta al cambiar o al desmontar.
  let inflight: AbortController | undefined;
  onCleanup(() => inflight?.abort());
  const [read] = createResource(
    () => (props.workspace ? { workspace: props.workspace, context: noticeContext() } : false),
    (source) => {
      inflight?.abort();
      inflight = new AbortController();
      return readPlanNotice(source.context, inflight.signal);
    },
  );
  const [personal] = createResource(
    () => (read()?.notice.kind === "team_member" ? read()!.org : null),
    () => personalSwitch(),
  );
  return (
    <Show when={read()}>
      {(value) => {
        const notice = () => value().notice;
        const pro = () => notice().kind === "pro_expired";
        return (
          <section
            role="status"
            aria-labelledby={titleId}
            data-plan-notice={notice().kind}
            class={cn(
              "mb-1.5 flex w-full flex-col gap-2 rounded-lg border bg-surface-raised px-3 py-2.5 shadow-sm",
              pro() ? "border-warning-strong/40" : "border-error-strong/40",
            )}
          >
            <div class="flex items-start gap-2">
              <TriangleAlert size={16} aria-hidden="true" class={cn("mt-0.5 shrink-0", pro() ? "text-warning-strong" : "text-error-strong")} />
              <div class="flex min-w-0 flex-col gap-0.5">
                <h2 id={titleId} class="m-0 text-ui font-semibold text-neutral-950">
                  {pro() ? t("chat.plan_notice.pro.title") : t("chat.plan_notice.team.title", { plan: notice().plan })}
                </h2>
                <p class="m-0 text-caption leading-[1.5] text-neutral-700">
                  {t(notice().kind === "team_owner" ? "chat.plan_notice.team.owner_body" : notice().kind === "team_member" ? "chat.plan_notice.team.member_body" : "chat.plan_notice.pro.body")}
                </p>
                <Show when={value().credits}>
                  {(line) => (
                    <p class="m-0 text-caption text-neutral-500 tabular-nums" data-plan-notice-credits="">
                      {t(line().key, { purchased: credits(line().purchased), included: credits(line().included ?? 0) })}
                    </p>
                  )}
                </Show>
              </div>
            </div>
            <div class="flex flex-wrap items-center justify-end gap-2">
              <Show when={notice().kind === "team_owner"}>
                <Button size="sm" variant="terminal" data-plan-notice-reactivate="" onClick={() => void reactivate(value().org).catch(() => undefined)}>
                  {t("chat.plan_notice.reactivate")}
                </Button>
              </Show>
              <Show when={notice().kind === "team_member" ? personal() : null}>
                {(open) => (
                  <Button size="sm" variant="secondary" data-plan-notice-personal="" onClick={() => void open()().catch(() => undefined)}>
                    {t("chat.plan_notice.personal")}
                  </Button>
                )}
              </Show>
              <Show when={pro()}>
                <Show when={desktopDownload()}>
                  {(download) => (
                    <Button as="a" size="sm" variant="secondary" href={download().url} rel="noopener" download="" data-plan-notice-download={download().platform}>
                      {t("chat.plan_notice.download")}
                    </Button>
                  )}
                </Show>
                <Button size="sm" variant="terminal" data-plan-notice-reactivate="pro" onClick={() => void reactivate(value().org, "pro").catch(() => undefined)}>
                  {t("chat.plan_notice.reactivate_pro")}
                </Button>
              </Show>
            </div>
          </section>
        );
      }}
    </Show>
  );
}
