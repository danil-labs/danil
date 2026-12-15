import "../../../../ui/src/locales/danilPhrases";
import Link from "lucide-solid/icons/link";
import Plug from "lucide-solid/icons/plug";
import { type Accessor, createEffect, createMemo, createSignal, For, type JSX, on, Show } from "solid-js";
import { Button } from "../../../../ui/src/Button";
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { toolMarkId } from "../../../../ui/src/index";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { MarcaServicio } from "../../../../ui/src/marcas";
import { channelIconColorClass, MessagingChannelIcon } from "../../../../ui/src/MessagingChannelIcon";
import { ITEM_DE_MENU, Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { SignalDot } from "../../../../ui/src/SignalDot";
import { TOOL_LABELS } from "../../../../ui/src/toolMarkNames";
import { MarcaConector } from "../../../../ui/src/toolMarks";
import { connectedMenuConnectors } from "../model/connectors";
import {
  CATALOG_MESSAGING_CHANNELS,
  groupChannelsByType,
  summarizeMenuChip,
  type CatalogMessagingChannelId,
} from "../model/messaging-connectors";
import { cloudflareToken } from "../queries/cloudflare";
import {
  type ConnectionsPart,
  type ConnectionsScope,
  type ConnectionsStore,
  connectionsStore,
  emptyMessagingSnapshot,
  NO_SCOPE,
  sameScope,
  unknownAfterError,
} from "../queries/connections-store";
import { openConnectorIfValid } from "../queries/connector-intent";
import { openExternal } from "../queries/engine-open";
import { mcpLoginUrl, mcpPendingSignIn, mcpSignIn, mcpSignInFailure, mcpSignInState } from "./McpSignInNotice";

const PARTS_ALL: readonly ConnectionsPart[] = ["known", "servers", "providers", "messaging"];
const PARTS_NO_MESSAGING: readonly ConnectionsPart[] = ["known", "servers", "providers"];

/**
 * Lo único que pide red en este menú, montado **dentro** del panel: con el
 * popover cerrado Kobalte no monta su portal y esto no existe, así que cerrado
 * no sale ni una llamada. Abierto, pide una vez lo que falte o haya vencido
 * (el store comparte lo que ya va en camino) y vuelve a pedir solo si cambia el
 * alcance o alguien invalida (p. ej. `danil:channels-changed`).
 *
 * Al cambiar de alcance suelta la lectura anterior; al cerrarse no: lo que ya
 * salió termina y queda en caché para la próxima apertura.
 */
function CargaDeConexiones(p: { store: ConnectionsStore; scope: Accessor<ConnectionsScope>; parts: Accessor<readonly ConnectionsPart[]> }) {
  const key = createMemo(() => p.store.keyOf(p.scope()));
  let controller: AbortController | null = null;
  let leida: string | null | undefined;
  createEffect(
    on([key, p.parts, p.store.invalidations], ([k]) => {
      if (k !== leida) {
        controller?.abort();
        controller = new AbortController();
        leida = k;
      }
      void p.store.ensure(p.scope(), p.parts(), controller?.signal);
    }),
  );
  return null;
}

// -------------------------------------------------------------- vistazo

/**
 * Qué herramientas y conexiones tiene este workspace, de un vistazo desde el riel
 * lateral, al lado de `WorkspaceMenu`: servidores MCP, conectores OAuth, canales de
 * mensajería (WhatsApp, Instagram, Web) y APIs HTTP en una sola lista unificada.
 *
 * Cerrado no pide nada: el disparador solo lee la caché del store
 * (`connections-store.ts`) y los inicios de sesión MCP pendientes.
 */
export function ConexionesMenu(props: {
  /** Abre Configuración en el panel de Conectores. */
  onManage: () => void;
  /** Abre Canales de Danil Agents embebido. */
  onOpenChannels?: () => void;
  /** Abre Conectores HTTP de Danil Agents embebido. */
  onOpenConnectors?: () => void;
  /** `true` si la organización activa requiere mejorar plan (Free o inactiva) para conectar canales nuevos. */
  channelsUpgradeRequired?: boolean;
  /** Muestra el aviso «Los canales necesitan una organización Pro o superior». */
  onChannelsUpgradeRequired?: () => void;
  /** Contexto activo de plataforma (organización y workspace) para leer canales y APIs HTTP. */
  platformContext?: () => { contextId: string | null; orgId: string | null; workspaceId: string | null };
  /** El tamaño del disparador donde lo monten. */
  triggerClass?: string;
}) {
  const store = connectionsStore();
  const [abierto, setAbierto] = createSignal(false);

  const scope = createMemo<ConnectionsScope>(
    () => {
      const ctx = props.platformContext?.();
      return { contextId: ctx?.contextId ?? null, workspaceId: ctx?.workspaceId ?? null };
    },
    NO_SCOPE,
    { equals: sameScope },
  );
  const needsMessaging = createMemo(() => Boolean(props.onOpenChannels || props.onOpenConnectors));
  const parts = createMemo(() => (needsMessaging() ? PARTS_ALL : PARTS_NO_MESSAGING));

  const conocidos = () => store.peek(scope(), "known").value ?? [];
  const puestos = () => store.peek(scope(), "servers").value ?? [];
  const providers = () => store.peek(scope(), "providers").value ?? null;
  const messagingSnapshot = () =>
    (needsMessaging() ? store.peek(scope(), "messaging").value : null) ?? emptyMessagingSnapshot();

  const conectados = () => conocidos().filter((c) => c.conectado);
  const declaradas = () => new Set(conocidos().map((c) => c.clave));
  const manuales = () => puestos().filter((p) => !declaradas().has(p.name));
  const pendientes = () => new Set(mcpPendingSignIn().map((s) => s.name));
  const sueltos = () => {
    const vistos = new Set([...conectados().map((c) => c.clave), ...manuales().map((p) => p.name)]);
    return mcpPendingSignIn().filter((s) => !vistos.has(s.name));
  };
  const oauthConectores = () => {
    const tok = cloudflareToken();
    return connectedMenuConnectors(providers(), tok ? { label: tok.label, created_at: tok.created_at } : null);
  };
  const messagingUnknown = () => needsMessaging() && unknownAfterError(store.peek(scope(), "messaging"));
  const channelsByType = createMemo(() => groupChannelsByType(messagingSnapshot().channels));
  const necesitaReconectar = () => oauthConectores().some((item) => item.state === "needs_reconnect");
  const total = () =>
    conectados().length +
    manuales().length +
    sueltos().length +
    oauthConectores().length +
    (props.onOpenChannels ? CATALOG_MESSAGING_CHANNELS.length : 0) +
    (props.onOpenConnectors ? 1 : 0);

  const channelLabel = (type: CatalogMessagingChannelId) => {
    if (type === "instagram") return "Instagram";
    if (type === "web") return t("settings.connectors.web.name");
    return "WhatsApp";
  };

  const QuickConnectRow = (p: {
    attrName: string;
    attrValue: string;
    icon: JSX.Element;
    label: string;
    items: readonly { name: string }[];
    emptyAction: string;
    /** La lectura falló sin valor previo: no se invita a conectar lo que quizá ya está. */
    unknown?: boolean;
    onClick: () => void;
  }) => {
    const summary = () => summarizeMenuChip(p.items);
    const title = () => (p.items.length > 0 ? p.items.map((item) => item.name).join(", ") : undefined);
    const dataAttrs = () => ({ [p.attrName]: p.attrValue });
    return (
      <li>
        <Pressable
          role="menuitem"
          {...dataAttrs()}
          data-state={p.unknown ? "unknown" : undefined}
          class={cn(ITEM_DE_MENU, "flex min-h-8 items-center gap-2 py-1")}
          title={title()}
          onClick={() => {
            setAbierto(false);
            p.onClick();
          }}
        >
          {p.icon}
          <span class="min-w-0 flex-1 truncate">{p.label}</span>
          <Show
            when={summary().label}
            fallback={
              <Show when={!p.unknown}>
                <span class="shrink-0 text-caption text-neutral-500">{p.emptyAction}</span>
              </Show>
            }
          >
            {(chip) => (
              <>
                <span class="max-w-[104px] truncate rounded-full border border-border bg-surface-muted px-1.5 py-0.5 text-2xs font-medium text-neutral-700">
                  {chip()}
                </span>
                <Show when={summary().extraCount > 0}>
                  <span class="shrink-0 text-2xs font-semibold text-neutral-500">+{summary().extraCount}</span>
                </Show>
                <SignalDot tone="success" />
              </>
            )}
          </Show>
        </Pressable>
      </li>
    );
  };

  const Renglon = (p: { name: string; label: string; marca?: string; detalle?: string; muerto?: boolean }) => {
    const marca = () => toolMarkId(p.marca ?? p.name);
    const pide = () => pendientes().has(p.name);
    const estado = () => mcpSignInState(p.name);
    const aviso = () => (estado() === "retry" ? t("mcp.task.sign_in_again") : t("mcp.task.sign_in"));
    const contenido = () => (
      <>
        <Show when={marca()}>{(id) => <MarcaServicio id={id()} size={14} />}</Show>
        <span class="min-w-0 flex-1 truncate">{p.label}</span>
      </>
    );
    return (
      <li>
        <Show
          when={pide()}
          fallback={
            <div class="flex min-h-8 items-center gap-2 px-2 py-1 text-ui" title={p.detalle || undefined}>
              {contenido()}
              <SignalDot tone={p.muerto ? "warning" : "success"} title={p.muerto ? t("settings.tools.dead_now") : undefined} />
            </div>
          }
        >
          <Pressable
            role="menuitem"
            class={cn(ITEM_DE_MENU, "flex min-h-8 items-center gap-2 py-1")}
            title={p.detalle ? `${aviso()} · ${p.detalle}` : aviso()}
            aria-label={`${aviso()}: ${p.label}`}
            onClick={() => {
              if (estado() !== "waiting") return void mcpSignIn(p.name);
              const u = mcpLoginUrl();
              if (u) void openExternal({ target: u });
            }}
          >
            {contenido()}
            <Show
              when={estado() === "waiting"}
              fallback={<SignalDot tone="error" />}
            >
              <span class="shrink-0 text-caption text-neutral-500">
                {mcpLoginUrl() ? t("settings.tools.open_login") : t("settings.tools.opening")}
              </span>
            </Show>
          </Pressable>
        </Show>
      </li>
    );
  };

  return (
    <Popover
      open={abierto()}
      onOpenChange={setAbierto}
      placement="right-end"
      gutter={4}
    >
      <PopoverTrigger
        as={(p: object) => (
          <Button
            {...p}
            variant="ghost"
            size="icon"
            class={cn("relative size-7 shrink-0 text-neutral-500", props.triggerClass)}
            aria-haspopup="menu"
            data-mcp-trigger=""
            aria-label={t("shell.sidebar.mcp.trigger")}
            title={t("shell.sidebar.mcp.trigger")}
          >
            <Plug size={props.triggerClass ? 17 : 14} aria-hidden="true" />
            <Show when={pendientes().size > 0 || necesitaReconectar()}>
              <SignalDot tone="error" class="absolute top-0.5 right-0.5" />
            </Show>
          </Button>
        )}
      />

      <PopoverContent
        role="menu"
        class="grid w-[280px] grid-cols-[minmax(0,1fr)] gap-0.5 p-1"
        onOpenAutoFocus={(e: Event) => e.preventDefault()}
      >
        <CargaDeConexiones store={store} scope={scope} parts={parts} />
        <Show
          when={total() > 0}
          fallback={
            <p class="m-0 px-2 py-1.5 text-xs text-neutral-500">
              {t("shell.sidebar.mcp.empty")}
            </p>
          }
        >
          <ul class="m-0 grid min-w-0 list-none gap-0.5 p-0">
            <For each={conectados()}>
              {(c) => (
                <Renglon
                  name={c.clave}
                  label={c.name}
                  marca={c.grupo}
                  detalle={puestos().find((p) => p.name === c.clave)?.detalle}
                  muerto={c.escuchando === false}
                />
              )}
            </For>
            <For each={manuales()}>
              {(p) => <Renglon name={p.name} label={p.name} detalle={p.detalle || t("settings.tools.no_source")} />}
            </For>
            <For each={sueltos()}>{(p) => <Renglon name={p.name} label={p.name} />}</For>
            <For each={oauthConectores()}>
              {(item) => (
                <li>
                  <Pressable
                    role="menuitem"
                    data-menu-connector={item.id}
                    class={cn(ITEM_DE_MENU, "flex min-h-8 items-center gap-2 py-1")}
                    title={item.detail ?? undefined}
                    onClick={() => {
                      setAbierto(false);
                      openConnectorIfValid(item.id);
                      props.onManage();
                    }}
                  >
                    <MarcaConector name={TOOL_LABELS[item.id]} mark={item.id} size={14} />
                    <span class="min-w-0 flex-1 truncate">{TOOL_LABELS[item.id]}</span>
                    <SignalDot
                      tone={item.state === "needs_reconnect" ? "warning" : "success"}
                      title={
                        item.state === "needs_reconnect"
                          ? t("settings.connectors.state.needs_reconnect")
                          : t("settings.connectors.state.connected")
                      }
                    />
                  </Pressable>
                </li>
              )}
            </For>
            <Show when={props.onOpenChannels}>
              <For each={CATALOG_MESSAGING_CHANNELS}>
                {(ch) => (
                  <QuickConnectRow
                    attrName="data-menu-channel"
                    attrValue={ch}
                    icon={<MessagingChannelIcon type={ch} size={14} class={cn("shrink-0", channelIconColorClass(ch))} />}
                    label={channelLabel(ch)}
                    items={channelsByType()[ch]}
                    emptyAction={t("settings.connectors.connect")}
                    unknown={messagingUnknown()}
                    onClick={() => {
                      const isConnectAction = channelsByType()[ch].length === 0 && !messagingUnknown();
                      if (isConnectAction && props.channelsUpgradeRequired && props.onChannelsUpgradeRequired) {
                        props.onChannelsUpgradeRequired();
                      } else {
                        props.onOpenChannels?.();
                      }
                    }}
                  />
                )}
              </For>
            </Show>
            <Show when={props.onOpenConnectors}>
              <QuickConnectRow
                attrName="data-menu-http-apis"
                attrValue=""
                icon={<Link size={14} class="shrink-0 text-neutral-500" aria-hidden="true" />}
                label={t("settings.connectors.http_apis.name")}
                items={messagingSnapshot().httpConnectors}
                emptyAction={t("settings.connectors.configure")}
                unknown={messagingUnknown()}
                onClick={() => {
                  const isConfigureAction = messagingSnapshot().httpConnectors.length === 0 && !messagingUnknown();
                  if (isConfigureAction && props.channelsUpgradeRequired && props.onChannelsUpgradeRequired) {
                    props.onChannelsUpgradeRequired();
                  } else {
                    props.onOpenConnectors?.();
                  }
                }}
              />
            </Show>
          </ul>
        </Show>
        <Show when={mcpSignInFailure()}>{(f) => <StatusNote status={statusFromFailure(f())} />}</Show>

        <span class="my-1 h-px bg-border" />
        <Pressable
          role="menuitem"
          class={ITEM_DE_MENU}
          onClick={() => {
            setAbierto(false);
            props.onManage();
          }}
        >
          {t("shell.sidebar.mcp.manage")}
        </Pressable>
      </PopoverContent>
    </Popover>
  );
}
