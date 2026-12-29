import { ATTACHMENT_DOCUMENTS_FEATURE } from "../../../../engine-client/src/index.ts";
import { createEffect, createMemo, createSignal, onCleanup, untrack, type Accessor, type Setter } from "solid-js";
import { callEngine } from "../../../../engine-client/src/client.ts";
import { windowMachineOptions } from "../../../../host/src/machine.ts";
import { sessionRefresh } from "../../../../session/src/sessionRefresh.ts";
import { withRemoteLaunchers, type RemoteScope } from "../../../../ui/src/lib/tasks/remote.ts";
import { mayHaveImageThumbnail } from "../../../../ui/src/lib/attachment-mime.ts";
import type { Machine } from "../model.ts";
import { clave, threadPreview, type ActiveViewStore, type Author, type Msg, type OptimisticHistoryState, type Preview, type Session } from "../../../../ui/src/lib/project-block-types.ts";
import type { AttentionStore, WorkspaceStore } from "../screens/workspace-session.ts";
import type { ClonEnCurso } from "../screens/AddWorkdir.tsx";
import type { SessionRow } from "../screens/Sessions.tsx";

const questionsCache = new WeakMap<readonly Msg[], boolean>();
function hasCachedQuestions(messages: readonly Msg[]): boolean {
  const hit = questionsCache.get(messages);
  if (hit !== undefined) return hit;
  const result = messages.some((m) => !!m.turno && !!m.preguntas?.length);
  questionsCache.set(messages, result);
  return result;
}

export type CloneFolderDeps = { activeView: ActiveViewStore; attention: AttentionStore; avisarDeLosArboles: (session: string) => void; claveDelHilo: () => string; colaSuelta: Accessor<Readonly<Record<string, Msg[]>>>; deLaTarea: (id: string | null | undefined) => { headers: { "x-danil-machine": string } } | undefined; draftOptions: () => { headers: { "x-danil-machine": string } } | undefined; esperandoFila: Set<string>; grupos: Accessor<string[]>; hiloAbierto: Accessor<OptimisticHistoryState & { base: Msg[]; vivo: Msg[]; guardados?: ReadonlySet<string> }>; hilos: Accessor<Record<string, OptimisticHistoryState & { base: Msg[]; vivo: Msg[]; guardados?: ReadonlySet<string> }>>; leerTarea: (project: string, id: string, before?: number | null | undefined) => Promise<Session>; loadResult: (id: string, session: Session, clear: boolean, generation: number) => void; machines: Accessor<Machine[]>; msgs: Accessor<Msg[]>; naciendo: Accessor<{ project: string; row: SessionRow }[]>; pedidas: Map<string, Set<string>>; project: Accessor<string>; remoteChildScope: () => RemoteScope; retoques: Accessor<Record<string, { cambio: Partial<SessionRow>; n: number }>>; sesiones: Accessor<Record<string, SessionRow[]>>; sesionesAbiertas: Accessor<string[]>; sessionId: Accessor<string | null>; setSesiones: Setter<Record<string, SessionRow[]>>; unconfirmedOpen: (rows: unknown) => readonly string[]; vivas: Accessor<string[]>; workspaceActivo: Accessor<string | null>; workspaceContext: WorkspaceStore; };

