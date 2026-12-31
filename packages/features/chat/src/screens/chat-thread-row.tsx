import { t } from "../../../../ui/src/lib/i18n";
import { sharedLazy } from "../../../../ui/src/lib/sharedLazy";
import { formatearDuracion } from "../../../../ui/src/lib/steps";
import { modelOfTurn } from "../../../../ui/src/lib/tasks/credits-access.ts";
import { Markdown } from "../../../../ui/src/Markdown";
import { Pressable } from "../../../../ui/src/Pressable";
import Entrega from "../components/Delivery";
import EstadoDelTurno from "../components/TurnStatus";
import { RegistroDeTrabajo } from "./activity/TurnActivity";
import { CambioDeContexto } from "../components/thread/MessageDecorations";
import { Interrupcion, LineaDeSistema, SiguioTrasElCupo, TraspasoDeProveedor } from "../components/thread/SystemMarkers";
import { handoffStatus } from "../model/handoffStatus";

const SalidaDeComando = sharedLazy(() => import("../components/CommandOutput"));
const TarjetaDeTerminal = sharedLazy(() => import("../components/ShellCard"));
import { observedActivityAction } from "../model/activityPresentation";
import { esFilaDeLaBandeja } from "../model/inboxRows";
import {
  collectConnectUrls,
  connectCallChannelHint,
  type MessagingChannelType,
} from "../model/messagingMcpApp";
import { claseDeSalida, comandoDe, esSalidaDeComando } from "../model/slashOutput";
import { chunkStart } from "../model/threadWindow";
import type { McpAppCall } from "../model/transcript";
import { TrabajoDeAgente } from "./chat-agent-work";
import type { createChatAttachments } from "./chat-attachments";
import type { createChatBlocks } from "./chat-blocks";
import type { createChatComposerState } from "./chat-composer-state";
import { SIN_AVANCE, SIN_MENSAJE, activitySteps, claveDeTrabajo, esInterrupcion, fromWork, mensajeDe, trabajoDe, type Bloque } from "./chat-model";
import type { ChatProps } from "./chat-props";
import { FilaDeLaBandeja, HitoDelHilo } from "./chat-thread-markers";
import type { createChatThreadWindow } from "./chat-thread-window";
import type { createChatTurnState } from "./chat-turn-state";
import type { createChatUserRow } from "./chat-user-row";
import { createMemo, Match, Show, Switch } from "solid-js";

/** Lo que el bloque usa del cuerpo de Chat. */
export type ChatThreadRowDeps = { abrirFork: ReturnType<typeof createChatAttachments>["abrirFork"]; activityBlocked: ReturnType<typeof createChatBlocks>["activityBlocked"]; bloques: ReturnType<typeof createChatBlocks>["bloques"]; copiado: ReturnType<typeof createChatComposerState>["copiado"]; copiando: ReturnType<typeof createChatComposerState>["copiando"]; copiarMensaje: ReturnType<typeof createChatAttachments>["copiarMensaje"]; esElVivo: ReturnType<typeof createChatComposerState>["esElVivo"]; filaDeUsuario: ReturnType<typeof createChatUserRow>["filaDeUsuario"]; forkeando: ReturnType<typeof createChatComposerState>["forkeando"]; handoffStarting: ReturnType<typeof createChatBlocks>["handoffStarting"]; isCurrentActivity: ReturnType<typeof createChatBlocks>["isCurrentActivity"]; opciones: ReturnType<typeof createChatComposerState>["opciones"]; origen: ReturnType<typeof createChatThreadWindow>["origen"]; pieDeTerminal: ReturnType<typeof createChatTurnState>["pieDeTerminal"]; preguntasPlegadas: ReturnType<typeof createChatComposerState>["preguntasPlegadas"]; respondido: ReturnType<typeof createChatTurnState>["respondido"]; respuestaRapida: ReturnType<typeof createChatComposerState>["respuestaRapida"]; setPreguntasPlegadas: ReturnType<typeof createChatComposerState>["setPreguntasPlegadas"]; setTrabajos: ReturnType<typeof createChatComposerState>["setTrabajos"]; shownFrom: ReturnType<typeof createChatThreadWindow>["shownFrom"]; trabajos: ReturnType<typeof createChatComposerState>["trabajos"]; ultimoEscrito: ReturnType<typeof createChatAttachments>["ultimoEscrito"]; visualBudget: ReturnType<typeof createChatComposerState>["visualBudget"]; volverAReciente: ReturnType<typeof createChatThreadWindow>["volverAReciente"] };

