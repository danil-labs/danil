/**
 * Diálogo para agregar uno o varios servidores MCP personalizados al workspace,
 * por formulario (URL + autenticación opcional) o pegando un bloque JSON.
 */
import Server from "lucide-solid/icons/server";
import { createMemo, createSignal, onCleanup, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { asFailure, type Failure, statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { t } from "../../../../ui/src/lib/i18n";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../../ui/src/Tabs";
import {
  buildCustomMcpBlock,
  type CustomMcpAuthKind,
  type CustomMcpHeader,
  mcpMutationErrorKind,
  parseMcpBlockPreview,
} from "../model/custom-mcp";
import { addMcpServers } from "../queries/engine-mcp";
import { CustomMcpFormFields, CustomMcpJsonFields, formErrorMessage, jsonErrorMessage } from "./CustomMcpTabs";

function submitFailureOf(error: unknown): Failure {
  const kind = mcpMutationErrorKind(error);
  if (kind === "mcp_values_over_relay") {
    return { what: t("settings.connectors.mcp.error.relay_secrets"), detail: "mcp_values_over_relay" };
  }
  if (kind === "mcp_block_invalid") {
    return { what: t("settings.connectors.mcp.error.json_invalid"), detail: "mcp_block_invalid" };
  }
  if (kind === "name_taken") {
    return { what: t("settings.connectors.mcp.error.name_taken"), detail: "mcp.error.name_taken" };
  }
  if (kind === "invalid_name") {
    return { what: t("settings.connectors.mcp.error.name_invalid"), detail: "mcp.error.invalid_name" };
  }
  return asFailure(error);
}

export function CustomMcpDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: () => void | Promise<void>;
}) {
  const [mode, setMode] = createSignal<"form" | "json">("form");
  const [name, setName] = createSignal("");
  const [url, setUrl] = createSignal("");
  const [auth, setAuth] = createSignal<CustomMcpAuthKind>("none");
  const [bearerToken, setBearerToken] = createSignal("");
  const [showToken, setShowToken] = createSignal(false);
  const [headers, setHeaders] = createSignal<CustomMcpHeader[]>([{ key: "", value: "" }]);
  const [jsonText, setJsonText] = createSignal("");
  const [validationError, setValidationError] = createSignal<string | null>(null);
  const [submitFailure, setSubmitFailure] = createSignal<Failure | null>(null);
  const [busy, setBusy] = createSignal(false);

  let alive = true;
  onCleanup(() => {
    alive = false;
  });

  const jsonPreview = createMemo(() => parseMcpBlockPreview(jsonText()));

  function reset() {
    setMode("form");
    setName("");
    setUrl("");
    setAuth("none");
    setBearerToken("");
    setShowToken(false);
    setHeaders([{ key: "", value: "" }]);
    setJsonText("");
    setValidationError(null);
    setSubmitFailure(null);
  }

  function close() {
    if (busy()) return;
    reset();
    props.onOpenChange(false);
  }

  function updateHeader(index: number, field: "key" | "value", value: string) {
    setValidationError(null);
    setHeaders((prev) => prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row)));
  }

  function addHeaderRow() {
    setHeaders((prev) => [...prev, { key: "", value: "" }]);
  }

  function removeHeaderRow(index: number) {
    setHeaders((prev) => (prev.length <= 1 ? [{ key: "", value: "" }] : prev.filter((_, idx) => idx !== index)));
  }

  async function submit(e: Event) {
    e.preventDefault();
    if (busy()) return;
    setValidationError(null);
    setSubmitFailure(null);

    let block: string;
    if (mode() === "form") {
      const built = buildCustomMcpBlock({
        name: name(),
        url: url(),
        auth: auth(),
        bearerToken: bearerToken(),
        headers: headers(),
      });
      if (!built.ok) {
        setValidationError(formErrorMessage(built.error));
        return;
      }
      block = built.block;
    } else {
      const parsed = jsonPreview();
      if (!parsed.ok) {
        setValidationError(jsonErrorMessage(parsed.error));
        return;
      }
      block = parsed.block;
    }

    setBusy(true);
    try {
      await addMcpServers({ bloque: block });
      await props.onAdded();
      if (!alive) return;
      reset();
      props.onOpenChange(false);
    } catch (error) {
      if (!alive) return;
      setSubmitFailure(submitFailureOf(error));
    } finally {
      if (alive) setBusy(false);
    }
  }

  const canSubmit = () => {
    if (busy()) return false;
    if (mode() === "json") return jsonPreview().ok;
    return name().trim().length > 0 && url().trim().length > 0;
  };

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? props.onOpenChange(true) : close())}>
      <DialogContent
        class="grid max-h-[calc(100dvh-48px)] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0"
        data-custom-mcp-dialog=""
      >
        <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
          <span
            class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted text-neutral-950"
            aria-hidden="true"
          >
            <Server size={20} />
          </span>
          <div class="grid min-w-0 flex-1 gap-0.5">
            <DialogTitle class="m-0 text-sm font-semibold text-neutral-950">
              {t("settings.connectors.mcp.dialog_title")}
            </DialogTitle>
            <Dialog.Description class="m-0 text-xs text-neutral-500">
              {t("settings.connectors.mcp.dialog_summary")}
            </Dialog.Description>
          </div>
        </div>

        <form id="custom-mcp-form" class="min-h-0 overflow-auto py-4" onSubmit={(e) => void submit(e)}>
          <div class="grid gap-4">
            <Tabs
              value={mode()}
              onChange={(next) => {
                setMode(next === "json" ? "json" : "form");
                setValidationError(null);
                setSubmitFailure(null);
              }}
            >
              <TabsList class="border-b border-border">
                <TabsTrigger value="form">{t("settings.connectors.mcp.tab.form")}</TabsTrigger>
                <TabsTrigger value="json">{t("settings.connectors.mcp.tab.json")}</TabsTrigger>
              </TabsList>

              <TabsContent value="form">
                <CustomMcpFormFields
                  name={name()}
                  onNameInput={(v) => {
                    setName(v);
                    setValidationError(null);
                  }}
                  url={url()}
                  onUrlInput={(v) => {
                    setUrl(v);
                    setValidationError(null);
                  }}
                  auth={auth()}
                  onAuthChange={(v) => {
                    setAuth(v);
                    setValidationError(null);
                  }}
                  bearerToken={bearerToken()}
                  onBearerInput={(v) => {
                    setBearerToken(v);
                    setValidationError(null);
                  }}
                  showToken={showToken()}
                  onToggleToken={() => setShowToken((v) => !v)}
                  headers={headers()}
                  onUpdateHeader={updateHeader}
                  onAddHeader={addHeaderRow}
                  onRemoveHeader={removeHeaderRow}
                />
              </TabsContent>

              <TabsContent value="json">
                <CustomMcpJsonFields
                  jsonText={jsonText()}
                  onJsonInput={(v) => {
                    setJsonText(v);
                    setValidationError(null);
                    setSubmitFailure(null);
                  }}
                  preview={jsonPreview()}
                />
              </TabsContent>
            </Tabs>

            <p class="m-0 rounded-md border border-border bg-surface-muted/50 px-3 py-2 text-xs text-neutral-500">
              {t("settings.connectors.mcp.next_turn")}
            </p>

            <Show when={validationError()}>
              {(msg) => (
                <p class="m-0 text-xs text-error-strong" role="alert">
                  {msg()}
                </p>
              )}
            </Show>

            <Show when={submitFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>
          </div>
        </form>

        <div class="flex items-center justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" size="sm" disabled={busy()} onClick={close}>
            {t("settings.connectors.cancel")}
          </Button>
          <Button type="submit" form="custom-mcp-form" variant="primary" size="sm" disabled={!canSubmit()}>
            {busy() ? t("settings.connectors.mcp.saving") : t("settings.connectors.mcp.submit")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
