import { Show } from "solid-js";
import { enfocar } from "./lib/focus";
import { t } from "./lib/i18n";
import { Button } from "./Button";
import { Input } from "./Input";
import type { ManualLoginMode } from "./lib/account-auth.ts";
import "./locales/settingsPhrases";

/** @layer organism — Formulario para pegar el código de inicio de sesión de un proveedor. */
export function LoginCodeForm(props: {
  value: string;
  onInput: (value: string) => void;
  onSubmit: () => void;
  submitting?: boolean;
  error?: string | null;
  mode?: ManualLoginMode;
}) {
  const mode = () => props.mode ?? "code";
  const placeholder = () =>
    mode() === "callback_url"
      ? t("settings.accounts.callback_url_placeholder")
      : mode() === "hosted_code"
        ? t("settings.accounts.hosted_code_placeholder")
        : t("settings.accounts.code_placeholder");
  const submitLabel = () =>
    props.submitting
      ? t("settings.accounts.sending_code")
      : mode() === "callback_url" || mode() === "hosted_code"
        ? t("settings.accounts.send_callback_url")
        : t("settings.accounts.send_code");
  return (
    <div class="flex flex-col gap-1.5" data-login-code-mode={mode()}>
      <form
        class="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!props.submitting && props.value.trim()) props.onSubmit();
        }}
      >
        <Input
          variant="plain"
          class="min-w-0 flex-1 min-h-9 rounded-md border border-border-strong bg-surface px-[11px] py-[7px] font-mono text-xs text-neutral-950 outline-none placeholder:text-neutral-500 focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          ref={enfocar}
          autocomplete="off"
          spellcheck={false}
          disabled={props.submitting}
          aria-label={placeholder()}
          placeholder={placeholder()}
          value={props.value}
          onInput={(event) => props.onInput(event.currentTarget.value)}
          data-login-code-input=""
        />
        <Button size="sm" type="submit" disabled={props.submitting || !props.value.trim()}>
          {submitLabel()}
        </Button>
      </form>
      <Show when={props.error}>
        {(err) => (
          <p role="alert" data-login-code-error="" class="m-0 whitespace-pre-line text-xs text-error-strong">
            {err()}
          </p>
        )}
      </Show>
    </div>
  );
}
