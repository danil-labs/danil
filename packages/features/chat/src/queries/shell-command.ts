
import { connected } from "../../../../session/src/engineConnection.ts";
import { esProvisional, tituloProvisional } from "../../../../ui/src/lib/taskDraft";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { claveDe } from "../../../../ui/src/Failure";
import { type Encolado } from "../components/MessageQueue";
import { reportarRechazo } from "../model/failures";
import { esDeLaTerminal, interrumpible, razonDeRetencion, resendKey, type RazonDeRetencion } from "../../../../ui/src/lib/queue.ts";
import { type ComandoQueNace, type Corrida, type TerminalLanzada } from "./sleepSession.ts";
import { batch, createEffect, createMemo, on, onCleanup, onMount } from "solid-js";
import type { DefaultPermissionModeChange } from "./types.ts";
import type { ShellCommandDeps } from "./shell-command-deps.ts";

export type { ShellCommandDeps } from "./shell-command-deps.ts";

/** Lo que contesta `queue_resume` en el motor que no despacha esa cola (y uno que no conoce la orden). */
const NOT_DISPATCHED = "service.error.command";
/**
 * Lo dijo el motor, y no el relay ni el proxy sin llegar a la cola: la clave tal cual por el IPC de Desk, o en `detail`
 * por el relay (`named` del router). `unknownCommand` no sirve aquí: también acepta rechazos que no son del motor.
 */
