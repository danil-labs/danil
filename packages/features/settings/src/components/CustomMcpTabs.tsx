/**
 * Campos de formulario y vista previa JSON del diálogo «Agregar servidor MCP».
 */
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import Eye from "lucide-solid/icons/eye";
import EyeOff from "lucide-solid/icons/eye-off";
import Plus from "lucide-solid/icons/plus";
import Trash2 from "lucide-solid/icons/trash-2";
import { For, Index, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Input } from "../../../../ui/src/Input";
import { t } from "../../../../ui/src/lib/i18n";
import { Select } from "../../../../ui/src/Select";
import { Textarea } from "../../../../ui/src/Textarea";
import type {
  BuildMcpBlockError,
  CustomMcpAuthKind,
  CustomMcpHeader,
  ParseMcpBlockError,
  ParseMcpBlockResult,
} from "../model/custom-mcp";

const JSON_EXAMPLE = `{
  "mcpServers": {
    "danil-crm": {
      "url": "https://crm-mcp.danil.ai/mcp",
      "headers": {
        "Authorization": "Bearer dnl_crm_..."
      }
    }
  }
}`;

export function formErrorMessage(error: BuildMcpBlockError): string {
  switch (error.kind) {
    case "name_empty":
      return t("settings.connectors.mcp.error.name_empty");
    case "name_invalid":
      return t("settings.connectors.mcp.error.name_invalid");
    case "name_reserved":
      return t("settings.connectors.mcp.error.name_reserved");
    case "url_empty":
      return t("settings.connectors.mcp.error.url_empty");
    case "url_invalid":
      return t("settings.connectors.mcp.error.url_invalid");
    case "bearer_empty":
      return t("settings.connectors.mcp.error.bearer_empty");
    case "headers_empty":
      return t("settings.connectors.mcp.error.headers_empty");
    case "header_incomplete":
      return t("settings.connectors.mcp.error.header_incomplete");
  }
}

export function jsonErrorMessage(error: ParseMcpBlockError): string {
  switch (error.kind) {
    case "empty":
      return t("settings.connectors.mcp.error.json_empty");
    case "invalid_json":
      return t("settings.connectors.mcp.error.json_invalid");
    case "not_object":
    case "no_servers":
      return t("settings.connectors.mcp.error.json_no_servers");
    case "invalid_entry":
      return t("settings.connectors.mcp.error.json_entry_invalid", { name: error.name });
    case "invalid_name":
      return t("settings.connectors.mcp.error.json_name_invalid", { name: error.name });
    case "reserved_name":
      return t("settings.connectors.mcp.error.name_reserved");
  }
}

