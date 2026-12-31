
import { t } from "../../../../ui/src/lib/i18n";
import { type SenderTask } from "../../../../ui/src/lib/recipients.ts";
import { esProvisional } from "../../../../ui/src/lib/taskDraft";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { isNoMachines } from "../../../../host/src/platform.ts";
import { windowMachineOptions } from "../../../../host/src/machine.ts";
import { claveDe } from "../../../../ui/src/Failure";
import { type Session } from "../model/transcript.ts";
import { type LiveTurn } from "./sleepSession.ts";
import { batch, createEffect, createMemo, on, onCleanup, onMount, type Accessor, type Setter } from "solid-js";
import type { CreateServiceStream, MachinesPort, ServicePage, WorkspaceContextPort, createThreadsStore } from "./types.ts";
import type { ActiveViewStore } from "../../../../ui/src/lib/activeView.ts";
import type { createAttachmentsMount } from "./attachments-mount.ts";
import type { createAttachments } from "./attachments.ts";
import type { createResyncCommands } from "./resync-commands.ts";
import type { createSendGates } from "./send-gates.ts";
import { coalesce, createCooldown, createStartGuard, eventDrivenTurns, LIVE_CHECK_MS, REREAD_COOLDOWN_MS, RETURN_COOLDOWN_MS, tabVisible } from "./resync-policy.ts";
import type { createThreadStream } from "./thread-stream.ts";


