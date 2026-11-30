import { createEffect, createMemo, createSignal, mapArray, onCleanup } from "solid-js";
import { watchRoster } from "../../../ui/src/lib/handlerRoster.ts";
import { callShellEngine } from "../../../session/src/shell-queries.ts";
import type { AgentProfile, HandlerList, HandlerStatus } from "../../../ui/src/lib/model";
import { watchHandlerStatuses } from "../../../features/projects/src/queries/handlerPresence";
import { notifyProfiles, watchProfiles } from "../../../features/projects/src/queries/profiles";
import { agentOptions } from "../../../ui/src/lib/sidebarView";
import { displayWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { resolveAccountGroup } from "../../../features/settings/src/model/account-plan.ts";
import { agentEntryKey, agentOrigin, agentProject, agentShadowedBy, resolveAgentsInContext, winnersIn, type LeveledAgent, type PackagesScope } from "../../../features/settings/src/agent-packages.ts";
import { createAgentPackages } from "../../../features/settings/src/queries/agent-packages-store.ts";
import { type DockAgent } from "./dockLayout";
import { sessionRailState } from "./session-groups";
import type { SidebarFilterProps } from "./SidebarFilter";
import type { SidebarProps } from "./sidebar-rows";
import type { TareasDelRiel } from "./sidebar-groups";

/** Cada cuánto se vuelven a pedir los agentes con la ventana a la vista. */
const RELECTURA_DE_AGENTES_MS = 10_000;

/** Los agentes del dock y el filtro del riel que la franja personaliza. */
export function createDockDelRiel(props: SidebarProps, tareas: TareasDelRiel) {
  const { carpetaDe, nombreDe, todas, vistaEfectiva, cambiarVista, carpetasDelFiltro, variasMaquinas } = tareas;
  /**
   * La carpeta activa es el contexto de «Tus agentes» (Alejandro, 2026-11-30): con un proyecto abierto,
   * sus agentes (repo e instalación de proyecto) más los del workspace; sin proyecto, solo los del workspace.
   */
  const carpetaActual = () => (props.current ? carpetaDe(props.current) : props.proyectoAbierto ?? props.carpetaDelBorrador) || null;
  const carpetasConTareas = createMemo(() => {
    const sources = new Set<string>(["\n"]);
    for (const project of props.projects) sources.add(`${project.id}\n`);
    for (const { project, row } of todas()) {
      sources.add(`${project}\n${row.machine ?? ""}`);
      sources.add(`\n${row.machine ?? ""}`);
    }
    return [...sources];
  }, [], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  const [altas, setAltas] = createSignal(0);
  // Hasta la primera respuesta del motor, un dock vacío es «cargando», no «sin agentes».
  // Listo es que TODAS las carpetas ya tienen su lista a la vista. Lo decide el
  // propio recurso y no un aviso dentro de la carga: ese llegaba un instante
  // antes que la lista, y el dock decía «sin agentes» con los agentes en camino.
  // Sin plazo: `invoke` espera al motor, y una carpeta que falla resuelve igual.
  const rosterListo = () => {
    const carpetas = porCarpeta();
    return carpetas.every((c) => c.roster.ready());
  };
  const alCrearAgente = () => setAltas((n) => n + 1);
  window.addEventListener("harness:encargados", alCrearAgente);
  onCleanup(() => window.removeEventListener("harness:encargados", alCrearAgente));
  // Un agente escrito a mano en `.agents/agents/` (o traído con un `git pull`)
  // no avisa a la ventana: con ella a la vista, la lista se vuelve a pedir sola.
  const relectura = setInterval(() => {
    if (document.visibilityState === "visible") alCrearAgente();
  }, RELECTURA_DE_AGENTES_MS);
  onCleanup(() => clearInterval(relectura));
  const porCarpeta = createMemo(mapArray(carpetasConTareas, (clave) => {
    const [project, machine] = clave.split("\n");
    const roster = watchRoster(
      machine ? `${project}@${machine}` : project,
      async () => {
        const { agents } = await callShellEngine<HandlerList>("list_agents", { project }, machine ? { headers: { "x-terminus-machine": machine } } : undefined);
        return project ? agents : agents.filter((agent) => agent.own_scope?.kind === "workspace");
      },
      altas,
    );
    return {
      project,
      roster,
      estados: watchHandlerStatuses(project),
      perfiles: watchProfiles(project),
    };
  }));
  // Los agentes del repo `.agents/` del workspace en la cuenta: la lista no depende de que la
  // máquina ya haya sincronizado (`workspace_agents_sync_v1`). Un paquete solo los instaló.
  const alcance = createMemo<PackagesScope | null>(() => {
    const rail = sessionRailState();
    const workspace = props.workspace;
    if (!rail || !workspace) return null;
    const grupo = resolveAccountGroup(rail.groups(), { workspace, context: displayWorkspaceContext() });
    if (!grupo) return null;
    return { context: grupo.context_id, workspace, role: null, send: (context, method, path, body, key) => rail.sessions.send(context, method, path, body, key) };
  }, null, { equals: (a, b) => a?.context === b?.context && a?.workspace === b?.workspace });
  const cuenta = createAgentPackages(alcance);
  // El estado de la cuenta es el mismo que el de Configuración (`acquireAgentPackages`): instalar allí
  // ya lo relee aquí. La relectura de 10 s es solo del motor.
  const RANGO: Record<HandlerStatus, number> = { working: 2, awake: 1, asleep: 0 };
  /**
   * Lo que lista cada carpeta, una entrada por (nivel, carpeta, nombre), y cuáles ganan en el contexto de esa
   * carpeta (`winnersIn`): el estado y las tareas en vivo que la carpeta da por nombre son de la que gana ahí.
   */
  const listadoPorCarpeta = createMemo(() => porCarpeta().map((c) => {
    const entradas = c.roster().map((a): LeveledAgent<typeof a> => {
      const origin = agentOrigin(a);
      return { name: a.name, origin, shadowedBy: agentShadowedBy(a), package: a.package ?? null, project: agentProject(a, c.project || null), item: a };
    });
    return { c, entradas, ganan: winnersIn(entradas, c.project || null) };
  }));
  /**
   * Todas las carpetas juntas: uno del workspace es el mismo en todas (su estado suma las carpetas donde gana),
   * uno de repo o de proyecto es de su carpeta. Luego `resolveAgentsInContext` decide qué se ve en el contexto
   * de la carpeta activa, con su precedencia.
   */
  const resueltos = createMemo(() => {
    const juntos = new Map<string, LeveledAgent<DockAgent>>();
    for (const { c, entradas, ganan } of listadoPorCarpeta()) {
      const estados = new Map(c.estados().map((r) => [r.name, r] as const));
      for (const entrada of entradas) {
        const a = entrada.item;
        const clave = agentEntryKey(entrada.origin, entrada.name, entrada.project);
        const fila = ganan.has(clave) ? estados.get(a.name) : undefined;
        const antes = juntos.get(clave)?.item;
        const status = fila?.status;
        const item: DockAgent = {
          name: a.name,
          origin: entrada.origin,
          description: a.description?.trim() || antes?.description,
          status: !antes?.status || (status && RANGO[status] > RANGO[antes.status]) ? status ?? antes?.status : antes.status,
          liveTasks: (antes?.liveTasks ?? 0) + (fila?.live_tasks ?? 0),
          minutesSinceLastTurn: fila?.minutes_since_last_turn ?? antes?.minutesSinceLastTurn ?? null,
          package: a.package ?? antes?.package ?? null,
          icon: (ganan.has(clave) ? c.perfiles()[a.name]?.icon : undefined) ?? antes?.icon ?? null,
        };
        juntos.set(clave, { ...entrada, shadowedBy: entrada.shadowedBy ?? juntos.get(clave)?.shadowedBy ?? null, package: item.package ?? null, item });
      }
    }
    const vista = cuenta.view();
    return resolveAgentsInContext([...juntos.values()], vista?.kind === "ready" ? vista.agents : [], { project: carpetaActual() });
  });
  const agentesDelDock = createMemo<DockAgent[]>(() => resueltos().map((entry): DockAgent => ({
    ...(entry.item ?? { name: entry.name, status: "asleep", liveTasks: 0, minutesSinceLastTurn: null }),
    origin: entry.origin,
    package: entry.package,
    pendingSync: entry.pendingSync,
    alsoIn: entry.alsoIn,
  })));
  // Un agente que llegó por su cuenta —el paquete Business, un `git pull`— trae
  // su nombre visible y su cara en el perfil. La lista se relee sola cada 10 s,
  // los perfiles no: sin esto se pintaba con la cara de omisión hasta recargar.
  let nombresConocidos: string | null = null;
  createEffect(() => {
    const nombres = agentesDelDock().map((a) => a.name).sort().join("\n");
    if (nombresConocidos !== null && nombres !== nombresConocidos) notifyProfiles();
    nombresConocidos = nombres;
  });
  const perfilDe = (name: string): AgentProfile | undefined => {
    for (const c of porCarpeta()) {
      const perfil = c.perfiles()[name];
      if (perfil) return perfil;
    }
    return undefined;
  };
  /**
   * Carpetas donde hablar con el agente que se ve lanza ese mismo agente, en el orden del riel: las que lo
   * listan y donde gana. El `ventas` del workspace no se lanza en A si A trae el suyo en el repo.
   */
  const carpetasDelAgente = (name: string) => {
    const orden = (id: string) => { const i = props.projects.findIndex((p) => p.id === id); return i === -1 ? props.projects.length : i; };
    const visto = resueltos().find((entry) => entry.name === name);
    const clave = visto ? agentEntryKey(visto.origin, visto.name, visto.project) : null;
    return listadoPorCarpeta()
      .filter(({ ganan }) => clave !== null && ganan.has(clave))
      .map(({ c }) => c.project)
      .filter((id, i, ids) => ids.indexOf(id) === i)
      .map((id) => ({ id, name: nombreDe(id) ?? id }))
      .sort((a, b) => orden(a.id) - orden(b.id));
  };
  /** El ícono del agente con ese nombre que se ve en el contexto actual (el que ganó en su carpeta). */
  const iconoDe = (name: string) => agentesDelDock().find((a) => a.name === name)?.icon ?? null;
  const agentesDelFiltro = createMemo(() =>
    agentOptions(agentesDelDock().map((a) => a.name), todas().map((x) => x.row))
      .map((a) => ({ ...a, icon: iconoDe(a.name) })));
  const filtro: SidebarFilterProps = {
    get view() { return vistaEfectiva(); },
    onChange: cambiarVista,
    get folders() { return carpetasDelFiltro(); },
    get agents() { return agentesDelFiltro(); },
    get machines() { return variasMaquinas(); },
  };

  return { carpetaActual, agentesDelDock, carpetasDelAgente, rosterListo, perfilDe, iconoDe, filtro };
}
