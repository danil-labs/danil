/**
 * Diálogo genérico para conectar una extensión que declara `auth.kind = "secret"`:
 * sella el token en `danil-credentials` (`/v1/connectors/connections`) e instala/activa
 * la extensión con el `connection_id` resultante. Sin código específico por proveedor.
 */
import { createSignal, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import {
  extensionAllowedHosts,
  extensionConnectionProvider,
  extensionSecretAuthConfig,
  extensionSecretSlot,
} from "../model/extensions";
import {
  installOrgExtensionFor,
  saveExtensionSecretConnection,
  type ExtensionCatalogItem,
  type ExtensionsCallOptions,
} from "../queries/extensions";

export function ExtensionSecretDialog(props: {
  item: ExtensionCatalogItem | null;
  name: string;
  onClose: () => void;
  callOptions: () => ExtensionsCallOptions;
  onConnected: () => Promise<void>;
}) {
  const [token, setToken] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);

  const resetAndClose = () => {
    setToken("");
    setFailure(null);
    props.onClose();
  };

  async function submit(ev: Event) {
    ev.preventDefault();
    const item = props.item;
    if (!item || busy()) return;
    const raw = token().trim();
    if (!raw) {
      setFailure({ what: t("settings.extensions.secret.error_empty"), detail: "empty_token" });
      return;
    }
    setBusy(true);
    setFailure(null);
    try {
      const opts = props.callOptions();
      const allowedHosts = extensionAllowedHosts(item);
      const slot = extensionSecretSlot(item);
      const saved = await saveExtensionSecretConnection(
        {
          provider: extensionConnectionProvider(item),
          secrets: { [slot]: raw },
          auth: extensionSecretAuthConfig(item),
          ...(allowedHosts.length > 0 ? { allowed_hosts: allowedHosts } : {}),
        },
        opts,
      );
      setToken("");
      await installOrgExtensionFor(item, { connection_id: saved.connection_id }, opts);
      await props.onConnected();
      resetAndClose();
    } catch (error) {
      setFailure(asFailure(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(props.item)} onOpenChange={(open) => { if (!open) resetAndClose(); }}>
      <DialogContent class="grid max-w-[480px] gap-4" data-extension-secret-dialog="">
        <div class="grid gap-1">
          <DialogTitle class="m-0 text-base font-semibold text-neutral-950">
            {t("settings.extensions.secret.dialog_title", { name: props.name })}
          </DialogTitle>
          <Dialog.Description class="m-0 text-ui text-neutral-500">
            {t("settings.extensions.secret.dialog_summary")}
          </Dialog.Description>
        </div>

        <form class="grid gap-3" onSubmit={(ev) => void submit(ev)}>
          <label class="grid gap-1.5">
            <span class="text-xs font-medium text-neutral-700">
              {t("settings.extensions.secret.token_label")}
            </span>
            <Input
              type="password"
              autocomplete="off"
              spellcheck={false}
              value={token()}
              placeholder={t("settings.extensions.secret.token_placeholder")}
              disabled={busy()}
              onInput={(ev) => setToken(ev.currentTarget.value)}
            />
          </label>

          <Show when={failure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>

          <div class="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={resetAndClose}>
              {t("settings.extensions.action.cancel")}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={busy()}>
              {busy() ? t("settings.extensions.secret.submitting") : t("settings.extensions.secret.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