const EMPTY_CONNECT_URLS: ReadonlySet<string> = new Set();
const EMPTY_CONNECT_CONTEXT: ReturnType<typeof connectContextBefore> = {
  urls: EMPTY_CONNECT_URLS,
  hintChannel: null,
};

function blockHasMcpApp(b: Bloque): boolean {
  if (b.activity && activitySteps(b.activity).some((paso) => Boolean(paso.mcpApp))) return true;
  return b.tipo === "msg" && Boolean(b.msg.paso?.mcpApp);
}

function connectContextBefore(
  blocks: readonly Bloque[],
  index: number,
): { urls: ReadonlySet<string>; hintChannel: MessagingChannelType | null } {
  const calls: McpAppCall[] = [];
  for (let i = index - 1; i >= 0; i -= 1) {
    const prev = blocks[i];
    if (!prev) continue;
    if (prev.tipo === "msg" && prev.msg.role === "user") break;
    const blockCalls: McpAppCall[] = [];
    if (prev.activity) {
      for (const paso of activitySteps(prev.activity)) {
        if (paso.mcpApp) blockCalls.push(paso.mcpApp);
      }
    }
    if (prev.tipo === "msg" && prev.msg.paso?.mcpApp) {
      blockCalls.push(prev.msg.paso.mcpApp);
    }
    if (blockCalls.length > 0) calls.unshift(...blockCalls);
  }
  if (calls.length === 0) return { urls: EMPTY_CONNECT_URLS, hintChannel: null };
  let hintChannel: MessagingChannelType | null = null;
  for (let i = calls.length - 1; i >= 0; i -= 1) {
    const hint = connectCallChannelHint(calls[i]);
    if (hint) {
      hintChannel = hint;
      break;
    }
  }
  return { urls: collectConnectUrls(calls), hintChannel };
}

