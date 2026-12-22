/**
 * Las franjas del agente sobre la vista en vivo: si el agente maneja el navegador (tomar el control,
 * devolverlo, detenerlo) y la aprobación de un dominio sensible. Solo presenta; las acciones las
 * decide `BrowserScreen`.
 */
import { Bot, ShieldAlert } from "lucide-solid";
import { Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Callout } from "../../../../ui/src/Callout";
import { t } from "../../../../ui/src/lib/i18n";

export function BrowserAgentNotices(props: {
  agent: { connected: boolean; controller: "agent" | "person" };
  approvalDomain: string | null;
  onTakeControl: () => void;
  onReleaseControl: () => void;
  onStopAgent: () => void;
  onDecideDomain: (allow: boolean) => void;
}) {
  return (
    <>
      <Show when={props.agent.connected}>
        <Callout
          class="mx-2 mt-2"
          role="status"
          tone={props.agent.controller === "agent" ? "raised" : "neutral"}
          icon={<Bot size={14} aria-hidden="true" />}
          title={props.agent.controller === "agent" ? t("shell.browser.agent.active") : t("shell.browser.agent.paused")}
          actions={
            <>
              <Show
                when={props.agent.controller === "agent"}
                fallback={
                  <Button variant="secondary" size="sm" onClick={() => props.onReleaseControl()}>
                    {t("shell.browser.agent.release")}
                  </Button>
                }
              >
                <Button variant="secondary" size="sm" onClick={() => props.onTakeControl()}>
                  {t("shell.browser.agent.take_control")}
                </Button>
              </Show>
              <Button variant="danger" size="sm" onClick={() => props.onStopAgent()}>
                {t("shell.browser.agent.stop")}
              </Button>
            </>
          }
        >
          <Show when={props.agent.controller === "agent"}>{t("shell.browser.agent.active_hint")}</Show>
        </Callout>
      </Show>

      <Show when={props.approvalDomain}>
        {(domain) => (
          <Callout
            class="mx-2 mt-2"
            role="alert"
            tone="warning"
            icon={<ShieldAlert size={14} aria-hidden="true" />}
            title={t("shell.browser.agent.approval_title", { domain: domain() })}
            actions={
              <>
                <Button variant="secondary" size="sm" onClick={() => props.onDecideDomain(false)}>
                  {t("shell.browser.agent.deny")}
                </Button>
                <Button variant="primary" size="sm" onClick={() => props.onDecideDomain(true)}>
                  {t("shell.browser.agent.allow")}
                </Button>
              </>
            }
          >
            {t("shell.browser.agent.approval_hint")}
          </Callout>
        )}
      </Show>
    </>
  );
}
