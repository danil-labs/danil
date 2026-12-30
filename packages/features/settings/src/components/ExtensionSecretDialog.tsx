/**
 * Diálogo genérico para conectar un plugin que declara `auth.kind = "secret"`: sella la clave en
 * `danil-credentials` (`/v1/connectors/connections`) e instala o activa el plugin con el `connection_id`
 * resultante. Sin código por proveedor; el nombre de la clave sale del manifiesto.
 */
import { createSignal, Show } from "solid-js";
import { ActionDialog } from "../../../../ui/src/ActionDialog";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { Field } from "../../../../ui/src/Field";
import { Input } from "../../../../ui/src/Input";
import { lengua, t } from "../../../../ui/src/lib/i18n";
import { PluginMark } from "../../../../ui/src/PluginMark.tsx";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { ExtensionsApiError } from "../../../../platform-client/src/extensions.ts";
import {
  extensionAllowedHosts,
  extensionConnectionProvider,
  extensionMarkSource,
  extensionSecretAuthConfig,
  extensionSecretSlot,
  extensionSecretTitle,
} from "../model/extensions";
import {
  installOrgExtensionFor,
  saveExtensionSecretConnection,
  type ExtensionCatalogItem,
  type ExtensionsCallOptions,
} from "../queries/extensions";

export function ExtensionSecretDialog(props: {
  item: ExtensionCatalogItem;
  name: string;
  onClose: () => void;
  callOptions: () => ExtensionsCallOptions;
  onConnected: () => Promise<void>;
}) {
  const [secret, setSecret] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [empty, setEmpty] = createSignal(false);
  const [failure, setFailure] = createSignal<Failure | null>(null);

  async function submit() {
    const item = props.item;
    if (busy()) return;
    const raw = secret().trim();
    setFailure(null);
    setEmpty(!raw);
    if (!raw) return;
    setBusy(true);
    try {
      const opts = props.callOptions();
      const allowedHosts = extensionAllowedHosts(item);
      const saved = await saveExtensionSecretConnection(
        {
          provider: extensionConnectionProvider(item),
          secrets: { [extensionSecretSlot(item)]: raw },
          auth: extensionSecretAuthConfig(item),
          ...(allowedHosts.length > 0 ? { allowed_hosts: allowedHosts } : {}),
        },
        opts,
      );
      setSecret("");
      await installOrgExtensionFor(item, { connection_id: saved.connection_id }, opts);
      await props.onConnected();
      props.onClose();
    } catch (error) {
      // Un 400 o un 422 al guardar es la clave, no el servicio.
      const rejected = error instanceof ExtensionsApiError && (error.status === 400 || error.status === 422);
      setFailure(rejected ? { what: t("settings.extensions.secret.error_rejected"), detail: asFailure(error).detail } : asFailure(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ActionDialog
      open
      onClose={props.onClose}
      busy={busy()}
      lead={<PluginMark source={extensionMarkSource(props.item)} />}
      title={t("settings.extensions.secret.dialog_title", { name: props.name })}
      description={t("settings.extensions.secret.dialog_summary", { name: props.name })}
      onSubmit={() => void submit()}
      data-extension-secret-dialog=""
      actions={
        <>
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={props.onClose}>
            {t("settings.extensions.action.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={busy()}>
            {busy() ? t("settings.extensions.secret.submitting") : t("settings.extensions.action.connect")}
          </Button>
        </>
      }
    >
      <Field
        label={extensionSecretTitle(props.item, lengua()) || t("settings.extensions.secret.token_label")}
        error={empty() ? t("settings.extensions.secret.error_empty") : null}
      >
        {(control) => (
          <Input
            {...control}
            type="password"
            autocomplete="off"
            spellcheck={false}
            value={secret()}
            placeholder={t("settings.extensions.secret.token_placeholder")}
            disabled={busy()}
            onInput={(ev) => {
              setSecret(ev.currentTarget.value);
              setEmpty(false);
            }}
          />
        )}
      </Field>
      <Show when={failure()}>{(f) => <StatusNote class="py-0 pr-0" status={statusFromFailure(f())} />}</Show>
    </ActionDialog>
  );
}
