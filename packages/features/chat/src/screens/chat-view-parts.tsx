import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../ui/src/Popover";
import { Pressable } from "../../../../ui/src/Pressable";
import { Select } from "../../../../ui/src/Select";
import { sharedLazy } from "../../../../ui/src/lib/sharedLazy";
import { HOLGURA } from "../model/paste";

const TarjetaDeTerminal = sharedLazy(() => import("../components/ShellCard"));
const YourMessages = sharedLazy(() => import("../components/YourMessages"));
const PendingHandoff = sharedLazy(async () => ({ default: (await import("./thread/PendingHandoff")).PendingHandoff }));
import { chunkOf, chunkStart } from "../model/threadWindow";
import type { createChatAttachments } from "./chat-attachments";
import type { createChatBlocks } from "./chat-blocks";
import type { createChatComposer } from "./chat-composer";
import type { createChatComposerState } from "./chat-composer-state";
import type { ChatProps } from "./chat-props";
import type { createChatThreadRow } from "./chat-thread-row";
import type { createChatThreadWindow } from "./chat-thread-window";
import type { createChatTurnState } from "./chat-turn-state";
import ChevronDown from "lucide-solid/icons/chevron-down";
import Info from "lucide-solid/icons/info";
import Pencil from "lucide-solid/icons/pencil";
import { createMemo, createSignal, For, Index, Show } from "solid-js";

function sameShallowArray<T>(a: readonly T[], b: readonly T[]): boolean {
  return a === b || (a.length === b.length && a.every((item, index) => item === b[index]));
}

