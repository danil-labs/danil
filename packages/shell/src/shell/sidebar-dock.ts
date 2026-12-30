import { sameAgent } from "../../../ui/src/lib/tasks/index";
import { createEffect, createMemo, createSignal, mapArray, onCleanup } from "solid-js";
import { machines } from "../../../features/machines/src/queries/store";
import { watchHandlerStatuses } from "../../../features/projects/src/queries/handlerPresence";
import { notifyProfiles, watchProfiles } from "../../../features/projects/src/queries/profiles";
import { agentEntryKey, agentOrigin, agentProject, agentShadowedBy, declaredIcon, type LeveledAgent, packageAgentLabelKey, resolveAgentsInContext, winnersIn } from "../../../features/settings/src/agent-packages.ts";
import { capabilities } from "../../../host/src/platform";
import { callShellEngine } from "../../../session/src/shell-queries.ts";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../session/src/workspace-context.ts";
import { watchRoster } from "../../../ui/src/lib/handlerRoster.ts";
import { t } from "../../../ui/src/lib/i18n";
import { startVisibleInterval } from "../../../ui/src/lib/sharedClock";
import { carpetaFaltanteEnDisco, type HandlerList, type HandlerStatus } from "../../../ui/src/lib/model";
import { type DockAgent } from "./dockLayout";
import { createRosterRefreshKey, nextRound } from "./dock-refresh";
import { watchInboxAgents } from "./inbox-agents-feed";
import type { SidebarFilterProps } from "./SidebarFilter";
import { resolveActivePlatformContext } from "./session-groups";
import type { TareasDelRiel } from "./sidebar-groups";
import type { SidebarProps } from "./sidebar-rows";
import { createWorkspaceAgentsCatalog } from "./workspace-agents-catalog";
import { agentsReadKey, sharedRead } from "../../../engine-client/src/shared-read.ts";

/** Cada cuánto se vuelven a pedir los agentes con la ventana a la vista. */
const RELECTURA_DE_AGENTES_MS = 10_000;