export function CustomMcpFormFields(props: {
  name: string;
  onNameInput: (value: string) => void;
  url: string;
  onUrlInput: (value: string) => void;
  auth: CustomMcpAuthKind;
  onAuthChange: (auth: CustomMcpAuthKind) => void;
  bearerToken: string;
  onBearerInput: (value: string) => void;
  showToken: boolean;
  onToggleToken: () => void;
  headers: readonly CustomMcpHeader[];
  onUpdateHeader: (index: number, field: "key" | "value", value: string) => void;
  onAddHeader: () => void;
  onRemoveHeader: (index: number) => void;
}) {
  return (
    <div class="grid gap-3.5 pt-4">
      <div class="grid gap-1.5">
        <label for="custom-mcp-name" class="text-xs font-medium text-neutral-700">
          {t("settings.connectors.mcp.field.name")}
        </label>
        <Input
          id="custom-mcp-name"
          autocomplete="off"
          spellcheck={false}
          placeholder={t("settings.connectors.mcp.field.name_placeholder")}
          value={props.name}
          onInput={(e) => props.onNameInput(e.currentTarget.value)}
        />
      </div>

      <div class="grid gap-1.5">
        <label for="custom-mcp-url" class="text-xs font-medium text-neutral-700">
          {t("settings.connectors.mcp.field.url")}
        </label>
        <Input
          id="custom-mcp-url"
          type="url"
          autocomplete="off"
          spellcheck={false}
          placeholder={t("settings.connectors.mcp.field.url_placeholder")}
          value={props.url}
          onInput={(e) => props.onUrlInput(e.currentTarget.value)}
        />
      </div>

      <div class="grid gap-1.5">
        <label for="custom-mcp-auth" class="text-xs font-medium text-neutral-700">
          {t("settings.connectors.mcp.field.auth")}
        </label>
        <Select
          id="custom-mcp-auth"
          value={props.auth}
          onChange={(e) => props.onAuthChange(e.currentTarget.value as CustomMcpAuthKind)}
        >
          <option value="none">{t("settings.connectors.mcp.auth.none")}</option>
          <option value="bearer">{t("settings.connectors.mcp.auth.bearer")}</option>
          <option value="headers">{t("settings.connectors.mcp.auth.headers")}</option>
        </Select>
      </div>

      <Show when={props.auth === "bearer"}>
        <div class="grid gap-1.5">
          <label for="custom-mcp-token" class="text-xs font-medium text-neutral-700">
            {t("settings.connectors.mcp.field.token")}
          </label>
          <div class="flex items-center gap-2">
            <Input
              id="custom-mcp-token"
              type={props.showToken ? "text" : "password"}
              autocomplete="off"
              spellcheck={false}
              class="min-w-0 flex-1 font-mono text-caption"
              placeholder={t("settings.connectors.mcp.field.token_placeholder")}
              value={props.bearerToken}
              onInput={(e) => props.onBearerInput(e.currentTarget.value)}
            />
            <Button
              type="button"
              variant="outline"
              size="iconCompact"
              aria-label={
                props.showToken
                  ? t("settings.connectors.mcp.field.token_hide")
                  : t("settings.connectors.mcp.field.token_show")
              }
              onClick={props.onToggleToken}
            >
              <Show when={props.showToken} fallback={<Eye size={14} aria-hidden="true" />}>
                <EyeOff size={14} aria-hidden="true" />
              </Show>
            </Button>
          </div>
        </div>
      </Show>

      <Show when={props.auth === "headers"}>
        <div class="grid gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-neutral-700">
              {t("settings.connectors.mcp.field.headers")}
            </span>
            <Button type="button" variant="ghost" size="compact" onClick={props.onAddHeader}>
              <Plus size={12} aria-hidden="true" />
              {t("settings.connectors.mcp.field.header_add")}
            </Button>
          </div>
          <div class="grid gap-2">
            <Index each={props.headers}>
              {(row, idx) => (
                <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] items-center gap-2">
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    aria-label={t("settings.connectors.mcp.field.header_key")}
                    placeholder={t("settings.connectors.mcp.field.header_key")}
                    value={row().key}
                    onInput={(e) => props.onUpdateHeader(idx, "key", e.currentTarget.value)}
                  />
                  <Input
                    autocomplete="off"
                    spellcheck={false}
                    aria-label={t("settings.connectors.mcp.field.header_value")}
                    placeholder={t("settings.connectors.mcp.field.header_value")}
                    value={row().value}
                    onInput={(e) => props.onUpdateHeader(idx, "value", e.currentTarget.value)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="iconCompact"
                    aria-label={t("settings.connectors.mcp.field.header_remove")}
                    onClick={() => props.onRemoveHeader(idx)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                </div>
              )}
            </Index>
          </div>
        </div>
      </Show>
    </div>
  );
}

export function CustomMcpJsonFields(props: {
  jsonText: string;
  onJsonInput: (value: string) => void;
  preview: ParseMcpBlockResult;
}) {
  return (
    <div class="grid gap-3 pt-4">
      <div class="grid gap-1.5">
        <label for="custom-mcp-json" class="text-xs font-medium text-neutral-700">
          {t("settings.connectors.mcp.field.json")}
        </label>
        <Textarea
          id="custom-mcp-json"
          rows={7}
          class="min-h-[148px] font-mono text-caption"
          spellcheck={false}
          autocomplete="off"
          placeholder={JSON_EXAMPLE}
          value={props.jsonText}
          onInput={(e) => props.onJsonInput(e.currentTarget.value)}
        />
      </div>

      <Show when={props.jsonText.trim().length > 0}>
        <Show
          when={props.preview.ok}
          fallback={
            <StatusNote
              class="py-0 pr-0"
              status={statusFromFailure({ what: props.preview.ok ? "" : jsonErrorMessage(props.preview.error), detail: "" })}
            />
          }
        >
          {(() => {
            const list = props.preview.ok ? props.preview.servers : [];
            return (
              <div
                class="grid gap-2 rounded-md border border-border bg-surface-muted/50 px-3 py-2.5"
                data-mcp-json-preview=""
              >
                <p class="m-0 text-xs font-medium text-neutral-700">
                  {list.length === 1
                    ? t("settings.connectors.mcp.preview_one")
                    : t("settings.connectors.mcp.preview_many", { count: list.length })}
                </p>
                <ul class="m-0 grid list-none gap-1.5 p-0">
                  <For each={list}>
                    {(srv) => (
                      <li class="flex min-w-0 items-center gap-2">
                        <span class="min-w-0 flex-1 truncate text-xs font-semibold text-neutral-950">
                          {srv.name}
                        </span>
                        <span
                          class="max-w-[210px] truncate font-mono text-caption text-neutral-500"
                          title={srv.urlOrCommand || undefined}
                        >
                          {srv.urlOrCommand || t("settings.tools.no_source")}
                        </span>
                        <Show when={srv.hasAuth}>
                          <Badge forma="dato" tone="neutral" class="shrink-0">
                            {t("settings.connectors.mcp.badge.auth")}
                          </Badge>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            );
          })()}
        </Show>
      </Show>
    </div>
  );
}
