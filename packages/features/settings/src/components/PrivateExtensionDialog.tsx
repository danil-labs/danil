/**
 * Diálogo para registrar un plugin privado de organización (`remote_mcp` o
 * `http_template`) pegando su manifiesto JSON (`POST /v1/extensions/private`).
 */
import Puzzle from "lucide-solid/icons/puzzle";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { ActionDialog } from "../../../../ui/src/ActionDialog";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { Field } from "../../../../ui/src/Field";
import { IconTile } from "../../../../ui/src/IconTile";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Textarea } from "../../../../ui/src/Textarea";
import {
  extensionActionErrorKind,
  manifestDirectWrites,
  parsePrivateExtensionManifestInput,
  type PrivateManifestParseResult,
} from "../model/extensions";
import { registerOrgPrivateExtension, type ExtensionsCallOptions } from "../queries/extensions";

const MANIFEST_PLACEHOLDER = `{
  "manifest_version": 1,
  "id": "org.acme.crm",
  "version": "1.0.0",
  "display": {
    "name": { "es": "CRM interno", "en": "Internal CRM" },
    "summary": { "es": "Consulta clientes y pedidos." }
  },
  "servers": [
    { "id": "main", "runtime": "remote_mcp", "auth": "none", "remote_url": "https://mcp.acme.example/mcp" }
  ]
}`;

function failureFromRegisterError(error: unknown): Failure {
  const kind = extensionActionErrorKind(error);
  if (kind === "extension_manifest_invalid") {
    return { what: t("settings.extensions.error.manifest_invalid"), detail: "extension_manifest_invalid" };
  }
  if (kind === "organization_admin_required") {
    return { what: t("settings.extensions.error.admin_required"), detail: kind };
  }
  if (kind === "carrier_not_allowed") {
    return { what: t("settings.extensions.error.carrier_not_allowed"), detail: kind };
  }
  return asFailure(error);
}

type ManifestError = Extract<PrivateManifestParseResult, { ok: false }>["error"];

/** Qué corregir del texto pegado; vacío todavía no es un error. */
function parseErrorText(code: ManifestError): string | null {
  switch (code) {
    case "empty":
      return null;
    case "invalid_json":
    case "not_object":
      return t("settings.extensions.private.error_json");
    case "missing_fields":
      return t("settings.extensions.private.error_fields");
    case "unsupported_runtime":
      return t("settings.extensions.private.error_runtime");
  }
}

export function PrivateExtensionDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  callOptions: () => ExtensionsCallOptions;
  onRegistered: () => void | Promise<void>;
}) {
  const [manifestText, setManifestText] = createSignal("");
  const [connectionId, setConnectionId] = createSignal("");
  const [submitFailure, setSubmitFailure] = createSignal<Failure | null>(null);
  const [busy, setBusy] = createSignal(false);

  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  const parsed = createMemo(() => parsePrivateExtensionManifestInput(manifestText()));
  const validPreview = createMemo(() => {
    const current = parsed();
    return current.ok ? current : null;
  });
  const manifestError = createMemo<string | null>(() => {
    const current = parsed();
    return current.ok ? null : parseErrorText(current.error);
  });

  function reset() {
    setManifestText("");
    setConnectionId("");
    setSubmitFailure(null);
  }

  function close() {
    if (busy()) return;
    reset();
    props.onOpenChange(false);
  }

  async function submit() {
    const preview = parsed();
    if (busy() || !preview.ok) return;
    setSubmitFailure(null);

    setBusy(true);
    try {
      const trimmedConn = connectionId().trim();
      await registerOrgPrivateExtension(
        {
          manifest: preview.manifest,
          connection_id: trimmedConn || null,
        },
        props.callOptions(),
      );
      await props.onRegistered();
      if (!alive) return;
      reset();
      props.onOpenChange(false);
    } catch (error) {
      if (!alive) return;
      setSubmitFailure(failureFromRegisterError(error));
    } finally {
      if (alive) setBusy(false);
    }
  }

  return (
    <ActionDialog
      open={props.open}
      onClose={close}
      busy={busy()}
      size="md"
      lead={<IconTile><Puzzle size={20} /></IconTile>}
      title={t("settings.extensions.private.dialog_title")}
      description={t("settings.extensions.private.dialog_summary")}
      onSubmit={() => void submit()}
      data-private-extension-dialog=""
      actions={
        <>
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={close}>
            {t("settings.extensions.action.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={busy() || !parsed().ok}>
            {busy() ? t("settings.extensions.private.submitting") : t("settings.extensions.private.submit")}
          </Button>
        </>
      }
    >
      <Field
        label={t("settings.extensions.private.manifest_label")}
        hint={t("settings.extensions.private.manifest_hint")}
        error={manifestError()}
        aside={
          <Show when={validPreview()}>
            {(valid) => <Badge forma="dato" tone="success">{`${valid().id} · v${valid().version}`}</Badge>}
          </Show>
        }
      >
        {(control) => (
          <Textarea
            {...control}
            value={manifestText()}
            onInput={(e) => {
              setManifestText(e.currentTarget.value);
              setSubmitFailure(null);
            }}
            rows={10}
            spellcheck={false}
            placeholder={MANIFEST_PLACEHOLDER}
            class="font-mono text-xs"
            data-private-extension-manifest=""
          />
        )}
      </Field>
      <Field label={t("settings.extensions.private.connection_label")} hint={t("settings.extensions.private.connection_hint")}>
        {(control) => (
          <Input
            {...control}
            value={connectionId()}
            onInput={(e) => setConnectionId(e.currentTarget.value)}
            placeholder={t("settings.extensions.private.connection_placeholder")}
            class="font-mono text-xs"
          />
        )}
      </Field>
      <Show when={validPreview()}>
        {(valid) => {
          const writes = () => manifestDirectWrites(valid().manifest);
          return (
            <div class="rounded-md border border-border bg-surface px-3 py-2 text-xs text-neutral-500" data-private-extension-direct-writes="">
              <Show
                when={writes().length > 0}
                fallback={<p class="m-0 text-xs text-neutral-500">{t("settings.extensions.direct_writes.none")}</p>}
              >
                <p class="m-0 font-medium text-neutral-950">
                  {t("settings.extensions.direct_writes.title", { count: writes().length })}
                </p>
                <p class="mt-1 mb-1 text-xs text-neutral-500">{t("settings.extensions.direct_writes.note")}</p>
                <ul class="m-0 grid list-disc gap-1 pl-4 font-mono text-xs text-neutral-700">
                  <For each={writes()}>{(entry) => <li class="wrap-anywhere">{entry}</li>}</For>
                </ul>
              </Show>
            </div>
          );
        }}
      </Show>
      <Show when={submitFailure()}>{(f) => <StatusNote class="py-0 pr-0" status={statusFromFailure(f())} />}</Show>
    </ActionDialog>
  );
}
