import { enfocar } from "../../../../ui/src/lib/focus";
import { openOrganizationSelector } from "../../../../host/src/channels-upgrade";
import { isNoMachines } from "../../../../host/src/platform";
import { sendInterceptor } from "../../../../host/src/send-guard";
import { t } from "../../../../ui/src/lib/i18n";
import { modelBrand, proveedoresSinModelos } from "../../../../ui/src/lib/models";
import { prosa } from "../../../../ui/src/lib/prose";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { statusFromFailure } from "../../../../ui/src/Failure";
import { StatusNote } from "../../../../ui/src/StatusNote";
import { Pressable } from "../../../../ui/src/Pressable";
import { MARCA_SIN_ELEGIR } from "../../../../ui/src/lib/surfaceMarks";
import { sharedLazy } from "../../../../ui/src/lib/sharedLazy";
import { isDanilCreditsModel, isDanilCreditsSurface } from "../../../../ui/src/lib/tasks/danil-services.ts";
import { supportsLiveTurnSettings } from "../../../../ui/src/lib/tasks/index.ts";
import VentanaDeContexto from "../components/ContextWindow";
import { ComposerNotices } from "../components/ComposerNotices";
import { ComposerAction } from "../components/composer/ComposerAction";

const FilaDeAdjuntos = sharedLazy(async () => ({ default: (await import("./Attachments")).FilaDeAdjuntos }));
const PlanNotice = sharedLazy(async () => ({ default: (await import("./PlanNotice")).PlanNotice }));
const CreditsGate = sharedLazy(async () => ({ default: (await import("./CreditsGate")).CreditsGate }));
const ColaDeMensajes = sharedLazy(() => import("../components/MessageQueue"));
const PanelAlMargen = sharedLazy(async () => ({ default: (await import("../components/SideQuestion")).PanelAlMargen }));
import type { createChatAttachments } from "./chat-attachments";
import type { createChatComposerBuffer } from "./chat-composer-buffer";
import type { createChatComposerField } from "./chat-composer-field";
import type { createChatComposerPrompts } from "./chat-composer-prompts";
import type { createChatComposerState } from "./chat-composer-state";
import { SelectorDeModelo } from "./chat-model";
import type { ChatProps } from "./chat-props";
import type { createChatTurnState } from "./chat-turn-state";
import CornerDownLeft from "lucide-solid/icons/corner-down-left";
import MessageCircleQuestion from "lucide-solid/icons/message-circle-question-mark";
import Plus from "lucide-solid/icons/plus";
import SquareTerminal from "lucide-solid/icons/square-terminal";
import { createMemo, Show } from "solid-js";
import { Input } from "../../../../ui/src/Input";

/** Lo que el bloque usa del cuerpo de Chat. */
/** Los de adjuntos que se arreglan solos al esperar: la máquina o el servicio todavía no están listos (regla 10). */
const AVISOS_DE_ADJUNTO = new Set(["machine_updating", "uploads_unavailable"]);

