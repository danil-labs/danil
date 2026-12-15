/**
 * Diálogo para registrar un plugin privado de organización (`remote_mcp` o
 * `http_template`) pegando su manifiesto JSON (`POST /v1/extensions/private`).
 */
import Puzzle from "lucide-solid/icons/puzzle";
import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Textarea } from "../../../../ui/src/Textarea";
import { extensionActionErrorKind, parsePrivateExtensionManifestInput } from "../model/extensions";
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

function parseErrorText(code: "empty" | "invalid_json" | "not_object" | "missing_fields" | "unsupported_runtime"): string {
  switch (code) {
    case "empty":
      return t("settings.extensions.private.error_empty");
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
  const [validationFailure, setValidationFailure] = createSignal<Failure | null>(null);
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
  const inlineParseFailure = createMemo<Failure | null>(() => {
    if (!manifestText().trim()) return null;
    const current = parsed();
    if (current.ok) return null;
    return { what: parseErrorText(current.error), detail: current.error };
  });

  function reset() {
    setManifestText("");
    setConnectionId("");
    setValidationFailure(null);
    setSubmitFailure(null);
  }

  function close() {
    if (busy()) return;
    reset();
    props.onOpenChange(false);
  }

  async function submit(event: Event) {
    event.preventDefault();
    if (busy()) return;
    setValidationFailure(null);
    setSubmitFailure(null);

    const preview = parsed();
    if (!preview.ok) {
      setValidationFailure({ what: parseErrorText(preview.error), detail: preview.error });
      return;
    }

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

  const canSubmit = () => !busy() && parsed().ok;

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? props.onOpenChange(true) : close())}>
      <DialogContent
        class="grid max-h-[calc(100dvh-48px)] max-w-[580px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0"
        data-private-extension-dialog=""
      >
        <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
          <span
            class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950"
            aria-hidden="true"
          >
            <Puzzle size={20} />
          </span>
          <div class="grid min-w-0 flex-1 gap-0.5">
            <DialogTitle class="m-0 text-sm font-semibold text-neutral-950">
              {t("settings.extensions.private.dialog_title")}
            </DialogTitle>
            <Dialog.Description class="m-0 text-xs text-neutral-500">
              {t("settings.extensions.private.dialog_summary")}
            </Dialog.Description>
          </div>
        </div>

        <form id="private-extension-form" class="min-h-0 overflow-auto py-4" onSubmit={(e) => void submit(e)}>
          <div class="grid gap-4">
            <label class="grid gap-1.5">
              <span class="flex items-center justify-between gap-2 text-xs font-medium text-neutral-700">
                <span>{t("settings.extensions.private.manifest_label")}</span>
                <Show when={validPreview()}>
                  {(valid) => (
                    <Badge forma="dato" tone="success">
                      {`${valid().id} · v${valid().version}`}
                    </Badge>
                  )}
                </Show>
              </span>
              <Textarea
                value={manifestText()}
                onInput={(e) => {
                  setManifestText(e.currentTarget.value);
                  setValidationFailure(null);
                  setSubmitFailure(null);
                }}
                rows={10}
                spellcheck={false}
                placeholder={MANIFEST_PLACEHOLDER}
                class="font-mono text-xs"
                data-private-extension-manifest=""
              />
            </label>

            <label class="grid gap-1.5">
              <span class="text-xs font-medium text-neutral-700">
                {t("settings.extensions.private.connection_label")}
              </span>
              <Input
                value={connectionId()}
                onInput={(e) => setConnectionId(e.currentTarget.value)}
                placeholder={t("settings.extensions.private.connection_placeholder")}
                class="font-mono text-xs"
              />
            </label>

            <Show when={validationFailure() ?? inlineParseFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
            <Show when={submitFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
          </div>
        </form>

        <div class="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={close}>
            {t("settings.extensions.action.cancel")}
          </Button>
          <Button type="submit" form="private-extension-form" variant="primary" size="sm" disabled={!canSubmit()}>
            {busy() ? t("settings.extensions.private.submitting") : t("settings.extensions.private.submit")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
