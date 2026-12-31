import TriangleAlert from "lucide-solid/icons/triangle-alert";
import { createEffect, createMemo, createResource, createUniqueId, type JSX, on, onCleanup, Show, untrack } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { formatCreditsCount } from "../../../../ui/src/lib/tasks/danil-services.ts";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { desktopDownload, noticeContext, personalSwitch, planNoticeReader, type PlanNoticeReader, reactivate } from "../queries/plan-notice";

const credits = (amount: number) => t("chat.credits.amount", { count: formatCreditsCount(amount) });

/**
 * El aviso de vencimiento pegado encima del composer, según plan y rol (`model/plan-notice.ts`). Solo avisa y
 * ofrece la salida: no bloquea el envío ni toca lo que el composer hace. Sin workspace, o si treasury no
 * responde, no sale. `children` es lo que va en su sitio cuando no hay aviso de plan: nunca salen los dos.
 */
export function PlanNotice(props: { workspace?: string | null; reader?: PlanNoticeReader; children?: JSX.Element }) {
  const titleId = createUniqueId();
  const reader = untrack(() => props.reader) ?? planNoticeReader;
  // La clave es texto: `props.workspace` sale de los grupos del riel, que se emiten de nuevo con cada cambio
  // ajeno. Un objeto nuevo en cada emisión relanzaba la lectura y abortaba la que iba en vuelo.
  const key = createMemo(() => (props.workspace ? `${props.workspace}|${noticeContext() ?? ""}` : null));
  // Una lectura por workspace y contexto; la anterior se suelta al cambiar o al desmontar.
  let inflight: AbortController | undefined;
  const release = () => { inflight?.abort(); inflight = undefined; };
  onCleanup(release);
  createEffect(on(key, (current) => { if (!current) release(); }, { defer: true }));
  const [read] = createResource(key, () => {
    const context = untrack(noticeContext);
    // Con el plan guardado y vigente se pinta sin esperar ni parpadear.
    const known = reader.peek(context);
    if (known !== undefined) {
      release();
      return known;
    }
    // La nueva se suma antes de soltar la anterior: si comparten contexto, la petición compartida sigue viva.
    const previous = inflight;
    const controller = new AbortController();
    inflight = controller;
    const reading = reader.read(context, controller.signal).finally(() => { if (inflight === controller) inflight = undefined; });
    previous?.abort();
    return reading;
  });
  const [personal] = createResource(
    () => (read()?.notice.kind === "team_member" ? read()!.org : null),
    () => personalSwitch(),
  );
  return (
    <Show when={key() ? read() : null} fallback={props.children}>
      {(value) => {
        const notice = () => value().notice;
        const pro = () => notice().kind === "pro_expired";
        return (
          <Callout
            role="status"
            tone={pro() ? "warning" : "error"}
            layout="stacked"
            data-plan-notice={notice().kind}
            class="mb-1.5 w-full"
            icon={<TriangleAlert size={16} />}
            titleId={titleId}
            titleAs="h2"
            title={pro() ? t("chat.plan_notice.pro.title") : t("chat.plan_notice.team.title", { plan: notice().plan })}
            actions={
              <>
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
              </>
            }
          >
            <p class="m-0">
              {t(notice().kind === "team_owner" ? "chat.plan_notice.team.owner_body" : notice().kind === "team_member" ? "chat.plan_notice.team.member_body" : "chat.plan_notice.pro.body")}
            </p>
            <Show when={value().credits}>
              {(line) => (
                <p class="m-0 tabular-nums" data-plan-notice-credits="">
                  {t(line().key, { purchased: credits(line().purchased), included: credits(line().included ?? 0) })}
                </p>
              )}
            </Show>
          </Callout>
        );
      }}
    </Show>
  );
}