/** Lo que el bloque usaba del cuerpo de App. */
export type ResyncDeps = {
  activeView: ActiveViewStore;
  applyPushed: ReturnType<typeof createAttachmentsMount>["applyPushed"];
  asleep: (error: unknown) => boolean;
  conversationScope: ReturnType<typeof createThreadStream>["conversationScope"];
  createServiceStream: CreateServiceStream;
  esDeLaAbierta: ReturnType<typeof createThreadStream>["esDeLaAbierta"];
  handoff: ReturnType<typeof createThreadStream>["handoff"];
  leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>;
  lifecycleRevision: number;
  liveThreads: ReturnType<typeof createThreadStream>["liveThreads"];
  loadResult: (id: string, session: Session, clear: boolean, generation: number) => void;
  machines: MachinesPort;
  marcarViva: ReturnType<typeof createThreadStream>["marcarViva"];
  pendingStarts: ReturnType<typeof createThreadStream>["pendingStarts"];
  ponerTerminal: ReturnType<typeof createResyncCommands>["ponerTerminal"];
  project: Accessor<string>;
  recargarMaterial: ReturnType<typeof createAttachments>["recargarMaterial"];
  releerTrasHueco: () => void;
  reponerGates: ReturnType<typeof createSendGates>["reponerGates"];
  serviceListenersReady: Promise<unknown>;
  sessionId: Accessor<string | null>;
  setConnectionError: Setter<string | null>;
  setDesdeDeTurno: ReturnType<typeof createThreadStream>["setDesdeDeTurno"];
  setEnFondo: ReturnType<typeof createThreadStream>["setEnFondo"];
  setError: Setter<string | null>;
  setPermissions: ReturnType<typeof createThreadStream>["setPermissions"];
  settleTurn: ReturnType<typeof createAttachmentsMount>["settleTurn"];
  settlingTurns: ReturnType<typeof createThreadStream>["settlingTurns"];
  subtasks?: () => string[];
  tareaDelRiel: (id: string) => SenderTask | null;
  terminales: ReturnType<typeof createThreadStream>["terminales"];
  threads: ReturnType<typeof createThreadsStore>;
  vivas: ReturnType<typeof createThreadStream>["vivas"];
  workspaceActivo: Accessor<string | null>;
  workspaceContext: WorkspaceContextPort;
};

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 2197–2350, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createResync(deps: ResyncDeps) {
  const { activeView, applyPushed, asleep, conversationScope, createServiceStream, esDeLaAbierta, handoff, leerTarea, liveThreads, loadResult, machines, marcarViva, pendingStarts, project, recargarMaterial, releerTrasHueco, sessionId, setConnectionError, setDesdeDeTurno, setEnFondo, setError, setPermissions, settleTurn, settlingTurns, subtasks, tareaDelRiel, terminales, threads, vivas, workspaceActivo, workspaceContext } = deps;
  const ponerTerminal: ResyncDeps["ponerTerminal"] = (...a: Parameters<ResyncDeps["ponerTerminal"]>) => deps.ponerTerminal(...a);
  const reponerGates: ResyncDeps["reponerGates"] = (...a: Parameters<ResyncDeps["reponerGates"]>) => deps.reponerGates(...a);
  /** `session_resync`: el turno en curso no cupo en el reenvío; se relee lo guardado y se conserva lo vivo. */
  function releerUna(session: string) {
    const generation = workspaceContext.generation();
    const projectId = esDeLaAbierta(session) ? project() : activeView.taskProject(session) ?? tareaDelRiel(session)?.folder;
    if (projectId === undefined) return;
    void leerTarea(projectId, session)
      .then((s) => loadResult(session, s, false, generation))
      .catch(() => {});
  }
  /**
   * Al volver a la ventana se relee la tarea abierta aunque nada diga que cambió: si el aviso de un turno se perdió, su
   * respuesta está en disco y solo salía al mandar otro mensaje. No borra lo vivo: un turno que no llegó a disco solo está
   * ahí. Las de otra máquina no: leerlas puede encenderla.
   */
  function releerAlVolver() {
    const id = sessionId(), workspace = workspaceActivo();
    const quieta = (session: string) => !vivas().includes(session) && !settlingTurns().includes(session) && !pendingStarts.has(session);
    if (!id || !workspace || esProvisional(id) || isNoMachines() || !quieta(id)) return;
    const machine = conversationScope(id).route?.headers["x-danil-machine"];
    if (machine && machine !== windowMachineOptions()?.headers["x-danil-machine"]) return;
    const generation = workspaceContext.generation();
    void leerTarea(project(), id)
      .then((s) => { if (quieta(id)) loadResult(id, s, false, generation); })
      .catch(() => {});
  }
  // El filtro de la suscripción: de las demás tareas solo llegan inicio y fin, no su flujo token a token.
  const tareasQueSeVen = () => {
    const ids = new Set([sessionId() ?? "", ...vivas(), ...(subtasks?.() ?? [])]);
    for (const key of liveThreads) ids.add(key.slice(key.indexOf("/") + 1));
    return [...ids].filter((id) => id !== "" && !esProvisional(id)).sort();
  };
  const enviarFiltro = () => serviceStream.filterChanged();
  createEffect(on([sessionId, vivas, () => subtasks?.() ?? []], enviarFiltro, { defer: true }));

  const serviceStream = createServiceStream({
    ready: () => deps.serviceListenersReady,
    read: (request) => callEngine<ServicePage>("service_poll", request),
    filter: (sessions) => callEngine("service_filter", { sessions }),
    visibleSessions: tareasQueSeVen,
    applyBatches: applyPushed,
    applyPage: (page, recovered: boolean) => {
      if (page.reset || page.gap || page.resync || page.streams || recovered) window.dispatchEvent(new CustomEvent("harness:service-resync"));
      // Un stream de comando cortado (árbol, git) se relee, pero no es salida en vivo perdida.
      if (page.reset || page.gap || page.resync || page.streams) releerTrasHueco();
      const affectedTurns = vivas().length > 0;
      if (page.reset) {
        threads.flush();
        liveThreads.clear();
        enviarFiltro();
        threads.resetService();
        setPermissions([]);
        if (affectedTurns) setError(t("chat.error.service_restarted"));
        void reconcileActiveTurns();
      }
      // Un hueco del buffer en vivo se sana releyendo lo guardado y conciliando turnos activos.
      if (page.gap && !page.reset && affectedTurns) {
        for (const session of vivas()) releerUna(session);
        void reconcileActiveTurns();
      }
    },
    classifyFailure: (error) => {
      if (asleep(error)) return "sleep";
      const code = claveDe(error);
      if (code === "shell.service.engine_missing") return "missing";
      if (code === "shell.service.managed") return "managed";
      return code === "shell.service.engine_down" ? "down" : "unavailable";
    },
    connectionStatus: (key: string | null) => setConnectionError(key === null ? null : t(key)),
  });
  onMount(serviceStream.start);
  onCleanup(serviceStream.dispose);

  let reconcileSeq = 0;
  let lastAppliedReconcile = 0;

  const arrancando = createStartGuard(pendingStarts);
  /**
   * Los turnos en marcha y de qué tareas consta. La lectura de todas las máquinas falla entera si una está apagada, y
   * entonces ninguna tarea terminaba, tampoco las de esta computadora: se pregunta a cada una por las suyas.
   */
  async function readActive(workspace: string): Promise<{ active: string[]; known: (id: string) => boolean }> {
    try {
      return { active: await callEngine<string[]>("list_active_turns", { workspace }), known: () => true };
    } catch (error) {
      const abierta = sessionId(), groups = new Map<string, { headers: Record<string, string>; ids: string[] }>();
      for (const id of new Set([...vivas(), ...threads.runningActivities(), ...handoff.stopsToVerify(), ...(abierta ? [abierta] : [])])) {
        const headers = { ...windowMachineOptions()?.headers, ...conversationScope(id).route?.headers }, machine = headers["x-danil-machine"];
        if (!machine) continue;
        const group = groups.get(machine);
        if (group) group.ids.push(id);
        else groups.set(machine, { headers, ids: [id] });
      }
      const active: string[] = [], known = new Set<string>();
      await Promise.all([...groups.values()].map(({ headers, ids }) => callEngine<string[]>("list_active_turns", { workspace }, { headers }).then((turns) => {
        active.push(...turns);
        for (const id of ids) known.add(id);
      }, () => {})));
      if (!known.size) throw error;
      return { active, known: (id) => known.has(id) };
    }
  }

  async function reconcileActiveTurns() {
    const workspace = workspaceActivo();
    if (!workspace || isNoMachines()) return;
    const seq = ++reconcileSeq;
    const revision = deps.lifecycleRevision;
    const generation = workspaceContext.generation();
    const presenceSnapshot = handoff.presenceSnapshot();
    try {
      const [{ active, known }, timing] = await Promise.all([
        readActive(workspace),
        callEngine<LiveTurn[]>("list_live_turns").catch(() => []),
      ]);
      if (generation !== workspaceContext.generation() || seq < lastAppliedReconcile) return;
      // Otro turno empezó o cerró mientras se leía: la respuesta no vale, y sin sondeo nadie volvía a preguntar.
      if (revision !== deps.lifecycleRevision) return void reconcileSoon();
      lastAppliedReconcile = seq;
      const enVuelo = timing.filter((turn) => turn.workspace === workspace && active.includes(turn.session));
      setDesdeDeTurno((previous) => ({ ...previous, ...Object.fromEntries(
        enVuelo.map((turn) => [turn.session, turn.started_at]),
      ) }));
      // Una ventana que reabre con un `!` en marcha lo pinta como comando y no
      // como turno del agente; el diario repite después su salida.
      for (const turn of enVuelo) {
        if (turn.shell && !terminales()[turn.session]) {
          ponerTerminal(turn.session, { ...turn.shell, cwd: null, output: "", truncated: false, desde: turn.started_at });
        }
      }
      // El evento efímero no basta al reabrir una ventana.
      const esperandoHijas = new Set(enVuelo.filter((turn) => turn.background).map((turn) => turn.session));
      const conocidas = new Set(enVuelo.filter((turn) => typeof turn.background === "boolean").map((turn) => turn.session));
      setEnFondo((ids) => {
        const siguiente = [...new Set([...ids.filter((id) => !conocidas.has(id) || esperandoHijas.has(id)), ...esperandoHijas])];
        return siguiente.length === ids.length && siguiente.every((id) => ids.includes(id)) ? ids : siguiente;
      });
      const lanzadasAqui = new Set(active.filter((id) => pendingStarts.delete(id)));
      const nuevas = active.filter((id) => !vivas().includes(id));
      const finished = vivas().filter((id) => known(id) && !active.includes(id) && !arrancando(id));
      for (const id of nuevas) void reponerGates(id);
      // Su `started` no llegó: lo que lo abrió (un mensaje que el motor sacó de la cola) está en disco y no en el hilo.
      for (const id of nuevas) if (!lanzadasAqui.has(id) && threads.rows()[id]) releerUna(id);
      // Detenido aquí y ya no corre: su `done` se perdió, y sin él Detener no termina nunca.
      const abierta = sessionId();
      if (abierta && known(abierta) && !active.includes(abierta) && !vivas().includes(abierta) && !pendingStarts.has(abierta) && !settlingTurns().includes(abierta)
        && handoff.view(conversationScope(abierta)).stopping) finished.push(abierta);
      // Pintada en marcha y sin nadie que la tenga viva (se cambió de workspace a mitad del envío o del turno): su reloj no paraba nunca.
      const orphaned = threads.runningActivities().filter((id) => id && !esProvisional(id) && known(id) && !active.includes(id) && !vivas().includes(id)
        && !pendingStarts.has(id) && !settlingTurns().includes(id));
      batch(() => {
        for (const id of orphaned) threads.finishActivity(id);
        for (const id of active) {
          if (settlingTurns().includes(id)) continue;
          handoff.observe({ kind: "started", scope: conversationScope(id) });
          if (!handoff.view(conversationScope(id)).stopping) marcarViva(id, undefined, true);
        }
        for (const id of finished) { pendingStarts.delete(id); void settleTurn(id); }
        handoff.presenceApplied(presenceSnapshot, known);
      });
    } catch {
      // Un IPC fallido no demuestra que el turno haya terminado.
    }
  }

  // Con el índice de estado ligero del motor, los turnos vivos se reconcilian por
  // eventos (`session`, una copia de otra máquina, un hueco); sin él, cada 5 s.
  const turnosPorEventos = () => eventDrivenTurns(machines());
  let reconcileTimer: ReturnType<typeof setTimeout> | undefined;
  let lastReconcile = 0;
  /** Una tanda de eventos reconcilia una vez, como mucho cada 2 s. */
  function reconcileSoon() {
    if (!turnosPorEventos() || reconcileTimer) return;
    reconcileTimer = setTimeout(() => {
      reconcileTimer = undefined;
      lastReconcile = Date.now();
      void reconcileActiveTurns();
    }, Math.max(300, 2_000 - (Date.now() - lastReconcile)));
  }
  onCleanup(() => clearTimeout(reconcileTimer));
  const hayVivas = createMemo(() => vivas().length > 0);
  createEffect(() => {
    const verifyingStop = handoff.hasPendingStopVerification();
    const porEventos = !verifyingStop && turnosPorEventos();
    if (porEventos && !hayVivas()) return;
    // Una pestaña oculta no sondea: al volver se reconcilia una vez (`alHacerseVisible`).
    const timer = setInterval(() => { if (tabVisible()) void reconcileActiveTurns(); }, verifyingStop ? 1000 : porEventos ? LIVE_CHECK_MS : 5000);
    onCleanup(() => clearInterval(timer));
  });

  onMount(() => {
    // `focus` y `visibilitychange` llegan juntos al volver a la pestaña: una sola ráfaga cada `RETURN_COOLDOWN_MS`.
    const puedeVolver = createCooldown(RETURN_COOLDOWN_MS);
    const puedeRefrescarAgentes = createCooldown(RETURN_COOLDOWN_MS);
    const puedeReleer = createCooldown(REREAD_COOLDOWN_MS);
    const alVolver = () => { if (puedeVolver()) void reconcileActiveTurns(); };
    // Una ráfaga de `harness:service-resync` (hueco, reinicio, rebote del relé) relee el material una vez y,
    // si llegó otra durante la lectura, una más al terminar: no una por aviso.
    const releerMaterial = coalesce(recargarMaterial);
    const resync = () => { reconcileSoon(); void releerMaterial(); };
    const refrescarAgentes = () => {
      if (!puedeRefrescarAgentes()) return;
      // Al volver a la ventana (o a la pestaña) se releen los agentes: pueden
      // haberse escrito o editado archivos en `.agents/` por fuera de la app.
      window.dispatchEvent(new CustomEvent("harness:encargados"));
      window.dispatchEvent(new CustomEvent("harness:profiles"));
    };
    const alEnfocar = () => { alVolver(); if (puedeReleer()) releerAlVolver(); refrescarAgentes(); };
    const alHacerseVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Con el índice ligero y sin verificar un stop, los eventos bastan: no hay sondeo que reponer.
      if (!turnosPorEventos() || handoff.hasPendingStopVerification()) alVolver();
      if (puedeReleer()) releerAlVolver();
      refrescarAgentes();
    };
    window.addEventListener("focus", alEnfocar);
    window.addEventListener("harness:service-resync", resync);
    document.addEventListener("visibilitychange", alHacerseVisible);
    onCleanup(() => {
      window.removeEventListener("harness:service-resync", resync);
      window.removeEventListener("focus", alEnfocar);
      document.removeEventListener("visibilitychange", alHacerseVisible);
    });
  });
  createEffect(on(workspaceActivo, () => void reconcileActiveTurns()));

  // Los tres oyentes de Rust. Los nombres van como cadena literal:
  // `scripts/guards/bridge.mjs` comprueba que alguien emita lo que la interfaz
  // escucha, y es lo único que sabe leer; una constante lo deja ciego sin
  // fallar. Se suscriben una vez: las funciones de respuesta leen
  // `sessionId()` y las demás señales al recibir cada evento, y copiar sus
  // valores al montar las dejaría trabajando con la sesión anterior.

  // Las capas nativas son hijas de la ventana, no del documento: una recarga
  // del webview —HMR en desarrollo, o un proceso de contenido que se cae y
  // vuelve— las dejaría flotando sobre la interfaz sin pestaña que las
  // cierre. Aquí es el primer instante en que se sabe que el documento es
  // nuevo. Ver `sites::site_sweep`.
  onMount(() => void callEngine("site_sweep").catch(() => {}));
  return { enviarFiltro, reconcileActiveTurns, reconcileSoon, releerUna, serviceStream };
}
