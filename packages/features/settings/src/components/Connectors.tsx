/**
 * Configuración › Conectores › Conectores: el catálogo compacto de servicios de
 * la cuenta (hoy Cloudflare y Google Drive). Cada tarjeta dice su estado en una
 * línea y abre un diálogo con la configuración completa.
 */
import { createEffect, createSignal, For, type JSX, onMount, Show, Suspense } from "solid-js";
import { isNoMachines } from "../../../../host/src/platform.ts";
import type { CredentialProvider, ProviderAnswer } from "../../../../platform-client/src/credential-providers.ts";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { t } from "../../../../ui/src/lib/i18n";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import {
  type CloudflareStatus,
  cloudflareStatus,
  CONNECTORS,
  type ConnectorId,
  OAUTH_CONNECTORS,
  providerStatus,
} from "../model/connectors";
import { cloudflareToken, readProviders } from "../queries/cloudflare";
import { clearConnectorIntent, connectorIntent } from "../queries/connector-intent";
import { reloadCredentials } from "../queries/credentials-store";
import { CloudflareDialog } from "./CloudflareDialog";
import { MachineRequiredNotice } from "./MachineRequiredNotice";
import { ProviderConnectorDialog } from "./ProviderConnectorDialog";

/** Así la declara la hoja (`SettingsTabs`); la de onboarding sí pasa cuántas quedaron conectadas. */
type Integraciones = (p: { solo: string[]; onCambio: () => void }) => JSX.Element;
type IntegracionesConCuenta = (p: { solo: string[]; onCambio: (conectadas: number) => void }) => JSX.Element;

/** El estado de una tarjeta: `null` cuando todavía no se sabe (Drive, hasta abrirlo). */
type CardState = "connected" | "needs_reconnect" | "not_connected" | null;

const NAMES: Record<ConnectorId, () => string> = {
  cloudflare: () => TOOL_LABELS.cloudflare,
  github: () => TOOL_LABELS.github,
  linear: () => TOOL_LABELS.linear,
  jira: () => t("settings.connectors.jira.name"),
  confluence: () => t("settings.connectors.confluence.name"),
  notion: () => TOOL_LABELS.notion,
  drive: () => t("onboarding.tools.drive"),
};

function Card(props: { id: ConnectorId; state: CardState; disabled?: boolean; onOpen: () => void }) {
  const action = () =>
    props.state === "connected"
      ? t("settings.connectors.manage")
      : props.state === "needs_reconnect"
        ? t("settings.connectors.reconnect")
        : props.state === "not_connected"
          ? t("settings.connectors.connect")
          : t("settings.connectors.open");
  return (
    <li class="flex min-h-14 min-w-0 items-center gap-2.5 rounded-md border border-border bg-surface-raised px-3 py-2.5" data-connector={props.id} data-state={props.state ?? "unknown"}>
      <span class="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-surface-muted text-neutral-950" aria-hidden="true">
        <MarcaConector name={NAMES[props.id]()} mark={props.id} size={18} />
      </span>
      <span class="grid min-w-0 flex-1 gap-px">
        <span class="flex min-w-0 items-center gap-1.5 text-ui font-semibold">
          <span class="truncate">{NAMES[props.id]()}</span>
          <Show when={props.state === "connected"}>
            <Badge tone="success" class="shrink-0 px-2 py-0 text-caption">{t("settings.connectors.state.connected")}</Badge>
          </Show>
          <Show when={props.state === "needs_reconnect"}>
            <Badge tone="warning" class="shrink-0 px-2 py-0 text-caption">{t("settings.connectors.state.needs_reconnect")}</Badge>
          </Show>
        </span>
        <span class="truncate text-xs text-neutral-500">{t(`settings.connectors.${props.id}.summary`)}</span>
      </span>
      <Button variant="secondary" size="compact" disabled={props.disabled} aria-label={`${action()} ${NAMES[props.id]()}`} onClick={props.onOpen}>
        {action()}
      </Button>
    </li>
  );
}

