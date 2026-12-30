import { Show } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { Button } from "../../../ui/src/Button";
import { EntryPage } from "../../../ui/src/EntryPage";

/** Codes the sign-in return can bring in `?error=`; any other shows the generic one. */
const ERRORS = new Set(["callback_failed", "email_not_verified", "unknown_person", "no_login_yet", "login_banned", "identity_unavailable", "access_required"]);

/** The `?error=` of the sign-in return, as the page shows it, or none. */
export function signInError(search: string): string {
  const code = new URLSearchParams(search).get("error");
  return code ? (ERRORS.has(code) ? code : "callback_failed") : "";
}

/** The sign-in page; its button goes to the edge's `/v1/identity/login`, where WorkOS offers the methods. */
export function WorkosAuthPage(props: {
  loginUrl: string;
  /** `other_account`: hay sesión, pero ninguna cuenta abierta tiene la organización pedida. */
  error: string;
  /** Para qué se entra, cuando quien llega trae algo que ver. */
  note?: string;
  onLogin?: () => void;
  otherOrgUrl?: string;
  onOtherOrg?: () => void;
}) {
  document.title = "Danil";
  return (
    <EntryPage>
      <Show when={props.error}><p class="m-0 text-sm text-error-strong" role="alert">{t(`web.auth.${props.error}`)}</p></Show>
      <Show when={props.note}><p class="m-0 text-body text-neutral-700">{props.note}</p></Show>
      <Button as="a" size="lg" href={props.loginUrl} onClick={props.onLogin}>{t("web.auth.signin")}</Button>
      <Show when={props.otherOrgUrl}>
        {(href) => (
          <Button as="a" variant="ghost" class="min-h-11" href={href()} data-web-auth-other-org="" onClick={props.onOtherOrg}>
            {t("web.platform.other_organization")}
          </Button>
        )}
      </Show>
    </EntryPage>
  );
}