/** Lo que el bloque usa del cuerpo de Chat. */
export type ChatViewPartsDeps = { Caja: ReturnType<typeof createChatComposer>["Caja"]; altoDeLaCaja: ReturnType<typeof createChatTurnState>["altoDeLaCaja"]; bloques: ReturnType<typeof createChatBlocks>["bloques"]; cajaDelHilo: ReturnType<typeof createChatTurnState>["cajaDelHilo"]; centrada: ReturnType<typeof createChatComposerState>["centrada"]; chunks: ReturnType<typeof createChatThreadWindow>["chunks"]; elContenido: HTMLElement | undefined; filaDelHilo: ReturnType<typeof createChatThreadRow>["filaDelHilo"]; forkAgentChoice: ReturnType<typeof createChatAttachments>["forkAgentChoice"]; forkDesde: ReturnType<typeof createChatAttachments>["forkDesde"]; forkTurn: ReturnType<typeof createChatAttachments>["forkTurn"]; forkeando: ReturnType<typeof createChatComposerState>["forkeando"]; hilo: ReturnType<typeof createChatComposerState>["hilo"]; inputsDelHilo: ReturnType<typeof createChatTurnState>["inputsDelHilo"]; margenDelHilo: ReturnType<typeof createChatComposerState>["margenDelHilo"]; medirCaja: ReturnType<typeof createChatTurnState>["medirCaja"]; mensajeVisto: ReturnType<typeof createChatTurnState>["mensajeVisto"]; mostrarProyecto: ReturnType<typeof createChatComposerState>["mostrarProyecto"]; origen: ReturnType<typeof createChatThreadWindow>["origen"]; preguntaPendiente: ReturnType<typeof createChatTurnState>["preguntaPendiente"]; presentation: ReturnType<typeof createChatComposerState>["presentation"]; rielVisible: ReturnType<typeof createChatTurnState>["rielVisible"]; saltarAlMensaje: ReturnType<typeof createChatTurnState>["saltarAlMensaje"]; saludo: ReturnType<typeof createChatComposerState>["saludo"]; setForkAgentChoice: ReturnType<typeof createChatAttachments>["setForkAgentChoice"]; setForkTurn: ReturnType<typeof createChatAttachments>["setForkTurn"]; tomarHilo: ReturnType<typeof createChatTurnState>["tomarHilo"]; watchOlder: ReturnType<typeof createChatThreadWindow>["watchOlder"] };

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatViewParts(props: ChatProps, deps: ChatViewPartsDeps) {
  const { Caja, altoDeLaCaja, bloques, cajaDelHilo, centrada, chunks, filaDelHilo, forkAgentChoice, forkDesde, forkTurn, forkeando, hilo, inputsDelHilo, margenDelHilo, medirCaja, mensajeVisto, origen, preguntaPendiente, presentation, rielVisible, saltarAlMensaje, saludo, setForkAgentChoice, setForkTurn, tomarHilo, watchOlder } = deps;
  const [roleOpen, setRoleOpen] = createSignal(false);
  const DialogoDeContinuacion = () => (
      <Dialog open={forkTurn() !== null} onOpenChange={(open) => { if (!open && !forkeando()) setForkTurn(null); }}>
        <DialogContent>
          <DialogTitle class="text-base font-semibold">{t("chat.continuation.title")}</DialogTitle>
          <Dialog.Description class="my-3 text-sm text-neutral-500">{t("chat.continuation.description")}</Dialog.Description>
          <Show when={(props.forkAgents ?? []).length > 0}>
            <label class="mb-3 flex flex-col gap-1 text-xs text-neutral-500">
              {t("chat.continuation.agent")}
              <Select
                value={forkAgentChoice()}
                disabled={forkeando() !== null}
                onChange={(e) => setForkAgentChoice(e.currentTarget.value)}
              >
                <option value="">{t("chat.continuation.no_agent")}</option>
                <For each={props.forkAgents}>{(name) => <option value={name}>{name}</option>}</For>
              </Select>
            </label>
          </Show>
          <div class="flex flex-col gap-2">
            <Button variant="outline" disabled={forkeando() !== null} onClick={() => void forkDesde("full")}>{t("chat.continuation.full")}</Button>
            <Button variant="outline" disabled={forkeando() !== null} onClick={() => void forkDesde("focused")}>{t("chat.continuation.focused")}</Button>
            <Button variant="ghost" disabled={forkeando() !== null} onClick={() => setForkTurn(null)}>{t("chat.continuation.cancel")}</Button>
          </div>
        </DialogContent>
      </Dialog>
  );

  const CabeceraDelEncargado = () => (
      <Show when={!props.agentDraft ? props.chatEncargado : null}>
        {(name) => (
          /* La cabecera entera abre el perfil, como el contacto de un chat:
             un botón aparte al lado sería un segundo destino para lo mismo. */
          <header class="relative z-10 flex shrink-0 items-center gap-3 bg-transparent px-4 py-2.5">
            <Pressable
              class="flex min-w-0 flex-1 items-center gap-3 rounded-sm border-0 bg-transparent p-0 text-left outline-none hover:opacity-80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              disabled={!props.onOpenProfile}
              title={t("projects.agents.profile_open")}
              onClick={() => props.onOpenProfile?.()}
            >
              {props.renderAvatar({
                name: name(),
                status: props.chatEstado ?? "awake",
                icon: props.chatIcon,
                size: 44,
              })}
              {/* Solo el nombre: el estado ya lo dice la cara, y escribirlo
                  además deja dos rótulos del mismo estado en la misma barra. */}
              <div class="min-w-0 truncate text-[0.95rem] leading-tight font-semibold">
                {props.chatName?.trim() || name()}
              </div>
            </Pressable>
          </header>
        )}
      </Show>
  );

  const HiloConScroll = () => (
      <div
        class={cn(
          "relative min-h-0 flex-1 overflow-auto [overflow-anchor:none] [contain:layout_style_paint] [will-change:scroll-position]",
          margenDelHilo,
        )}
        ref={tomarHilo}
        style={props.chatEncargado ? { "clip-path": `inset(0 0 ${altoDeLaCaja()}px 0)` } : undefined}
      >
        <div ref={watchOlder} class="pointer-events-none absolute inset-x-0 top-0 h-px" aria-hidden="true" />
        <Show when={rielVisible()}>
          <YourMessages
            messages={inputsDelHilo()}
            active={mensajeVisto()}
            visibleHeight={cajaDelHilo().alto - altoDeLaCaja()}
            onJump={saltarAlMensaje}
            iconOf={props.iconOf}
            renderAvatar={props.renderAvatar}
          />
        </Show>
        <div
          data-chat-thread
          class={cn(
            "mx-auto grid w-full gap-y-1.5 [contain:layout_style]",
            "max-w-[964px] px-[52px] grid-cols-[minmax(0,1fr)]",
          )}
          ref={(el) => {
            hilo.contenido(el);
            deps.elContenido = el;
          }}
        >
          {/* La transcripción solo añade al final; el último bloque puede pasar
              de ejecución viva a turno cerrado. `For` identifica por el objeto
              y `bloques()` fabrica objetos nuevos con cada delta: desmontaba
              también las filas antiguas, perdía el ancla de lectura y hacía
              que WebKit encogiera y recompusiera el hilo en dos movimientos.
              `Index` conserva cada sitio del DOM y solo actualiza sus datos. */}
          <For each={chunks()}>
            {(chunk) => {
              const slice = createMemo(() => chunkOf(bloques(), chunk, origen()), undefined, { equals: sameShallowArray });
              return (
                <Index each={slice()}>
                  {(bloque, blockIndex) => filaDelHilo(bloque, () => chunkStart(chunk, origen()) + blockIndex)}
                </Index>
              );
            }}
          </For>

          {/* Mientras el turno viva, y sin más condiciones: con «y el
              último mensaje no es del agente» el renglón se apagaba con la
              primera palabra que escribiera y no volvía, dejando sin nada
              el tramo más largo de un turno lento —donde solo hay rótulo
              de bloque de trabajo, que existe cuando hay un paso o una
              duración. Ver `EstadoDelTurno`. */}
          <Show when={props.busy ? props.terminal : null}>
            {(vivo) => (
              <TarjetaDeTerminal
                command={vivo().command}
                cwd={vivo().cwd}
                output={vivo().output}
                truncated={vivo().truncated}
                vivo={{ desde: vivo().desde, deteniendo: Boolean(props.stopping), onDetener: () => void props.onStop() }}
              />
            )}
          </Show>

          <Show when={props.handoff}>
            <PendingHandoff handoff={props.handoff ?? null} showStatus={!props.activities?.some(activity => activity.active)} bubble={presentation().UserBubble} userClass={presentation().userMessage} miniatura={props.onMiniatura} preview={props.onPreview} renderPdf={props.renderPdf} />
          </Show>

          <div
            class="col-span-full"
            aria-hidden="true"
            style={{ height: `${altoDeLaCaja() + HOLGURA + 28}px`, "flex-shrink": 0 }}
          />
        </div>
      </div>
  );

  const CapaDeLaCaja = () => (
      <Show when={!props.soloLectura || preguntaPendiente() || props.recovery}>
        <Show
          when={centrada()}
          fallback={
            <div
              data-composer-layer="bottom"
              class="pointer-events-none absolute inset-0 z-20 flex min-h-0 flex-col items-center justify-end overflow-hidden [contain:layout_style]"
            >
              {/* El puntero vuelve aquí: la capa entera lo deja pasar para que se
                  pueda seleccionar el texto que sigue visible detrás. */}
              <div
                ref={medirCaja}
                class={cn(
                  "pointer-events-auto relative flex max-h-full min-h-0 w-full flex-col items-center",
                  presentation().composerBar,
                )}
              >
                <Show when={props.recovery} fallback={<Caja />}>{props.recovery}</Show>
              </div>
            </div>
          }
        >
          {/* Rejilla simétrica de 3 filas: el composer vive siempre en la fila central
              y nunca brinca hacia arriba al alternar entre chat libre y chat de bot. */}
          <div
            data-composer-layer="centered"
            data-agent-page={props.agentDraft && props.chatEncargado ? "" : undefined}
            class="absolute inset-0 z-20 overflow-y-auto"
          >
            <div class="mx-auto grid h-full min-h-[420px] w-full max-w-[772px] grid-rows-[minmax(4.5rem,1fr)_auto_minmax(4.5rem,1fr)] justify-items-center px-4">
              {/* Fila 1: Cabecera anclada sobre el composer (saludo libre o identidad compacta del bot) */}
              <div class="flex w-full items-end justify-center pb-5">
                <Show
                  when={props.chatEncargado}
                  fallback={
                    <Show when={!props.recovery ? saludo() : null}>
                      {(texto) => (
                        <h1 class="m-0 max-w-[740px] px-4 text-center font-display text-3xl leading-tight font-bold tracking-[-0.02em] text-neutral-950 motion-safe:animate-entrar">
                          {texto()}
                        </h1>
                      )}
                    </Show>
                  }
                >
                  {(name) => (
                    <header class="flex w-full min-w-0 items-center justify-between gap-3 px-1 motion-safe:animate-entrar">
                      <div class="flex min-w-0 items-center gap-3">
                        <Pressable
                          class="shrink-0 rounded-full outline-none transition-transform duration-150 ease-spring hover:scale-105 focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong motion-reduce:transition-none"
                          aria-label={t("projects.agents.profile_open")}
                          title={t("projects.agents.profile_open")}
                          onClick={() => props.onOpenProfile?.()}
                        >
                          {props.renderAvatar({ name: name(), status: props.chatEstado ?? "awake", icon: props.chatIcon, size: 40 })}
                        </Pressable>
                        <h1 class="m-0 min-w-0 truncate font-display text-xl leading-tight font-bold tracking-[-0.02em] text-neutral-950">
                          {props.chatName?.trim() || name()}
                        </h1>
                      </div>

                      <div class="flex shrink-0 items-center gap-1.5">
                        <Show when={props.chatDescription}>
                          {(desc) => (
                            <Popover open={roleOpen()} onOpenChange={setRoleOpen} placement="bottom-end" gutter={8}>
                              <PopoverTrigger
                                as={(p: object) => (
                                  <Pressable
                                    {...p}
                                    class="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-neutral-100 px-3 text-xs font-medium text-neutral-950 outline-none transition-[background-color,border-color,transform] duration-150 hover:border-border-strong hover:bg-neutral-200 focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong active:scale-[0.98] data-[expanded]:border-border-strong data-[expanded]:bg-neutral-200"
                                  >
                                    <Info size={13} class="shrink-0 text-neutral-500" aria-hidden="true" />
                                    <span>{t("chat.agent.role_trigger")}</span>
                                    <ChevronDown
                                      size={12}
                                      class={cn(
                                        "shrink-0 text-neutral-500 transition-transform duration-200 ease-spring motion-reduce:transition-none",
                                        roleOpen() && "rotate-180",
                                      )}
                                      aria-hidden="true"
                                    />
                                  </Pressable>
                                )}
                              />
                              <PopoverContent class="flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2.5 p-4">
                                <span class="text-caption font-semibold text-neutral-500">
                                  {t("chat.agent.role_title")}
                                </span>
                                <p class="m-0 max-h-48 overflow-y-auto pr-1 text-ui leading-relaxed text-neutral-950">
                                  {desc()}
                                </p>
                                <div class="flex justify-end border-t border-border pt-2">
                                  <Pressable
                                    class="rounded-md px-2.5 py-1 text-xs font-medium text-neutral-500 outline-none transition-colors duration-150 hover:bg-surface-muted hover:text-neutral-950"
                                    onClick={() => setRoleOpen(false)}
                                  >
                                    {t("chat.agent.role_close")}
                                  </Pressable>
                                </div>
                              </PopoverContent>
                            </Popover>
                          )}
                        </Show>
                        <Show when={props.onOpenProfile}>
                          <Pressable
                            class="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-neutral-100 text-neutral-500 outline-none transition-[background-color,border-color,color,transform] duration-150 hover:border-border-strong hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-border-strong active:scale-95"
                            aria-label={t("projects.agents.profile_open")}
                            title={t("projects.agents.profile_open")}
                            onClick={() => props.onOpenProfile?.()}
                          >
                            <Pencil size={14} />
                          </Pressable>
                        </Show>
                      </div>
                    </header>
                  )}
                </Show>
              </div>

              {/* Fila 2: Composer unificado (misma posición exacta para bot y sin bot) */}
              <div ref={medirCaja} class="pointer-events-auto relative flex w-full flex-col items-center">
                <Show when={props.recovery} fallback={<Caja />}>{props.recovery}</Show>
              </div>

              {/* Fila 3: Chats recientes del bot (sin columna de delegadas) */}
              <div class="flex w-full flex-col items-stretch pt-5 pb-10">
                <Show when={props.agentDraft && props.chatEncargado}>
                  {props.recentTasks}
                </Show>
              </div>
            </div>
          </div>
        </Show>
      </Show>
  );
  return { CabeceraDelEncargado, CapaDeLaCaja, DialogoDeContinuacion, HiloConScroll };
}