export default function Connectors(props: { integraciones?: Integraciones }) {
  const [providers, setProviders] = createSignal<ProviderAnswer<CredentialProvider[]> | null>(null);
  const [driveConnected, setDriveConnected] = createSignal<boolean | null>(null);
  const [opened, setOpened] = createSignal<ConnectorId | null>(null);

  const token = () => {
    const c = cloudflareToken();
    return c ? { label: c.label, created_at: c.created_at } : null;
  };
  const cloudflare = (): CloudflareStatus => cloudflareStatus(providers(), token());

  async function refresh(): Promise<CloudflareStatus> {
    const [answer] = await Promise.all([readProviders(), reloadCredentials()]);
    setProviders(answer);
    return cloudflare();
  }
  onMount(() => {
    void reloadCredentials(false);
    void readProviders().then(setProviders);
  });

  // Abrir cualquier proveedor OAuth vuelve a preguntar: la ruta puede estar disponible aunque al cargar el catálogo no lo estuviera.
  const open = (id: ConnectorId) => {
    setOpened(id);
    if (id !== "drive") void refresh();
  };

  createEffect(() => {
    const requested = connectorIntent();
    if (!requested) return;
    open(requested);
    clearConnectorIntent(requested);
  });

  const stateOf = (id: ConnectorId): CardState => {
    if (id === "drive") {
      const d = driveConnected();
      return d === null ? null : d ? "connected" : "not_connected";
    }
    const s = id === "cloudflare" ? cloudflare() : providerStatus(providers(), id);
    if (s.kind === "connected" || s.kind === "needs_reconnect") return s.kind;
    return s.kind === "loading" ? null : "not_connected";
  };
  return (
    <div class="grid min-w-0" data-connectors-catalog="">
      {/* Sin grupos «Conectados / Disponibles»: el estado de Drive solo se sabe al abrirlo, y la tarjeta ya lo dice. */}
      <ul class="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0 sm:grid-cols-2">
        <For each={CONNECTORS}>
          {(id) => <Card id={id} state={stateOf(id)} disabled={id === "drive" && !props.integraciones} onOpen={() => open(id)} />}
        </For>
      </ul>

      <CloudflareDialog open={opened() === "cloudflare"} status={cloudflare()} refresh={refresh} onOpenChange={(o) => setOpened(o ? "cloudflare" : null)} />

      <For each={OAUTH_CONNECTORS}>
        {(id) => (
          <ProviderConnectorDialog
            provider={id}
            name={NAMES[id]()}
            open={opened() === id}
            status={providerStatus(providers(), id)}
            refresh={refresh}
            onOpenChange={(o) => setOpened(o ? id : null)}
          />
        )}
      </For>

      <Dialog open={opened() === "drive"} onOpenChange={(o) => setOpened(o ? "drive" : null)}>
        <DialogContent class="grid max-h-[calc(100dvh-48px)] max-w-[560px] grid-rows-[auto_minmax(0,1fr)_auto] gap-0" data-connector-dialog="drive">
          <div class="flex min-w-0 items-center gap-3 border-b border-border pb-4">
            <span class="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-surface-muted" aria-hidden="true">
              <MarcaConector name={NAMES.drive()} mark="drive" size={22} />
            </span>
            <div class="grid min-w-0 flex-1 gap-0.5">
              <DialogTitle class="m-0 text-sm font-semibold">{NAMES.drive()}</DialogTitle>
              <Dialog.Description class="m-0 text-xs text-neutral-500">{t("onboarding.tools.about.drive")}</Dialog.Description>
            </div>
          </div>
          <div class="min-h-0 overflow-auto py-3">
            <Show when={!isNoMachines()} fallback={<MachineRequiredNotice compact />}>
              <Show when={props.integraciones}>
                {(Integraciones) => (
                  <Suspense fallback={null}>{(Integraciones() as IntegracionesConCuenta)({ solo: ["drive"], onCambio: (n) => setDriveConnected(n > 0) })}</Suspense>
                )}
              </Show>
            </Show>
          </div>
          <div class="flex justify-end border-t border-border pt-3">
            <Button size="sm" onClick={() => setOpened(null)}>{t("settings.connectors.done")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