const engineDoesNotDispatch = (error: unknown): boolean => {
  if (error === NOT_DISPATCHED) return true;
  const { code, detail } = (error ?? {}) as { code?: unknown; detail?: unknown };
  return code === "command" && detail === NOT_DISPATCHED;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 2961–3259, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createShellCommand(deps: ShellCommandDeps) {
  const { DEFAULT_PERMISSION_MODE_EVENT, activeView, agent, agents, busy, carpetasDeTerminal, claveAbierta, cola, comandosDeLaCola, composer, conversationScope, deLaTarea, draftBases, draftMachine, draftOptions, effort, enCache, engineCanDispatch, esperando, grupos, hablandoCon, handoff, handoffAt, injecting, lanzados, loadingWorkspace, machineOf, machines, marcarQuieta, marcarViva, mayDispatch, model, modo, nacenConComando, pendingStarts, ponerTerminal, project, projectCatalog, quitarDeLaCola, refreshFolder, releerCola, refreshSessions, retirarNaciendo, sesiones, sessionId, setArrancando, setInjecting, setPermissionError, setPorContestar, setTerminales, settleTurn, settlingTurns, soltarTerminal, stopping, taskQueues, terminales, threads, vivas, workspaceActivo, workspaceContext } = deps;
  const adoptarNacida: ShellCommandDeps["adoptarNacida"] = (...a: Parameters<ShellCommandDeps["adoptarNacida"]>) => deps.adoptarNacida(...a);
  const configDeLaSesion: ShellCommandDeps["configDeLaSesion"] = (...a: Parameters<ShellCommandDeps["configDeLaSesion"]>) => deps.configDeLaSesion(...a);
  const detenerYEnviar: ShellCommandDeps["detenerYEnviar"] = (...a: Parameters<ShellCommandDeps["detenerYEnviar"]>) => deps.detenerYEnviar(...a);
  const enviar: ShellCommandDeps["enviar"] = (...a: Parameters<ShellCommandDeps["enviar"]>) => deps.enviar(...a);
  const pintarNaciendo: ShellCommandDeps["pintarNaciendo"] = (...a: Parameters<ShellCommandDeps["pintarNaciendo"]>) => deps.pintarNaciendo(...a);
  const pedirDespacho: ShellCommandDeps["pedirDespacho"] = (...a: Parameters<ShellCommandDeps["pedirDespacho"]>) => deps.pedirDespacho(...a);
  /** El turno en que el agente contesta a la salida de la terminal, sin que nadie escriba. */
  async function contestarALaTerminal(session: string, lanzado: TerminalLanzada) {
    try {
      await abrirRespuestaALaTerminal(session, lanzado);
    } finally {
      setPorContestar((ss) => ss.filter((s) => s !== session));
    }
  }

  async function abrirRespuestaALaTerminal(session: string, lanzado: TerminalLanzada) {
    if (vivas().includes(session) || settlingTurns().includes(session)) return;
    pendingStarts.set(session, Symbol());
    marcarViva(session);
    try {
      const abrio = await callEngine<boolean>("answer_shell_output", {
        provider: lanzado.provider,
        project: lanzado.project,
        session,
        model: lanzado.model,
        effort: lanzado.effort,
        permissionMode: lanzado.permission_mode,
      }, deLaTarea(session));
      if (abrio) {
        threads.appendPersisted(session, [{ role: "system", text: "", meta: "shell_reply", agent: lanzado.provider }]);
        return;
      }
    } catch (error) {
      reportarRechazo(threads, session, error);
    }
    pendingStarts.delete(session);
    marcarQuieta(session);
  }

  /** Corre un `!` y devuelve el error, o `null` si corrió. */
  async function ejecutarComando(session: string, lanzado: TerminalLanzada, command: string, queueId: string | null) {
    lanzados.set(session, lanzado);
    pendingStarts.set(session, Symbol());
    // Sin id hasta `shell_started`: hasta entonces la tarea tampoco es del agente.
    batch(() => {
      marcarViva(session);
      ponerTerminal(session, {
        id: "",
        command: command.trim(),
        cwd: carpetasDeTerminal()[session] ?? null,
        output: "",
        truncated: false,
        desde: Date.now(),
      });
    });
    try {
      await callEngine<Corrida>("run_shell_command", { project: lanzado.project, session, command, queueId }, deLaTarea(session));
      return null;
    } catch (error) {
      if (lanzados.get(session) === lanzado) {
        lanzados.delete(session);
        pendingStarts.delete(session);
        if (!terminales()[session]?.id) {
          soltarTerminal(session);
          marcarQuieta(session);
        }
      }
      reportarRechazo(threads, session, error);
      return error;
    }
  }

  /** La tarea que abrió un `!` de esta ventana toma su fila, su pestaña y, si se sigue mirando, la vista. */
  function adoptarComando(runId: string, session: string) {
    const nace = nacenConComando.get(runId);
    if (!nace) return false;
    nacenConComando.delete(runId);
    nace.session = session;
    if (nace.generation !== workspaceContext.generation()) return true;
    lanzados.set(session, nace.lanzado);
    batch(() => {
      soltarTerminal("");
      setArrancando(false);
      adoptarNacida(session, { provisional: nace.provisional, proyecto: nace.lanzado.project, titulo: nace.titulo, claveBorrador: nace.claveBorrador });
      if (claveAbierta() !== nace.claveBorrador) return;
      activeView.openTask(nace.lanzado.project, session, workspaceActivo());
      taskQueues.adopt(session);
    });
    return true;
  }

  /** Corre un `!` escrito sin tarea: Rust la abre con lo que la caja tiene puesto. Dice si corrió. */
  async function abrirConComando(command: string): Promise<boolean> {
    const proyecto = project();
    const claveBorrador = claveAbierta();
    const encargado = hablandoCon()?.name ?? null;
    const lanzado = { project: proyecto, provider: agent(), model: model() || null, effort: effort() || null, permission_mode: modo() || null };
    const titulo = tituloProvisional(command);
    const runId = crypto.randomUUID();
    let provisional = "";
    batch(() => {
      setArrancando(true);
      ponerTerminal("", { id: "", command: command.trim(), cwd: null, output: "", truncated: false, desde: Date.now() });
      provisional = pintarNaciendo(proyecto, titulo, lanzado, encargado);
    });
    const nace: ComandoQueNace = {
      lanzado,
      provisional,
      titulo,
      claveBorrador,
      generation: workspaceContext.generation(),
      session: null,
    };
    nacenConComando.set(runId, nace);
    deps.lifecycleRevision++;
    try {
      const enOtra = draftOptions();
      const corrida = await callEngine<Corrida>("run_shell_command", {
        project: proyecto,
        session: null,
        command,
        queueId: null,
        provider: lanzado.provider,
        model: lanzado.model,
        effort: lanzado.effort,
        permissionMode: lanzado.permission_mode,
        space: null,
        agent: encargado,
        baseRef: draftBases()[claveBorrador] ?? null,
        runId,
      }, enOtra);
      // Sin su `shell_started` no hay nada pintado: se adopta aquí y se lee del disco.
      if (adoptarComando(runId, corrida.session) && nace.generation === workspaceContext.generation()) void settleTurn(corrida.session, true);
      return true;
    } catch (error) {
      // Tras arrancar, la tarea queda con el fallo escrito y llega al releerla.
      if (nace.session) return false;
      nacenConComando.delete(runId);
      batch(() => {
        soltarTerminal("");
        setArrancando(false);
        retirarNaciendo(nace.provisional);
        activeView.clearProvisional(nace.provisional);
      });
      if (nace.generation !== workspaceContext.generation()) return false;
      // La frase de un modo que el agente no sostiene nombra al agente.
      const label = agents().find((a) => a.id === lanzado.provider)?.label ?? lanzado.provider;
      reportarRechazo(threads, "", error, { agent: label });
      return false;
    }
  }

  // Sale de la cola al arrancar (`shell_started`), no al terminar: mientras corre
  // ya se ve en su tarjeta.
  async function ejecutarDeLaCola(item: Encolado) {
    const abierta = sessionId();
    if (!abierta) return;
    setInjecting((items) => [...items, { session: abierta, id: item.id }]);
    comandosDeLaCola.set(abierta, item.id);
    const sesion = configDeLaSesion(abierta);
    const lanzado = {
      project: project(),
      provider: sesion.provider,
      model: sesion.model,
      effort: sesion.effort,
      permission_mode: item.permission_mode,
    };
    const error = await ejecutarComando(abierta, lanzado, item.text.trimStart().slice(1), item.id);
    if (comandosDeLaCola.get(abierta) === item.id) comandosDeLaCola.delete(abierta);
    setInjecting((items) => items.filter((q) => q.id !== item.id));
    const clave = error === null ? null : claveDe(error);
    if (error === null || clave === "chat.shell.not_queued" || clave === "chat.shell.not_from_person") quitarDeLaCola(abierta, item.id);
  }

  /** Le teclea al `!` en marcha de una tarea. La terminal no hace eco: lo pinta la ventana. */
  async function teclearAlComando(id: string | null | undefined, texto: string, eco: boolean): Promise<boolean> {
    const vivo = id ? terminales()[id] : null;
    if (!id || !vivo?.id) return false;
    try {
      if (!(await callEngine<boolean>("write_shell_input", { session: id, input: texto }, deLaTarea(id)))) return false;
    } catch (e) {
      reportarRechazo(threads, id, e);
      return false;
    }
    // Una tecla suelta (flecha, Enter de menú) no se pinta: la dibuja el propio programa.
    const tecla = texto.length <= 3 && !/^[^\u001b\r\t ]+\r$/.test(texto);
    const linea = tecla ? "" : texto.replace(/\u0004/g, "").replace(/\r$/, "\n");
    const pintado = eco ? linea : linea && "\n";
    if (pintado) {
      setTerminales((ts) => {
        const actual = ts[id];
        if (!actual || actual.id !== vivo.id) return ts;
        return { ...ts, [id]: { ...actual, output: actual.output + pintado } };
      });
    }
    return true;
  }

  async function detener() {
    const id = sessionId();
    if (!busy() || !id || stopping()) return;
    setPermissionError(null);
    const scope = conversationScope(id);
    const hadPending = Boolean(handoffAt(id)?.pending);
    const shell = Boolean(terminales()[id] || lanzados.has(id));
    const stopPromise = handoff.requestStop(scope);
    // Actúa al instante en el frente sin esperar el viaje al backend: quita `busy` y el spinner
    // de «Pensando… / Dándole vueltas…» de inmediato; `handoff` sigue cuidando la barrera con el motor.
    if (!hadPending && !shell) marcarQuieta(id, "interrupted");
    await stopPromise;
  }

  /**
   * Un elemento de la cola sale porque la persona lo pidió: una vez, con la clave de «Enviar de nuevo», y deja la
   * cola solo si el motor lo aceptó. Su id no sirve de clave: mientras siga en `.cola.json`, el motor contesta que
   * ya lo tiene y no abre turno. Se busca en la copia de su tarea si la cola en mano es de otra o aún no llegó.
   */
  async function enviarDeLaCola(session: string, id: string, again = false) {
    const scope = conversationScope(session);
    if (handoff.blocked(scope) || vivas().includes(session) || settlingTurns().includes(session)) return;
    const item = (taskQueues.owner() === session ? cola() : taskQueues.saved(session)?.items ?? []).find((q: { id: string }) => q.id === id);
    if (!item) return handoff.observe({ kind: "queue-removed", scope, queueItemId: id });
    if (injecting().some((q) => q.session === session && q.id === id)) return;
    handoff.observe({ kind: "dispatching", scope, itemIds: [id] });
    setInjecting((items) => [...items, { session, id }]);
    try {
      if (!(await enviar(item, undefined, session === sessionId() ? undefined : { project: scope.project, session }, undefined, resendKey(item, 1), undefined, again ? item : undefined))) {
        // No salió. Si `enviar` no dijo por qué, el mensaje seguiría escondido detrás de «Preparando…».
        const { pending, error } = handoff.view(scope);
        if (pending?.phase === "submitting" && error === null) handoff.observe({ kind: "queue-removed", scope, queueItemId: id });
        return;
      }
      taskQueues.sent(id, session, scope.project, again);
    } catch {
      // `enviar` ya lo dijo en el hilo: el elemento se queda en la cola.
    } finally {
      setInjecting((items) => items.filter((q) => q.session !== session || q.id !== id));
    }
  }

  /**
   * Le pide al motor que despache su cola. Solo si contesta que esa cola no la despacha él la manda la ventana: con
   * cualquier otro fallo no se sabe si la soltó, y el mensaje se queda en la cola con su aviso. Lo que
   * contesta el relay sin llegar a la cola es de esos: puede estar suelta, y mandarlo aquí lo sacaría dos veces.
   */
  async function soltarOMandar(session: string, id: string | undefined) {
    const scope = conversationScope(session);
    try {
      await pedirDespacho(session);
      handoff.observe({ kind: "handed-over", scope });
    } catch (error) {
      if (id && engineDoesNotDispatch(error)) {
        const sending = enviarDeLaCola(session, id);
        // Si no pudo empezar, nadie lo manda: vuelve a verse en la cola. Si empezó, ya no es del motor y esto no hace nada.
        handoff.observe({ kind: "handed-over", scope });
        return sending;
      }
      handoff.observe({ kind: "rejected", scope, error });
      reportarRechazo(threads, session, error);
      // El motor la retiene desde Detener y al cerrar no se releyó: sin leerlo no se ofrece «mandar».
      releerCola(session);
    }
  }

  /** «Detener y enviar»: el elegido sale cuando el turno cerró y Detener tuvo recibo; con el motor, se lo suelta. */
  function mandarElegido(session: string) {
    const view = handoffAt(session), id = view?.pending?.queueItemId;
    if (!id || !view.released || view.error || view.pending?.phase !== "waiting-close" || vivas().includes(session) || settlingTurns().includes(session)) return;
    if (!mayDispatch(session)) return void enviarDeLaCola(session, id);
    handoff.observe({ kind: "dispatching", scope: conversationScope(session), itemIds: [id], by: "engine" });
    void soltarOMandar(session, id);
  }

  /** «Enviar», un elemento por clic: con el turno vivo lo detiene y manda; un `!` lo corre aquí; con el motor, le suelta la cola. */
  function mandarCola() {
    const id = sessionId(), view = handoffAt(id);
    if (!id) return;
    const scope = conversationScope(id);
    const libres = cola().filter((item) => !item.uncertain && !injecting().some((q) => q.session === id && q.id === item.id));
    const next = libres.find(interrumpible), head = libres[0];
    if (busy()) { if (next) void detenerYEnviar(next.id); return; }
    if (view?.error && view.pending?.phase === "waiting-close") return void handoff.replaceWithQueued(scope, view.pending.queueItemId);
    if (handoff.blocked(scope) || (view?.pending && !view.error)) {
      if (next && !view?.pending && view?.stopping) void handoff.replaceWithQueued(scope, next.id);
      return;
    }
    if (head && esDeLaTerminal(head)) void ejecutarDeLaCola(head);
    else if (mayDispatch(id)) void soltarOMandar(id, head?.id);
    else if (head) void enviarDeLaCola(id, head.id);
  }

  /** Por qué la cola no sale sola; `manual`: no se sabe si su motor la despacha (no anuncia el rasgo, o es la web). */
  function razonDeLaCola(): RazonDeRetencion | null {
    return razonDeRetencion(cola(), { pregunta: Boolean(esperando()), despacha: engineCanDispatch(sessionId()), ocupada: busy() });
  }

  // Al cerrar un turno se refresca el historial, y la carpeta: una tarea
  // recién nacida no pasó por `abrirSesion`, y sin carpeta la tarjeta de
  // entrega no tiene contra qué armar la ruta.
  createEffect(
    on([busy, sessionId], ([ocupado, id], antes) => {
      if (ocupado || !id) return;
      // Pasar de una tarea a otra no: `abrirSesion` ya lee su carpeta, y el
      // historial entero parsea cada `session.json` del workspace.
      const previa = antes?.[1];
      if (previa && previa !== id && !esProvisional(previa)) return;
      void refreshFolder(project(), id);
      void refreshSessions(grupos());
    }),
  );

  // Cambiar de tarea NO cierra la tercera columna: todo lo que enseña viene
  // por props derivadas de la tarea (`session()`) y se repinta sola.

  // El historial se recarga cuando cambia la lista de proyectos, no el activo.
  // Antes del motor no: el arranque reinicia las lecturas y las relee en `aplicar`.
  const confirmedSessionGroups = createMemo((previous: {
    scope: NonNullable<ReturnType<typeof projectCatalog.readyScope>>; groups: string[];
  } | null) => {
    const scope = projectCatalog.readyScope(), groups = grupos();
    if (!scope || !scope.workspace || scope.workspace !== workspaceActivo()) return null;
    return previous?.scope === scope && previous?.groups === groups ? previous : { scope, groups };
  }, null);
  createEffect(on(confirmedSessionGroups, (current) => {
    // Cached startup already reads its known folders in parallel, and cold startup reads sessions right after the catalog.
    if (current && connected() && !(loadingWorkspace?.() && !enCache()) && !(enCache() && current.groups.every(group => group in sesiones()))) void refreshSessions(current.groups);
  }));

  const composerMachine = createMemo(() => {
    const id = sessionId();
    const active = machines().find((m) => m.active && !m.refuses)?.id ?? null;
    return id
      ? machineOf(id)?.headers["x-danil-machine"] ?? active
      : draftMachine();
  });
  composer.installEffects();

  onMount(() => {
    const onDefaultMode = (e: Event) => {
      const change = (e as CustomEvent<DefaultPermissionModeChange>).detail;
      workspaceContext.modeChanged(change.workspace, change.mode);
    };
    window.addEventListener(DEFAULT_PERMISSION_MODE_EVENT, onDefaultMode);
    onCleanup(() => window.removeEventListener(DEFAULT_PERMISSION_MODE_EVENT, onDefaultMode));
  });
  return { abrirConComando, adoptarComando, composerMachine, contestarALaTerminal, detener, ejecutarComando, enviarDeLaCola, mandarCola, mandarElegido, razonDeLaCola, teclearAlComando };
}