/** Los agentes del dock y el filtro del riel que la franja personaliza. */
export function createDockDelRiel(props: SidebarProps, tareas: TareasDelRiel) {
  const { carpetaDe, nombreDe, todas, vistaEfectiva, cambiarVista, variasMaquinas } = tareas;
  const carpetasFaltantes = createMemo(() => {
    const ids = new Set<string>();
    for (const project of props.projects) {
      if (carpetaFaltanteEnDisco(project)) ids.add(project.id);
    }
    return ids;
  });
  /**
   * La carpeta activa es el contexto de «Tus agentes» (Alejandro, 2026-11-30): con un proyecto abierto,
   * sus agentes (repo e instalación de proyecto) más los del workspace; sin proyecto (o si la carpeta ya
   * no existe en disco), solo los del workspace.
   */
  const carpetaActual = createMemo(() => {
    const id = (props.current ? carpetaDe(props.current) : props.proyectoAbierto ?? props.carpetaDelBorrador) || null;
    return id && !carpetasFaltantes().has(id) ? id : null;
  });
  const carpetasConTareas = createMemo(() => {
    const faltantes = carpetasFaltantes();
    const list = machines();
    const defaultMachine = list.find((m) => m.local)?.id ?? (!capabilities().nativeWindow && list.length === 1 ? list[0].id : null);
    const sources = new Set<string>(["\n"]);
    for (const project of props.projects) {
      if (!faltantes.has(project.id)) sources.add(`${project.id}\n`);
    }
    for (const { project, row } of todas()) {
      const machine = row.machine && row.machine !== defaultMachine ? row.machine : "";
      if (project && !faltantes.has(project)) sources.add(`${project}\n${machine}`);
      sources.add(`\n${machine}`);
    }
    return [...sources];
  }, [], { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  const [altas, setAltas] = createSignal(0);
  const alCrearAgente = () => setAltas((n) => n + 1);
  window.addEventListener("harness:encargados", alCrearAgente);
  onCleanup(() => window.removeEventListener("harness:encargados", alCrearAgente));

  const [inboxRefresh, setInboxRefresh] = createSignal(0);
  const refreshInboxAgents = () => setInboxRefresh((n) => n + 1);
  if (typeof window !== "undefined") {
    window.addEventListener("danil:inbox-agents-changed", refreshInboxAgents);
    onCleanup(() => window.removeEventListener("danil:inbox-agents-changed", refreshInboxAgents));
  }
  const platformCtx = () =>
    resolveActivePlatformContext(
      props.workspace ?? null,
      activeWorkspaceContext() ?? displayWorkspaceContext(),
    );
  const inboxAgents = watchInboxAgents(platformCtx, inboxRefresh, (options) =>
    import("../../../platform-client/src/messaging-proxy.ts").then((m) => m.listInboxAgents(options)),
  );
  // Un agente escrito a mano en `.agents/agents/` (o traído con un `git pull`)
  // no avisa a la ventana: con ella a la vista, la lista se vuelve a pedir sola.
  // Solo la carpeta activa se relee sola; las demás, por eventos (`harness:encargados`) o al abrirse.
  const [rondas, setRondas] = createSignal(0);
  const stopRelectura = startVisibleInterval(() => {
    setRondas((n) => nextRound(n, document));
  }, RELECTURA_DE_AGENTES_MS);
  onCleanup(stopRelectura);
  const porCarpeta = createMemo(mapArray(carpetasConTareas, (clave) => {
    const [project, machine] = clave.split("\n");
    const refreshKey = createRosterRefreshKey(altas, rondas, () => (project || null) === carpetaActual());
    const roster = watchRoster(
      machine ? `${project}@${machine}` : project,
      async () => {
        const { agents } = await sharedRead(agentsReadKey(project, machine || null), () => callShellEngine<HandlerList>("list_agents", { project }, machine ? { headers: { "x-danil-machine": machine } } : undefined));
        return project ? agents : agents.filter((agent) => agent.own_scope?.kind === "workspace");
      },
      refreshKey,
    );
    return {
      project,
      roster,
      estados: watchHandlerStatuses(project),
      perfiles: watchProfiles(project, machine || null),
    };
  }));
  // Los agentes del repo `.agents/` del workspace en la cuenta: la lista no depende de que la
  // máquina ya haya sincronizado (`workspace_agents_sync_v1`). Un paquete solo los instaló.
  const catalogo = createWorkspaceAgentsCatalog(() => props.workspace);
  const cuenta = catalogo.packages;
  // Hasta la primera respuesta del motor y del catálogo de cuenta (con los `agent.json` ya leídos),
  // el dock está «cargando»: evita pintar agentes o planetas de respaldo antes de que lleguen los de Business.
  const rosterListo = () => {
    const carpetas = porCarpeta();
    return carpetas.every((c) => c.roster.ready()) && catalogo.ready();
  };
  // El estado de la cuenta es el mismo que el de Configuración (`acquireAgentPackages`): instalar allí
  // ya lo relee aquí. La relectura de 10 s es solo del motor.
  const RANGO: Record<HandlerStatus, number> = { working: 2, awake: 1, asleep: 0 };
  /**
   * Lo que lista cada carpeta, una entrada por (nivel, carpeta, nombre), y cuáles ganan en el contexto de esa
   * carpeta (`winnersIn`): el estado y las tareas en vivo que la carpeta da por nombre son de la que gana ahí.
   */
  const listadoPorCarpeta = createMemo(() => {
    const faltantes = carpetasFaltantes();
    return porCarpeta().map((c) => {
      const entradas = c.roster()
        .map((a): LeveledAgent<typeof a> => {
          const origin = agentOrigin(a);
          return { name: a.name, origin, shadowedBy: agentShadowedBy(a), package: a.package ?? null, project: agentProject(a, c.project || null), item: a };
        })
        .filter((entrada) => !entrada.project || !faltantes.has(entrada.project));
      return { c, entradas, ganan: winnersIn(entradas, c.project || null) };
    });
  });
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
        const perfil = ganan.has(clave) ? c.perfiles()[a.name] : undefined;
        const item: DockAgent = {
          name: a.name,
          origin: entrada.origin,
          description: a.description?.trim() || antes?.description,
          status: !antes?.status || (status && RANGO[status] > RANGO[antes.status]) ? status ?? antes?.status : antes.status,
          liveTasks: (antes?.liveTasks ?? 0) + (fila?.live_tasks ?? 0),
          minutesSinceLastTurn: fila?.minutes_since_last_turn ?? antes?.minutesSinceLastTurn ?? null,
          package: a.package ?? antes?.package ?? null,
          icon: perfil?.icon ?? a.icon ?? antes?.icon ?? null,
          displayName: perfil?.display_name?.trim() || antes?.displayName || null,
          hidden: perfil ? perfil.hidden : antes?.hidden ?? false,
        };
        juntos.set(clave, { ...entrada, shadowedBy: entrada.shadowedBy ?? juntos.get(clave)?.shadowedBy ?? null, package: item.package ?? null, item });
      }
    }
    const vista = cuenta.view();
    return resolveAgentsInContext([...juntos.values()], vista?.kind === "ready" ? vista.agents : [], {
      project: carpetaActual(),
      includeAllProjects: true,
    });
  });
  const packageDisplayName = (pkg: string | null | undefined, name: string) => {
    const key = packageAgentLabelKey(pkg, name);
    return key ? t(`settings.${key}`) : null;
  };
  const sameDockAgent = (a: DockAgent, b: DockAgent) =>
    a.name === b.name &&
    a.description === b.description &&
    a.status === b.status &&
    a.liveTasks === b.liveTasks &&
    a.minutesSinceLastTurn === b.minutesSinceLastTurn &&
    a.package === b.package &&
    a.icon === b.icon &&
    a.displayName === b.displayName &&
    a.hidden === b.hidden &&
    a.origin === b.origin &&
    a.pendingSync === b.pendingSync &&
    a.inboxAgentId === b.inboxAgentId &&
    a.inboxStatus === b.inboxStatus &&
    (a.alsoIn === b.alsoIn ||
      (a.alsoIn?.length === b.alsoIn?.length &&
        Boolean(a.alsoIn?.every((x, i) => x.origin === b.alsoIn?.[i]?.origin && x.package === b.alsoIn?.[i]?.package))));

  const agentesDelDock = createMemo<DockAgent[]>((prev = []) => {
    const delMotor = resueltos().map((entry): DockAgent => ({
      ...(entry.item ?? { name: entry.name, status: "asleep", liveTasks: 0, minutesSinceLastTurn: null }),
      origin: entry.origin,
      package: entry.package,
      pendingSync: entry.pendingSync,
      alsoIn: entry.alsoIn,
      displayName: entry.item?.displayName || packageDisplayName(entry.package, entry.name) || null,
      // El del motor (perfil o declaración de la carpeta donde gana) y, sin él, el que declara su `agent.json` en la cuenta.
      icon: declaredIcon(entry.item?.icon, catalogo.accountIcon(entry.name), entry.origin),
    }));
    const deMensajeria: DockAgent[] = inboxAgents().map((def) => ({
      name: `inbox:${def.id}`,
      displayName: def.name,
      description: def.description,
      status: def.status === "active" ? "awake" : "asleep",
      liveTasks: 0,
      minutesSinceLastTurn: null,
      inboxAgentId: def.id,
      inboxStatus: def.status,
    }));
    const raw = [...delMotor, ...deMensajeria];
    const prevByName = new Map(prev.map((item) => [item.name, item] as const));
    const stabilized = raw.map((item) => {
      const prior = prevByName.get(item.name);
      return prior && sameDockAgent(prior, item) ? prior : item;
    });
    if (stabilized.length === prev.length && stabilized.every((item, idx) => item === prev[idx])) {
      return prev;
    }
    return stabilized;
  });
  // Un agente que llegó por su cuenta —el paquete Business, un `git pull`— trae
  // su nombre visible y su cara en el perfil. La lista se relee sola cada 10 s,
  // los perfiles no: sin esto se pintaba con la cara de omisión hasta recargar.
  let nombresConocidos: string | null = null;
  createEffect(() => {
    const nombres = agentesDelDock().map((a) => a.name).sort().join("\n");
    if (nombresConocidos !== null && nombres !== nombresConocidos) notifyProfiles();
    nombresConocidos = nombres;
  });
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
  const filtro: SidebarFilterProps = {
    get view() { return vistaEfectiva(); },
    onChange: cambiarVista,
    get machines() { return variasMaquinas(); },
    get agentLabel() { return agentesDelDock().find((a) => sameAgent(a.name, vistaEfectiva().agent))?.displayName; },
  };

  return { carpetaActual, agentesDelDock, carpetasDelAgente, rosterListo, filtro };
}