export type ChatComposerDeps = { CampoDeLaCaja: ReturnType<typeof createChatComposerField>["CampoDeLaCaja"]; MenuDeSugerencias: ReturnType<typeof createChatComposerPrompts>["MenuDeSugerencias"]; PermisoDeLaCaja: ReturnType<typeof createChatComposerPrompts>["PermisoDeLaCaja"]; PreguntaDeLaCaja: ReturnType<typeof createChatComposerPrompts>["PreguntaDeLaCaja"]; actual: ReturnType<typeof createChatComposerState>["actual"]; attachmentFailure: ReturnType<typeof createChatComposerState>["attachmentFailure"]; bloqueoDeSuperficie: ReturnType<typeof createChatComposerState>["bloqueoDeSuperficie"]; cambiarModo: ReturnType<typeof createChatComposerState>["cambiarModo"]; campo: HTMLTextAreaElement | undefined; carpetaDeTerminal: ReturnType<typeof createChatTurnState>["carpetaDeTerminal"]; composerBox: HTMLDivElement | undefined; composerBuffer: ReturnType<typeof createChatComposerBuffer>; efforts: ReturnType<typeof createChatComposerState>["efforts"]; elegido: ReturnType<typeof createChatComposerState>["elegido"]; elegirArchivos: ReturnType<typeof createChatAttachments>["elegirArchivos"]; entradaActiva: ReturnType<typeof createChatTurnState>["entradaActiva"]; entradaArchivo: HTMLInputElement | undefined; faltaUnanime: ReturnType<typeof createChatComposerState>["faltaUnanime"]; listo: ReturnType<typeof createChatComposerState>["listo"]; mandar: ReturnType<typeof createChatAttachments>["mandar"]; modoAlMargen: ReturnType<typeof createChatTurnState>["modoAlMargen"]; modoTerminal: ReturnType<typeof createChatTurnState>["modoTerminal"]; mostrarProyecto: ReturnType<typeof createChatComposerState>["mostrarProyecto"]; opciones: ReturnType<typeof createChatComposerState>["opciones"]; preguntaPendiente: ReturnType<typeof createChatTurnState>["preguntaPendiente"]; preguntaPlegada: ReturnType<typeof createChatComposerState>["preguntaPlegada"]; presentation: ReturnType<typeof createChatComposerState>["presentation"]; setSoltadoDe: ReturnType<typeof createChatTurnState>["setSoltadoDe"]; cajasVisibles: ReturnType<typeof createChatComposerState>["cajasVisibles"]; cancelarCaja: ReturnType<typeof createChatComposerState>["cancelarCaja"]; ordenesOcultas: ReturnType<typeof createChatComposerState>["ordenesOcultas"] };

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatComposer(props: ChatProps, deps: ChatComposerDeps) {
  const { CampoDeLaCaja, MenuDeSugerencias, PermisoDeLaCaja, PreguntaDeLaCaja, actual, attachmentFailure, bloqueoDeSuperficie, cambiarModo, composerBuffer, efforts, elegido, elegirArchivos, entradaActiva, faltaUnanime, listo, mandar, modoAlMargen, modoTerminal, mostrarProyecto, opciones, preguntaPendiente, preguntaPlegada, presentation, setSoltadoDe, cajasVisibles, cancelarCaja, ordenesOcultas } = deps;
  let modelPickerSlot: HTMLDivElement | undefined;
  const openModelPicker = () => modelPickerSlot?.querySelector<HTMLButtonElement>("button")?.click();
  /** Las cuentas de la persona que ya se pueden usar aquí: ni Danil Credits ni los gratuitos; con el agente fijo, las suyas. */
  const hasOtherAccount = createMemo(() => !props.modelLocked && (props.superficies ?? []).some((s) =>
    s.usable && s.catalogo !== "gratuitos" && !isDanilCreditsSurface(s.id) && (!props.agentLocked || s.provider === props.agent)));
  const hasMessage = createMemo(() => composerBuffer.hasText() || props.adjuntos.length > 0);
  const sinModelos = createMemo(() => proveedoresSinModelos(props.superficies ?? [], props.catalogos));
  // Una cuenta que contestó sin modelos ya no está cargando: el selector se abre y lo dice.
  const cargandoModelo = createMemo(
    () =>
      props.superficies == null ||
      (!props.model &&
        !props.nativeSubagent &&
        props.superficies.some((s) => s.usable) &&
        !sinModelos().some((p) => p.logo === props.agent)),
  );
  const sinCuentasUsables = createMemo(
    () => !isNoMachines() && props.surfacesConfirmed !== false && props.superficies != null && !props.superficies.some((s) => s.usable),
  );
  const cuentaBloqueada = createMemo(() => {
    if (isNoMachines() || props.cargando || props.surfacesConfirmed === false || cargandoModelo()) return null;
    const motivo = bloqueoDeSuperficie();
    if (!motivo && !sinCuentasUsables()) return null;
    const falta = faltaUnanime();
    const label = falta?.marca === MARCA_SIN_ELEGIR ? t("chat.account.pick") : t("chat.account.connect");
    const tooltip = motivo ?? (falta?.porque ? prosa(falta.porque) : t("chat.account.connect_tip"));
    return { label, tooltip };
  });
  const connectAction = createMemo(() => {
    const bloqueada = cuentaBloqueada();
    if (!bloqueada || !props.onConectar) return null;
    return { label: bloqueada.label, tooltip: bloqueada.tooltip, onConnect: props.onConectar };
  });
  /** Se está escribiendo un `!`, trabaje o no el agente. Al responderle a un comando abierto, el botón sigue siendo el de detener. */
  const escribeComando = () => modoTerminal() && !(props.busy && entradaActiva());
  const BarraDeLaCaja = () => (
        <div class="flex min-h-[34px] min-w-0 items-center gap-1.5 px-1">
          {/* Botón `+` unificado: mismo alto (`34px`) y tono de superficie que la píldora de modelo y enviar. */}
          <Show when={!modoTerminal()}>
            <Button
              type="button"
              variant="soft"
              size="composerIcon"
              class="text-neutral-700"
              disabled={!listo()}
              title={t("chat.attachments.add")}
              aria-label={t("chat.attachments.add")}
              onClick={() => void elegirArchivos()}
            >
              <Plus size={16} stroke-width={2.2} />
            </Button>
          </Show>

          {/* Con qué responde y permisos dentro del mismo panel de modelos, alineados a la derecha. */}
          <div class="ml-auto flex min-w-0 items-center gap-1.5">
            {/* Sin `agente`: el rótulo del que no mide sale del catálogo
                («Este agente»), y aquí el nombre legible del agente elegido
                vive en la superficie, no en esta fila. */}
            <Show when={!modoTerminal()}>
              <VentanaDeContexto ventana={props.ventana} />
            </Show>
            {/* Sin nada con qué trabajar no hay menú, hay una salida: en el
                primer arranque el desplegable no tendría ni una entrada. Va
                por «ninguna se puede usar» y no por «la lista está vacía»:
                un agente desconectado deja una entrada y ninguna utilizable,
                y ahí también hace falta. El rótulo cambia con lo que falta;
                el porqué entero va en el título de la superficie. */}
            <Show when={isNoMachines()}>
              <div class="flex min-w-0 items-center gap-1" data-composer-no-machines="">
                <span class="truncate px-1.5 text-xs text-neutral-500">{t("chat.no_machines.status")}</span>
              </div>
            </Show>

            <Show when={!isNoMachines() && !modoTerminal()}>
              <Show
                when={!cargandoModelo()}
                fallback={
                  <span
                    aria-hidden="true"
                    data-model-skeleton=""
                    class="inline-flex h-[34px] w-[148px] shrink-0 items-center gap-2 rounded-full border border-border bg-neutral-100 px-3"
                  >
                    <span class="size-3.5 shrink-0 animate-pulse rounded-full bg-neutral-200" />
                    <span class="h-2.5 flex-1 animate-pulse rounded-full bg-neutral-200" />
                  </span>
                }
              >
                {/* Una opción decide agente, superficie y modelo. Separarlos hacía
                    imposible buscar Claude, Codex y OpenCode en el mismo menú.
                    La marca sale del agente que sirve la superficie: «OpenCode»
                    y «Modelos gratuitos» son dos entradas del mismo proveedor. */}
                <div ref={modelPickerSlot} class="contents">
                <SelectorDeModelo
                  pildora
                  alerta={Boolean(cuentaBloqueada())}
                  createFreeRouterConsent={props.createFreeRouterConsent}
                  invokeOptions={props.modelOptions}
                  marca={props.model ? modelBrand(actual()?.provider ?? props.agent, props.model) : undefined}
                  models={opciones()}
                  unavailableProviders={sinModelos()}
                  superficie={props.superficie}
                  model={props.model}
                  missingModelLabel={props.nativeSubagent ? t("chat.model.unreported") : undefined}
                  disabled={props.modelLocked}
                  disabledReason={
                    props.nativeSubagent ? t("chat.model.native") : props.modelLocked ? t("chat.model.locked") : undefined
                  }
                  onChange={props.onModel}
                  lockedAgent={props.agentLocked ? props.agent : undefined}
                  lockedReason={props.agentLocked ? props.agentLockedReason : null}
                  efforts={efforts()}
                  defaultEffort={elegido()?.default_effort ?? null}
                  effort={props.effort}
                  onEffort={props.onEffort}
                  modo={props.modo}
                  modos={props.modos}
                  modoLimite={props.modoLimite ?? null}
                  modoDisabled={!listo()}
                  onModo={cambiarModo}
                  appliesNextTurn={Boolean(props.busy && (actual()?.provider ?? props.agent) && !supportsLiveTurnSettings(actual()?.provider ?? props.agent))}
                />
                </div>
              </Show>
            </Show>

            {/* Un solo sitio y un solo acto posible por estado: enviar cuando
                está libre, detener cuando el agente trabaja. */}
            <Show when={escribeComando()}>
              <Button
                type="submit"
                variant="terminal"
                size="sm"
                class="h-[34px] shrink-0 gap-1.5 rounded-full px-3 font-mono text-xs font-semibold"
                disabled={!listo() || !props.input.slice(1).trim()}
                title={t("chat.composer.run")}
              >
                <CornerDownLeft size={14} aria-hidden="true" />
                Enter
              </Button>
            </Show>
            <Show when={!escribeComando()}>
            <ComposerAction
              busy={props.busy || Boolean(props.handoff && props.stopping)}
              stopping={props.stopping}
              hasMessage={hasMessage()}
              canSend={listo() || !!sendInterceptor()}
              connectAccount={connectAction()}
              onStop={props.onStop}
            />
            </Show>
          </div>
        </div>
  );

  const Caja = () => (
    <div
      ref={deps.composerBox}
      data-composer=""
      class={cn(
        "relative flex max-h-full min-h-0 w-full flex-col [will-change:transform]",
        "max-w-[740px]",
        !props.permission && preguntaPendiente() && !preguntaPlegada() && "h-full overflow-hidden",
      )}
    >
      {/* El menú va a <body>: aquí dentro lo recortan la caja y las dos capas
          que la contienen, todas con overflow-hidden. */}
      <MenuDeSugerencias />

      {/* Pegada a la caja y encima: lo que va a salir después está donde se
          escribió, no en una columna aparte. */}
      <ComposerNotices
        banners={props.composerBanners ?? []}
        busy={Boolean(props.busy)}
        onDismiss={(id) => props.onDismissBanner?.(id)}
        onStopTurn={() => void props.onStop()}
        onChangeModel={!props.modelLocked ? openModelPicker : undefined}
        onOpenMcpSettings={props.onAbrirAjustes ? () => props.onAbrirAjustes?.("mcp") : undefined}
      />
      <Show when={props.cola.items.length > 0 || (props.cola.pending?.length ?? 0) > 0}>
        <ColaDeMensajes {...props.cola} handoffItemId={props.handoff?.queueItemId} blocked={Boolean(props.cola.blocked || props.busy || props.stopping || props.handoff)} canInterrupt={props.cola.canInterrupt ?? Boolean(props.busy || props.stopping)} compact={presentation().compactQueue} onOpenTask={props.onOpenTask} />
      </Show>
      {props.outbox}

      {/* Las dos interrupciones viven en el mismo sitio, pero no pesan igual.
          La pregunta es una decisión de producto; el permiso ejecuta algo y
          exige un acto separado, con el literal que Rust conserva. */}
      <PermisoDeLaCaja />
      {props.approvals}

      {/* El aviso de vencimiento según plan y rol: solo avisa, el envío no cambia. */}
      <PlanNotice workspace={props.workspaceId}>
        <Show when={isDanilCreditsModel(props.model) && !props.nativeSubagent}>
          <CreditsGate onUseOther={hasOtherAccount() ? openModelPicker : undefined} onConnect={props.onConectar} onBuy={props.onComprarCreditos} />
        </Show>
      </PlanNotice>

      <div
        data-terminal={modoTerminal() ? "" : undefined}
        class={cn(
          "composer-shell flex min-w-0 flex-col rounded-[var(--radius-composer)] border border-border bg-surface-muted p-1.25",
          !props.permission && preguntaPendiente() && !preguntaPlegada() && "h-full",
        )}
      >
      <Show when={modoTerminal()}>
        <div class="composer-terminal-bar flex min-w-0 items-center justify-between gap-2 px-2 pt-0.5 pb-1.5 font-mono text-caption text-neutral-500">
          <span class="flex min-w-0 items-center gap-1.5">
            <SquareTerminal size={12} aria-hidden="true" class="shrink-0" />
            <span class="truncate font-semibold text-neutral-950">
              {entradaActiva() ? t("chat.composer.stdin") : t("chat.composer.terminal")}
            </span>
          </span>
          <Show
            when={entradaActiva()}
            fallback={
              <span class="flex shrink-0 items-center gap-1" aria-hidden="true">
                <kbd class="rounded-sm border border-border bg-surface-muted px-1 font-mono text-caption text-neutral-950">esc</kbd>
                {t("chat.composer.terminal.exit_hint")}
              </span>
            }
          >
            <span class="min-w-0 truncate">{t("chat.composer.stdin.hint")}</span>
          </Show>
        </div>
      </Show>
      <form
        class={cn(
          !props.permission && preguntaPendiente()
            ? cn(
                "grid max-h-full min-w-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-[var(--radius-composer-sheet)] border border-border bg-surface-raised shadow-sm",
                !preguntaPlegada() && "h-full",
              )
            : cn(
                "grid min-w-0 gap-1.5 rounded-[var(--radius-composer-sheet)] border border-border bg-surface-raised px-2.5 pt-1.5 pb-2 shadow-sm",
                presentation().composer,
              ),
        )}
        onSubmit={(e) => {
          e.preventDefault();
          void mandar();
        }}
      >
        <Input
          ref={deps.entradaArchivo}
          type="file"
          multiple
          variant="filePicker"
          onChange={(e) => {
            // El `<input type=file>` del webview tampoco da rutas de disco:
            // el selector real es el de Tauri. Este existe solo para que el
            // botón sea un control de archivo de verdad ante el sistema.
            e.currentTarget.value = "";
            void elegirArchivos();
          }}
        />

        <PreguntaDeLaCaja />

        <Show when={!preguntaPendiente() || props.permission}>

        <Show when={attachmentFailure()}>
          {(failure) => <StatusNote status={statusFromFailure(failure(), AVISOS_DE_ADJUNTO.has(failure().detail) ? "notice" : "error")} actions={{ select_workspace: openOrganizationSelector, select_org: openOrganizationSelector }} />}
        </Show>

        {/* El disco de la máquina, donde van los demás avisos de la máquina: no tapa ningún control. */}
        <Show when={props.diskNote}>
          {(note) => <div data-storage-note={note().level}><StatusNote status={statusFromFailure({ what: note().text, detail: "" }, note().tone)} /></div>}
        </Show>

        {/* Aquí solo van los archivos, no el material: el material vive en
            las filas de alcance de arriba, ponerlo también aquí lo
            enseñaría dos veces en la misma pantalla, con dos formas de
            quitarlo que hacen cosas distintas. Un archivo sí es de este
            mensaje y solo de este. */}
        {/* Una fila y no varias: si envuelve, la bandeja crece hasta tapar
            el campo de texto. La caja del pegado ya está aquí, cuadrada,
            antes de que el archivo tenga ruta. */}
        <Show when={props.adjuntos.length > 0 || cajasVisibles(props.adjuntos.length).length > 0}>
          <FilaDeAdjuntos
            rels={props.adjuntos}
            ocultas={ordenesOcultas()}
            cajas={cajasVisibles(props.adjuntos.length)}
            miniatura={props.onMiniatura}
            preview={props.onPreview}
            renderPdf={props.renderPdf}
            onQuitar={(p) => props.onAdjuntos(props.adjuntos.filter((x) => x !== p))}
            onCancelar={cancelarCaja}
          />
        </Show>

        <Show when={modoAlMargen() && props.sideCommand}>
          {(comando) => (
            <div class="flex min-w-0 items-center gap-2 px-2 pt-1.5">
              <span class="inline-flex h-5 items-center gap-1 rounded-sm bg-side/10 px-[7px] text-xs font-medium text-side">
                <MessageCircleQuestion size={12} aria-hidden="true" />
                /{comando()}
              </span>
              <span class="min-w-0 truncate text-caption text-neutral-500">{t("chat.side.mode")}</span>
            </div>
          )}
        </Show>

        <Show when={props.alMargen}>
          {(estado) => (
            <PanelAlMargen
              estado={estado()}
              onCerrar={() => props.onCerrarAlMargen?.()}
              onPasarAlHilo={() => props.onPasarAlHilo?.()}
              onSeguir={() => {
                props.onInput(`/${props.sideCommand ?? "btw"} `);
                if (deps.campo) enfocar(deps.campo);
              }}
            />
          )}
        </Show>

        <Show when={!modoTerminal() && props.terminal?.id && props.onEntradaDeComando}>
          <div class="flex min-w-0 items-center gap-2 px-2 pt-1.5">
            <Pressable
              class="flex h-5 items-center gap-1 rounded-sm px-[7px] text-caption font-medium text-neutral-700 outline-none hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-primary"
              onClick={() => {
                setSoltadoDe(null);
                if (deps.campo) enfocar(deps.campo);
              }}
            >
              <SquareTerminal size={12} aria-hidden="true" />
              {t("chat.composer.stdin.attach")}
            </Pressable>
          </div>
        </Show>

        <CampoDeLaCaja />

        <BarraDeLaCaja />
        </Show>

      </form>
      <Show
        when={mostrarProyecto()}
        fallback={
          <Show when={props.ubicacion}>
            <div class={cn("min-h-[34px] px-1 pt-1 pb-0.5", modoTerminal() && "composer-terminal-tray")}>{props.ubicacion}</div>
          </Show>
        }
      >
        <div class={cn("min-h-[34px] px-1 pt-1 pb-0.5", modoTerminal() && "composer-terminal-tray")}>{props.proyecto}</div>
      </Show>
      </div>
    </div>
  );
  return { Caja };
}