/** Movido tal cual de Chat.tsx (el componente `Chat`, tarea 2.6). Lo que usa del cuerpo de Chat llega por `deps`. */
export function createChatThreadRow(props: ChatProps, deps: ChatThreadRowDeps) {
  const { abrirFork, activityBlocked, bloques, copiado, copiando, copiarMensaje, esElVivo, filaDeUsuario, forkeando, handoffStarting, isCurrentActivity, opciones, origen, pieDeTerminal, preguntasPlegadas, respondido, respuestaRapida, setPreguntasPlegadas, setTrabajos, shownFrom, trabajos, ultimoEscrito, visualBudget, volverAReciente } = deps;
  const hasConnectCalls = createMemo(() => bloques().some(blockHasMcpApp));
  const filaDelHilo = (bloque: () => Bloque, indice: () => number) => {
              const b = () => bloque();
              const mensaje = () => mensajeDe(b());
              const connectContext = createMemo(
                () => (hasConnectCalls() && trabajoDe(b()) ? connectContextBefore(bloques(), indice()) : EMPTY_CONNECT_CONTEXT),
                EMPTY_CONNECT_CONTEXT,
                {
                  equals: (a, next) =>
                    a.hintChannel === next.hintChannel &&
                    (a.urls === next.urls || (a.urls.size === next.urls.size && [...a.urls].every((u) => next.urls.has(u)))),
                },
              );
              const launchKindOf = (reference: Parameters<NonNullable<ChatProps["delegatedTask"]>>[0]) =>
                props.launchKind?.(reference) ?? "subtask";
              const startsLaunchGroup = (kind: "session" | "subtask") => {
                const index = indice();
                if (index === chunkStart(shownFrom(), origen())) return true;
                const previous = bloques()[index - 1];
                if (previous?.tipo !== "msg" || previous.msg.meta !== "task_launched" || !previous.msg.fromTask) return true;
                return launchKindOf(previous.msg.fromTask) !== kind;
              };
              return (
              <Switch>
                <Match when={b().activity}>
                  {(() => {
                    const act = () => b().activity;
                    const pasos = createMemo(() => activitySteps(act()));
                    const razonamiento = createMemo(() => act()?.messages.flatMap(message => message.razonamiento ?? []) ?? []);
                    const latestAction = createMemo(() => observedActivityAction(act()?.observation?.message, act()?.observation?.kind) ?? (act()?.startConfirmed ? { kind: "thinking" as const } : null));
                    return (
                  <div
                    class="col-start-1 min-w-0 [contain:layout_style]"
                    data-turn-activity-anchor={b().observedActivity ? act()?.key : undefined}
                  >
                    <RegistroDeTrabajo
                      observed={Boolean(b().observedActivity)}
                      outcome={act()?.outcome}
                      messages={act()?.messages}
                      stopping={props.stopping && Boolean(act()?.active)}
                      latestAction={latestAction()}
                      pasos={pasos()}
                      razonamiento={razonamiento()}
                      corriendo={Boolean(act()?.active)}
                      blocked={Boolean(b().observedActivity) && isCurrentActivity(act()) && activityBlocked()}
                      animando={Boolean(!b().observedActivity || act()?.startConfirmed || !(act()?.startedAt === null && act()?.messages.length === 0)) && !props.permission && !props.esperando && !props.reintento && !props.enFondo && !props.machineWait}
                      duracion={act()?.durationMs == null ? null : formatearDuracion(act()!.durationMs!)}
                      abierto={Boolean(trabajos()[`activity:${act()?.key ?? ""}`])}
                      onAlternar={(open) => setTrabajos({ ...trabajos(), [`activity:${act()?.key ?? ""}`]: open })}
                      onVerCambios={b().observedActivity || b().hasCodeChanges ? props.onVerCambios : undefined}
                      workspaceId={props.workspaceId}
                      contextId={props.contextId}
                      status={() => <Show when={act()?.active && handoffStarting() && props.handoff} fallback={<Show when={act()?.active || (b().observedActivity && act()?.key === props.activities?.at(-1)?.key && (props.esperando || props.reintento || props.enFondo || props.machineWait))}><Show when={props.permission} fallback={<EstadoDelTurno inline desde={act()?.startedAt ?? null} paso={null} esperando={props.esperando} reintento={props.reintento} enFondo={props.enFondo ?? false} machineWait={props.machineWait} />}><span class="text-neutral-500">{t("chat.permission.title")}</span></Show></Show>}><span class="text-neutral-500">{props.handoff ? handoffStatus(props.handoff) : ""}</span></Show>}
                    />
                  </div>
                    );
                  })()}
                </Match>
                <Match when={mensaje()?.msg.meta === "history_gap"}>
                  <div class="col-start-1 min-w-0 py-1 text-center text-xs text-neutral-500" data-history-gap>
                    {t("chat.history.gap")}{" "}
                    <Pressable class="text-primary underline" onClick={volverAReciente}>{t("chat.history.latest")}</Pressable>
                  </div>
                </Match>
                <Match when={trabajoDe(b())}>
                    <TrabajoDeAgente
                      route={props.machineOf}
                      searchBlock={indice()}
                      visualBudget={visualBudget}
                      visualScope={props.visualScope}
                      readVisual={props.readVisual}
                      openVisual={props.openVisual}
                      avance={fromWork(b(), (t) => t.avance ?? SIN_AVANCE, SIN_AVANCE)}
                      msg={fromWork(b(), (t) => t.msg, SIN_MENSAJE)}
                      respuestas={(msg) => msg.turno ? respondido().get(msg.turno) ?? null : null}
                      vivo={fromWork(b(), (t) => esElVivo(t.msg), false)}
                      preguntasAbiertas={(msg) => !preguntasPlegadas()[claveDeTrabajo(msg)]}
                      onAlternarPreguntas={(msg) => {
                        const k = claveDeTrabajo(msg);
                        setPreguntasPlegadas({
                          ...preguntasPlegadas(),
                          [k]: !preguntasPlegadas()[k],
                        });
                      }}
                      agenteDelTurno={fromWork(b(), (t) => t.msg.agent ?? props.agent, props.agent)}
                      modeloDelTurno={props.model}
                      catalogo={props.catalogos[fromWork(b(), (t) => t.msg.agent ?? props.agent, props.agent)] ?? null}
                      agentLabel={
                        props.agents.find((a) => a.id === fromWork(b(), (t) => t.msg.agent ?? props.agent, props.agent))?.label
                          ?? fromWork(b(), (t) => t.msg.agent ?? props.agent, props.agent)
                      }
                      onCopiar={copiarMensaje}
                      copiando={fromWork(b(), (t) => copiando() === t.msg.turno, false)}
                      copiado={fromWork(b(), (t) => copiado() === t.msg.turno, false)}
                      onFork={props.onForkDesde ? async (turno) => { abrirFork(turno); } : null}
                      forkeando={fromWork(b(), (t) => forkeando() === t.msg.turno, false)}
                      forkDeshabilitado={forkeando() !== null}
                      rapida={respuestaRapida(fromWork(b(), (t) => t.i, 0), fromWork(b(), (t) => t.msg, SIN_MENSAJE))}
                      workspaceId={props.workspaceId}
                      contextId={props.contextId}
                      renderedConnectUrls={connectContext().urls}
                      hintConnectChannel={connectContext().hintChannel}
                    />
                </Match>

                <Match when={mensaje()?.msg.meta === "task_launched" ? mensaje()?.msg.fromTask : null}>
                  {reference => {
                    const kind = () => launchKindOf(reference());
                    return <div class="col-start-1 min-w-0">
                      <Show when={startsLaunchGroup(kind())}>
                        <h3 class="mb-2 text-xs font-medium text-neutral-500">
                          {kind() === "session" ? t("chat.delegation.created_sessions") : t("chat.delegation.created")}
                        </h3>
                      </Show>
                      {props.delegatedTask?.(reference())}
                    </div>;
                  }}
                </Match>
                <Match when={mensaje()?.msg.contexto ?? null}>
                  {(cambio) => (
                    <div class="col-start-1 min-w-0">
                    <CambioDeContexto
                      cambio={cambio()}
                      catalogo={props.catalogo}
                    />
                    </div>
                  )}
                </Match>

                <Match
                  when={
                    mensaje()?.msg.artefactos?.length
                      ? mensaje()!.msg.artefactos
                      : null
                  }
                >
                  {(items) => (
                    <div class="col-start-1 min-w-0">
                    <Entrega items={items()} onAbrir={props.onAbrirArtefacto} />
                    </div>
                  )}
                </Match>

                <Match when={mensaje() && esInterrupcion(mensaje()!.msg)}>
                  <Interrupcion />
                </Match>

                <Match when={mensaje()?.msg.meta === "cupo" ? mensaje()!.msg : null}>
                  {(m) => <SiguioTrasElCupo cambio={m().quota ?? {}} />}
                </Match>

                <Match when={mensaje()?.msg.meta === "engine_updated"}>
                  <LineaDeSistema texto={t("chat.engine_updated")} />
                </Match>

                <Match when={mensaje()?.msg.meta === "provider_handover" ? mensaje()!.msg : null}>
                  {(m) => <TraspasoDeProveedor texto={m().text} />}
                </Match>

                <Match when={mensaje() && esFilaDeLaBandeja(mensaje()!.msg.meta) ? mensaje()!.msg : null}>
                  {(m) => <FilaDeLaBandeja msg={m()} onOpenTask={props.onOpenTask} tareaPorId={props.tareaPorId} />}
                </Match>

                <Match when={esSalidaDeComando(mensaje()?.msg.meta)}>
                  {/* Lee `mensaje()` y no el accesor del `Match`: estas props
                      leen también `props.msgs`. */}
                  <SalidaDeComando
                    text={mensaje()?.msg.text ?? ""}
                    command={comandoDe(props.msgs, mensaje()?.i ?? 0)}
                    agent={mensaje()?.msg.agent ?? props.agent}
                    agentLabel={
                      props.agents.find((a) => a.id === (mensaje()?.msg.agent ?? props.agent))?.label
                        ?? mensaje()?.msg.agent
                        ?? props.agent
                    }
                    clase={claseDeSalida(mensaje()?.msg.meta)}
                    durationMs={mensaje()?.msg.duration_ms}
                  />
                </Match>

                <Match when={mensaje()?.msg.shell ? mensaje()!.msg : null}>
                  {(m) => (
                    <TarjetaDeTerminal
                      command={m().text}
                      cwd={m().shell!.cwd}
                      output={m().shell!.output}
                      truncated={m().shell!.truncated}
                      exitCode={m().shell!.exit_code}
                      durationMs={m().shell!.duration_ms ?? null}
                      pendiente={m().shell!.exit_code !== null ? pieDeTerminal(mensaje()?.i ?? 0) : null}
                    />
                  )}
                </Match>

                <Match
                  when={
                    mensaje()?.msg.role === "system" && !esInterrupcion(mensaje()!.msg)
                      ? mensaje()!.msg
                      : null
                  }
                >
                  {(m) => {
                    const turnoParaContinuar = () => {
                      const hasta = mensaje()?.i ?? props.msgs.length;
                      for (let i = Math.min(hasta - 1, props.msgs.length - 1); i >= 0; i -= 1) {
                        const prev = props.msgs[i];
                        if (prev && prev.role === "agent" && prev.turno) return prev.turno;
                      }
                      return null;
                    };
                    return (
                      <HitoDelHilo
                        msg={m()}
                        vigente={(mensaje()?.i ?? -1) > ultimoEscrito()}
                        onReintentar={props.onReintentar}
                        onCuentas={props.onConectar}
                        onComprarCreditos={props.onComprarCreditos}
                        onLiberarEspacio={props.onLiberarEspacio}
                        onAjustes={props.onAbrirAjustes}
                        onDetener={props.busy ? () => void props.onStop() : undefined}
                        onNuevaTarea={
                          props.onForkDesde && turnoParaContinuar()
                            ? () => {
                                const turno = turnoParaContinuar();
                                if (turno) abrirFork(turno);
                              }
                            : undefined
                        }
                        onOpenTask={props.onOpenTask}
                        turnModel={modelOfTurn(props.msgs, mensaje()?.i ?? props.msgs.length)}
                        opciones={opciones()}
                        model={props.model}
                        superficie={props.superficie}
                        modelLocked={props.modelLocked}
                        agentLocked={props.agentLocked}
                        agent={props.agent}
                        onModel={props.onModel}
                        onCambiarModeloYReintentar={props.onCambiarModeloYReintentar}
                      />
                    );
                  }}
                </Match>

                <Match when={mensaje()?.msg.role === "user" ? mensaje()!.msg : null}>
                  {(m) => filaDeUsuario(m, b, indice)}
                </Match>

                <Match when={mensaje()}>
                  {(bm) => (
                    <article class="col-start-1 min-w-0 max-w-full">
                      <Markdown>{bm().msg.text}</Markdown>
                      <Show
                        when={
                          props.busy &&
                          mensajeDe(b())?.i === props.msgs.length - 1 &&
                          mensajeDe(b())?.msg.role === "agent" &&
                          mensajeDe(b())?.msg.duration_ms === undefined
                        }
                      >
                        <span
                          class="ml-0.5 inline-block h-4 w-0.5 translate-y-0.5 bg-primary animate-danil-pulse"
                          aria-hidden="true"
                        />
                      </Show>
                    </article>
                  )}
                </Match>
              </Switch>
              );
  };
  return { filaDelHilo };
}