export function createCloneFolder(deps: CloneFolderDeps) {
  const { activeView, attention, avisarDeLosArboles, claveDelHilo, colaSuelta, deLaTarea, draftOptions, esperandoFila, grupos, hiloAbierto, hilos, leerTarea, loadResult, machines, msgs, naciendo, pedidas, project, remoteChildScope, retoques, sesiones, sesionesAbiertas, sessionId, setSesiones, unconfirmedOpen, vivas, workspaceActivo, workspaceContext } = deps;
  /** El clon en vuelo, que el riel enseña mientras no hay proyecto que listar. */
  const [clonEnCurso, setClonEnCurso] = createSignal<ClonEnCurso | null>(null);
  // Cerrar la configuración es el único momento en que las cuentas pudieron
  // cambiar sin que el resto de la app se entere.
  const [cuentasTocadas, setCuentasTocadas] = createSignal(0);

  // Los oyentes se montan una vez y leen las señales al recibir cada evento:
  // guardar fuera el valor de `sessionId()` o `agents()` los dejaría
  // trabajando con el estado del montaje. `firmas` es una variable y no una
  // señal: nada pinta sus valores, solo los consultan las funciones de respuesta.

  // Con qué se firma lo que llega de cada tarea, por sesión: con una sola
  // firma, arrancar un segundo turno pisa la del primero, y al volver a la
  // primera su texto sale con el autor del otro agente. La clave `""` es la
  // del turno sin sesión en disco; se muda a su id en cuanto Rust lo
  // devuelve.
  const firmas: Record<string, Author | null> = {};
  // Con qué modelo se lanzó el turno en vivo, con las mismas claves que
  // `firmas`: la fila del mensaje lo enseña hasta que el cierre guarde el observado.
  const modelosEnVivo: Record<string, string | null> = {};

  // Hay una pregunta del agente que nadie contestó. Se deriva de la
  // transcripción, no se guarda: una marca de "pendiente" aparte sería un
  // segundo estado capaz de contradecir a los turnos, dejando seguir el
  // trabajo sin el dato que el agente pidió. Mismo criterio que
  // `sin_contestar` en `workspace/sessions.rs`.
  const hasQuestions = hasCachedQuestions;
  const preguntasPendientes = (messages: readonly Msg[]) => {
    if (!hasQuestions(messages)) return false;
    const contestadas = new Set<string>();
    for (const m of messages) {
      for (const r of m.respuestas ?? []) contestadas.add(clave(r.turn, r.question));
    }
    return messages.some(
      (m) =>
        !!m.turno &&
        (m.preguntas ?? []).some((p) => !contestadas.has(clave(m.turno!, p.id))),
    );
  };
  // Con la ventana lejos del final, lo que espera es lo de la última cola leída, no lo que se ve.
  const esperando = createMemo(() => {
    const cola = colaSuelta()[claveDelHilo()];
    if (!cola) return preguntasPendientes(msgs());
    const vivo = hiloAbierto()?.vivo ?? [];
    if (!hasQuestions(cola) && !hasQuestions(vivo)) return false;
    return preguntasPendientes([...cola, ...vivo]);
  });
  /**
   * Qué tareas tienen una pregunta sin contestar, para la tira. De la abierta
   * manda lo derivado de su conversación —es más fresco que el historial, que
   * se relee al cerrar el turno—; de las demás, lo que dice su fila.
   */
  const preguntadas = createMemo(() => {
    const abierta = sessionId();
    const otras = Object.values(sesiones())
      .flat()
      .filter((r) => r.esperando && r.id !== abierta)
      .map((r) => r.id);
    const ids = new Set(otras);
    for (const [id, hilo] of Object.entries(hilos())) {
      if ((hasQuestions(hilo.base) || hasQuestions(hilo.vivo)) && preguntasPendientes([...hilo.base, ...hilo.vivo])) ids.add(id);
    }
    if (abierta && esperando()) ids.add(abierta);
    return [...ids].sort();
  }, undefined, { equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]) });

  // Vista previa en vivo por sesión: el riel solo la enseña en hover/búsqueda; acotar sus
  // actualizaciones a ~500 ms evita recomputar todo el riel en cada delta o ráfaga de herramientas.
  const PREVIEW_THROTTLE_MS = 500;
  const computeLivePreviews = (all: Record<string, OptimisticHistoryState & { base: Msg[]; vivo: Msg[]; guardados?: ReadonlySet<string> }>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [id, hilo] of Object.entries(all)) {
      if (!hilo.vivo.length) continue;
      const preview = threadPreview(hilo.vivo);
      if (preview) out[id] = preview;
    }
    return out;
  };
  const samePreviewMap = (a: Record<string, string>, b: Record<string, string>) => {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length && keysA.every((k) => a[k] === b[k]);
  };
  const [livePreviews, setLivePreviews] = createSignal<Record<string, string>>({}, { equals: samePreviewMap });
  let lastPreviewAt = 0;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const publishPreviews = () => {
    previewTimer = undefined;
    lastPreviewAt = Date.now();
    setLivePreviews(computeLivePreviews(untrack(hilos)));
  };
  createEffect(() => {
    const all = hilos();
    const prev = untrack(livePreviews);
    const anyCleared = Object.keys(prev).some((id) => !(all[id]?.vivo.length));
    const throttleWait = PREVIEW_THROTTLE_MS - (Date.now() - lastPreviewAt);
    const wait = anyCleared ? 0 : throttleWait;
    if (wait <= 0) {
      if (previewTimer !== undefined) {
        clearTimeout(previewTimer);
        previewTimer = undefined;
      }
      lastPreviewAt = Date.now();
      setLivePreviews(computeLivePreviews(all));
      return;
    }
    if (previewTimer === undefined) {
      previewTimer = setTimeout(publishPreviews, wait);
    }
  });
  onCleanup(() => {
    if (previewTimer !== undefined) clearTimeout(previewTimer);
  });

  const sesionesConEstado = createMemo<Record<string, SessionRow[]>>(() => {
    const pending = new Set(preguntadas());
    const unseen = attention.unseen(workspaceActivo());
    const listas = sesiones();
    const nuevas = naciendo();
    const previews = livePreviews();
    const proyectos = new Set([...Object.keys(listas), ...nuevas.map((n) => n.project)]);
    // Una hija remota cuelga de su coordinador como una delegada más (`remote_parent`),
    // si está en alguna carpeta; si no, sale suelta con su marca.
    const remotas = remoteChildScope();
    const conocidas = new Set([...Object.values(listas).flat(), ...nuevas.map((n) => n.row)].map((row) => row.id));
    const cambios = retoques();
    return Object.fromEntries([...proyectos].map((project) => {
      const rows = withRemoteLaunchers(listas[project] ?? [], remotas, conocidas);
      // Delante: `list_live_sessions` ordena por cuándo nacieron, y estas acaban de
      // nacer. La misma fila dos veces mientras el refresco llega se evita
      // mirando lo que ya trajo el disco.
      const enDisco = new Set(rows.map((row) => row.id));
      const propias = nuevas
        .filter((n) => n.project === project && !enDisco.has(n.row.id))
        .map((n) => n.row);
      return [project, [...propias, ...rows.map(leida => {
        const retoque = cambios[leida.id];
        const row = retoque ? { ...leida, ...retoque.cambio } : leida;
        const preview = previews[row.id] ?? row.last_message;
        const sinVer = unseen.has(row.id);
        return row.esperando === pending.has(row.id) && preview === row.last_message && !!row.sin_ver === sinVer ? row : {
          ...row, esperando: pending.has(row.id), last_message: preview, sin_ver: sinVer,
        };
      })]];
    }));
  });

  const [retryingFolders, setRetryingFolders] = createSignal(0);
  const sessionLists = sessionRefresh<SessionRow>({
    read: async (project) => {
      const open = sesionesAbiertas();
      const rows = await callEngine<SessionRow[]>("list_live_sessions", { project, open });
      // La pestaña que su máquina no confirmó no cuenta como pedida: no se cierra ni se pide en bucle.
      const sinConfirmar = new Set(unconfirmedOpen(rows));
      const confirmadas = open.filter((id) => !sinConfirmar.has(id));
      pedidas.set(project, new Set(confirmadas));
      for (const id of confirmadas) esperandoFila.delete(id);
      return rows;
    },
    apply: (update) => setSesiones(update),
    projects: () => grupos(),
    key: (row) => row.id,
    onPendingChange: setRetryingFolders,
    // Una mutación del CLI avisa dos veces seguidas, y varios agentes a la vez, una ráfaga.
    gather: 200,
    // Junta las carpetas rápidas de una oleada inicial en un solo pintado sin bloquearse por una lenta.
    coalesce: 250,
  });
  onCleanup(() => sessionLists.reset());
  function refreshSessions(proyectos: string[]) {
    return sessionLists.refresh(proyectos);
  }
  /**
   * Qué carpetas relee un aviso sobre `session`: la suya y la de su padre, que
   * pinta el estado de sus hijas. Una tarea que el riel todavía no conoce (la
   * creó otra ventana u otra máquina) puede estar en cualquiera: todas.
   */
  function carpetasDeTarea(session: string, project?: string | null): string[] {
    const listas = sesiones();
    const buscar = (id: string) => Object.keys(listas).find((p) => listas[p].some((r) => r.id === id));
    const suya = project ?? buscar(session);
    if (suya === undefined) return grupos();
    const fila = listas[suya]?.find((r) => r.id === session);
    const delPadre = fila?.parent ? buscar(fila.parent) : undefined;
    return [...new Set([suya, ...(delPadre === undefined ? [] : [delPadre])])];
  }
  /** La relectura que pide un evento del servicio; la de un gesto de la persona va sin espera. */
  function refreshSessionsOnEvent(proyectos: string[]) {
    return sessionLists.gathered(proyectos);
  }
  // Un hueco del stream o un motor nuevo se lleva los eventos `session` de en medio: se
  // relee lo que habrían refrescado. Las tareas vivas las reconcilia `reconcileActiveTurns`.
  function releerTrasHueco() {
    const generation = workspaceContext.generation();
    void refreshSessionsOnEvent(grupos());
    for (const entry of activeView.recentTasks()) avisarDeLosArboles(entry.id);
    const abierta = sessionId();
    if (!abierta || vivas().includes(abierta)) return;
    avisarDeLosArboles(abierta);
    void leerTarea(project(), abierta)
      .then((s) => loadResult(abierta, s, true, generation))
      .catch(() => {});
  }

  // La miniatura de un adjunto del mensaje, o `null` si no hay que enseñar
  // una: null no es un fallo, y no se distingue del error. Un PDF, un `.docx`
  // o una imagen que no cabe se pintan igual —con su tarjeta—, y quien llama
  // no decide con la diferencia. Lo que sí sería un fallo es tumbar la
  // transcripción por un archivo que ya no está. Resuelve contra la tarea
  // abierta: de esa son los mensajes que `Chat` está pintando.
  async function previewDeAdjunto(rel: string): Promise<Preview | null> {
    try {
  // Un adjunto se guarda por su ruta del sistema. Los turnos anteriores a
  // v0.1.23 guardaron una relativa `entradas/…`, y esas van por
  // `attachment_preview`, que resuelve la ruta él para no ser un lector de
  // archivos abierto a la ventana.
      const esDeLaTarea = rel.startsWith("entradas/");
      const id = sessionId();
      if (esDeLaTarea && !id) return null;
      return esDeLaTarea
        ? await callEngine<Preview>("attachment_preview", {
            project: project(),
            id,
            rel,
          }, deLaTarea(id))
        : await previewOn(rel, id);
    } catch {
      return null;
    }
  }

  async function miniaturaDeAdjunto(rel: string): Promise<string | null> {
    if (!mayHaveImageThumbnail(rel)) return null;
    return (await previewDeAdjunto(rel))?.data_url ?? null;
  }

  // Lo que se mandó a una tarea de otra máquina vive allá; lo que todavía no
  // salió (el globo mientras se manda) sigue en la de la ventana.
  async function previewOn(path: string, id: string | null): Promise<Preview> {
    const there = id ? deLaTarea(id) : draftOptions(), here = windowMachineOptions();
    if (!there) return callEngine<Preview>("preview_file", { path, rel: path }, here);
    try {
      return await callEngine<Preview>("preview_file", { path, rel: path }, there);
    } catch {
      return callEngine<Preview>("preview_file", { path, rel: path }, here);
    }
  }

  /** Si la máquina de esas opciones anuncia la extensión de documentos. */
  function documentosEn(options: { headers: Record<string, string> } | undefined): boolean {
    const machine = options?.headers["x-danil-machine"];
    const fila = machines().find((m) => (machine ? m.id === machine : m.local));
    return fila?.features?.includes(ATTACHMENT_DOCUMENTS_FEATURE) === true;
  }

  /** Las opciones de la conversación abierta o del borrador, como en `pegarImagen`. */
  function opcionesDeAdjunto() {
    const abierta = sessionId();
    return abierta ? deLaTarea(abierta) : draftOptions();
  }
  const sessionsRetrying = () => retryingFolders() > 0;
  return { clonEnCurso, setClonEnCurso, cuentasTocadas, setCuentasTocadas, firmas, modelosEnVivo, esperando, preguntadas, sesionesConEstado, sessionLists, refreshSessions, sessionsRetrying, carpetasDeTarea, refreshSessionsOnEvent, releerTrasHueco, previewDeAdjunto, miniaturaDeAdjunto, documentosEn, opcionesDeAdjunto, };
}
