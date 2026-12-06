import { batch, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from "solid-js";
import { isNoMachines, machineAvailability } from "../../../../host/src/platform.ts";
import type { Agent, AgentModels, ModoDePermiso, PermissionModeLimit } from "../../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos, effortAlCambiarDeModelo, type OpcionDeModelo } from "../../../../ui/src/lib/models.ts";
import type { CliCommand, Skill, SlashMenu } from "../../../../ui/src/lib/skills.ts";
import { esDe, modeloPredeterminadoDe, paraElMenu, type Superficie, superficieDe } from "../../../../ui/src/lib/surfaces.ts";
import { isDanilCreditsSurface } from "../../../../ui/src/lib/tasks/danil-services.ts";

type Invoke = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;
export type ComposerConfiguration = { agent: string; surface: string; model: string; effort: string; mode?: string };
type DraftSelection = { configuration?: ComposerConfiguration; provider?: { from: string; to: string } };
type Scope = { workspace: () => string | null; machine: () => string | null; machineOn: () => boolean | undefined; connected: () => boolean; session: () => string | null };

const DEFAULT_PERMISSION_MODE = "auto";
/**
 * `list_permission_modes` en vuelo por (proveedor, máquina, workspace), compartido entre composers: al arrancar
 * varios lo pedían a la vez con la misma clave (×3).
 */
const modesInFlight = new Map<string, Promise<ModoDePermiso[]>>();

/** Owns the composer selection and the catalogs that make it executable. Task sending owns persistence. */
export function createComposerStore(deps: {
  invoke: Invoke;
  withLastAnswer: <T>(machine: string | null, key: string, read: () => Promise<T>) => Promise<T>;
  scope: Scope;
  workspaceMode: () => string | null;
  draftConfiguration: () => ComposerConfiguration | undefined;
  modoInicial: (modos: ModoDePermiso[], recordado: string) => string;
  modoRecordado?: () => string;
  recordarModo: (id: string) => void;
}) {
  const { invoke: rpc, withLastAnswer, modoInicial, recordarModo } = deps;
  const composerMachine = deps.scope.machine;
  const workspaceActivo = deps.scope.workspace;
  const connected = deps.scope.connected;
  const sessionId = deps.scope.session;
  const workspaceMode = deps.workspaceMode;
  const borrador = () => ({ configuration: deps.draftConfiguration() });
  let disposed = false;
  let installed = false;
  const [agents, setAgents] = createSignal<Agent[]>([]);
  const [agent, setAgent] = createSignal("claude");
  const [superficies, setSuperficies] = createSignal<Superficie[] | null>(null);
  const [superficie, setSuperficie] = createSignal("");
  const [catalogos, setCatalogos] = createSignal<CatalogosDeModelos>({});
  const models = createMemo(() => catalogos()[agent()] ?? null);
  const modelosParaAgentes = createMemo(() => ({
    superficies: superficies() ?? [],
    catalogos: catalogos(),
  }));
  const [model, setModel] = createSignal("");
  const [effort, setEffort] = createSignal("");
  const [modo, setModo] = createSignal("");
  /** Con una tarea abierta: quién deja su modo por debajo del elegido, según el motor. */
  const [modoLimite, setModoLimite] = createSignal<PermissionModeLimit | null>(null);
  const [modos, setModos] = createSignal<ModoDePermiso[]>([]);
  const [skills, setSkills] = createSignal<Skill[]>([]);
  const [cliCommands, setCliCommands] = createSignal<CliCommand[]>([]);
  const [sideCommand, setSideCommand] = createSignal<string | null>(null);
  const options = () => {
    const machine = composerMachine(), workspace = workspaceActivo();
    return { headers: {
      ...(machine && machine !== "local" ? { "x-terminus-machine": machine } : {}),
      ...(workspace ? { "x-terminus-workspace": workspace } : {}),
    } };
  };
  let composerRevision = 0;
  /**
   * Reintentos acotados de `list_surfaces` mientras Danil Credits nace `usable: false`: al despertar la máquina aún negocia
   * `machine_person` y los modelos. 12 s y 25 s cubren esa ventana inicial; el tope de 2 por máquina/workspace evita
   * un sondeo continuo (el contador se reinicia al cambiar de ámbito o cuando Credits pasa a `usable`).
   */
  const CREDITS_RETRY_MS = [12_000, 25_000];
  let creditsRetries = 0;
  let creditsTimer: ReturnType<typeof setTimeout> | undefined;
  let creditsVisibility: (() => void) | undefined;
  function cancelCreditsRetry() {
    clearTimeout(creditsTimer);
    creditsTimer = undefined;
    if (creditsVisibility && typeof document !== "undefined") document.removeEventListener("visibilitychange", creditsVisibility);
    creditsVisibility = undefined;
  }
  function scheduleCreditsRetry(rows: Superficie[], revision: number) {
    cancelCreditsRetry();
    const credits = rows.filter((x) => isDanilCreditsSurface(x.id));
    if (credits.length === 0 || credits.some((x) => x.usable)) { creditsRetries = 0; return; }
    if (disposed || creditsRetries >= CREDITS_RETRY_MS.length) return;
    const delay = CREDITS_RETRY_MS[creditsRetries];
    const fire = () => {
      creditsTimer = undefined;
      if (disposed || revision !== composerRevision || isNoMachines() || !connected() || !workspaceActivo()) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        creditsVisibility = () => {
          if (document.visibilityState !== "visible") return;
          cancelCreditsRetry();
          fire();
        };
        document.addEventListener("visibilitychange", creditsVisibility);
        return;
      }
      creditsRetries += 1;
      void cargarSuperficies(false);
    };
    creditsTimer = setTimeout(fire, delay);
  }
  const catalogosEnVuelo = new Map<string, Promise<void>>();
  /**
   * El menú de `/` (`list_slash_menu`) se pide cuando alguien lo va a usar: la primera vez que la persona toca o
   * escribe en un composer, o cuando se abre una tarea (sus mensajes pintan los chips de `/comando`) —`wantCommands`—.
   * Desde entonces se relee como antes al cambiar de agente, máquina o workspace. Antes de eso, los avisos que lo
   * refrescaban (uso, fuentes) no salen a la red.
   */
  let commandsWanted = false;
  let commandsKey: string | null = null;
  const commandsKeyOf = (a: string) => `${a}\0${composerMachine() ?? ""}\0${workspaceActivo() ?? ""}`;
  const refreshCommandsIfWanted = (a: string) => { if (commandsWanted) cargarComandos(a); };
  function wantCommands() {
    commandsWanted = true;
    if (commandsKey !== commandsKeyOf(agent())) cargarComandos(agent());
  }
  const cargarComandos = (a: string) => {
    if (disposed) return;
    commandsKey = commandsKeyOf(a);
    if (isNoMachines()) {
      setCliCommands([]);
      setSkills([]);
      setSideCommand(null);
      return;
    }
    const revision = composerRevision;
    const poner = (menu: SlashMenu) => {
      if (a !== agent() || disposed || revision !== composerRevision) return;
      setCliCommands(menu.commands);
      setSkills(menu.skills);
      setSideCommand(menu.side_question ?? null);
    };
    void rpc<SlashMenu>("list_slash_menu", { provider: a }, options())
      .then(poner)
      .catch(() => { commandsKey = null; poner({ commands: [], skills: [] }); });
  };
  function cargarModelos(a: string, forzar = false) {
    if (disposed || isNoMachines()) return Promise.resolve();
    if (!forzar && untrack(() => catalogos()[a])) return Promise.resolve();
    const yaVa = catalogosEnVuelo.get(a);
    if (yaVa) return yaVa;
    const revision = composerRevision;
    const machine = composerMachine(), routed = options();
    const pedido = withLastAnswer(machine, `list_models:${a}`, () => rpc<AgentModels>("list_models", { provider: a }, routed))
      .then((catalogo) => {
        if (disposed || revision !== composerRevision) return;
        setCatalogos((actuales) => {
          if (
            catalogo.fallback &&
            catalogo.models.length === 0 &&
            (actuales[a]?.models.length ?? 0) > 0
          ) {
            return actuales;
          }
          return { ...actuales, [a]: catalogo };
        });
        if (a !== agent()) return;
        const actual = superficies()?.find((s) => s.id === superficie());
        const disponibles = catalogo.models.filter((m) => esDe(actual, m));
        // Un catálogo de respaldo (la máquina no contestó el suyo) no quita el modelo que la persona eligió (A5).
        if (catalogo.fallback && model()) return;
        if (
          disponibles.length > 0 &&
          !disponibles.some((m) => m.id === model())
        ) {
          const initial = modeloPredeterminadoDe(actual, disponibles);
          if (initial) setModel(initial.id);
        }
      })
      .catch(() => {
        if (disposed || revision !== composerRevision) return;
        setCatalogos((actuales) =>
          actuales[a] === undefined ? { ...actuales, [a]: null } : actuales,
        );
      })
      .finally(() => {
        if (catalogosEnVuelo.get(a) === pedido) catalogosEnVuelo.delete(a);
      });
    catalogosEnVuelo.set(a, pedido);
    return pedido;
  }
  async function cargarSuperficies(inicial: boolean) {
    if (disposed) return;
    if (isNoMachines()) {
      setSuperficies([]);
      return;
    }
    const revision = composerRevision;
    try {
      const machine = composerMachine(), routed = options();
      const s = await withLastAnswer(machine, "list_surfaces", () => rpc<Superficie[]>("list_surfaces", {}, routed));
      if (disposed || revision !== composerRevision) return;
      const primera = s.find((x) => x.usable);
      batch(() => {
        setSuperficies(s);
        if (!inicial || sessionId()) return;
        setSuperficie(primera?.id ?? "");
        if (!primera) {
          setModel("");
          setEffort("");
        } else if (primera.provider !== agent()) {
          setAgent(primera.provider);
          setModel("");
          setEffort("");
        }
      });
      if (!isNoMachines() && connected() && workspaceActivo()) scheduleCreditsRetry(s, revision);
      const agentes = new Set(
        s.filter((x) => x.usable || x.provider === agent()).map((x) => x.provider),
      );
      if (untrack(agents).length === 0) void refreshProviders();
      await Promise.all([...agentes].map((a) => cargarModelos(a, !inicial)));
    } catch {
      if (disposed || revision !== composerRevision) return;
      // Un fallo pasajero (la máquina rebotando) no borra el menú: se quedan las
      // superficies que ya había. Vacío solo si nunca llegó ninguna (A5).
      setSuperficies((antes) => antes ?? []);
    }
  }
  function startWithWorkspaceMode() {
    if (disposed) return;
    const mode = workspaceMode() ?? DEFAULT_PERMISSION_MODE;
    if (sessionId() || borrador().configuration?.mode) return;
    setModoLimite(null);
    const list = modos();
    setModo(list.some((m) => !m.falta) ? modoInicial(list, mode) : mode);
  }
  const menuDeSuperficies = () => {
    const todas = superficies();
    return todas && paraElMenu(todas, superficie());
  };
  function restoreDraft(configuration?: ComposerConfiguration) {
    if (!configuration || disposed) return;
    batch(() => {
      setAgent(configuration.agent); setSuperficie(configuration.surface);
      setModel(configuration.model); setEffort(configuration.effort);
      if (configuration.mode) setModo(configuration.mode);
    });
  }
  function restoreSessionDraft(draft: DraftSelection, current?: { provider?: string | null }) {
    if (disposed) return;
    batch(() => {
      if (draft.configuration) {
        // El modo no: con la tarea abierta vive en su motor (`taskMode`), no en el borrador.
        setModel(draft.configuration.model); setEffort(draft.configuration.effort);
      }
      if (draft.provider && (!current || current.provider === draft.provider.from)) setAgent(draft.provider.to);
    });
  }
  function useProfile(profile: { provider?: string | null; model?: string | null; effort?: string | null }) {
    if (disposed) return;
    batch(() => { if (profile.provider) setAgent(profile.provider); if (profile.model) setModel(profile.model); if (profile.effort) setEffort(profile.effort); });
  }
  function resumeTask(selection: { provider: string; model: string; effort: string; mode?: string }) {
    if (disposed) return;
    batch(() => { setAgent(selection.provider); setModel(selection.model); setEffort(selection.effort); if (selection.mode !== undefined) setModo(selection.mode); });
  }
  function runtimeFact(fact: { kind: "model" | "effort" | "mode"; value: string }) {
    if (disposed) return;
    if (fact.kind === "model") setModel(fact.value); else if (fact.kind === "effort") setEffort(fact.value); else setModo(fact.value);
  }
  function selectModel(choice: OpcionDeModelo) {
    const level = effortAlCambiarDeModelo(effort(), choice.model);
    if (!disposed) batch(() => { setSuperficie(choice.superficie); setAgent(choice.agent); setModel(choice.model.id); setEffort(level); });
    return level;
  }
  async function refreshProviders() {
    if (disposed) return;
    if (isNoMachines()) {
      setAgents([]);
      return;
    }
    const revision = composerRevision;
    const workspace = workspaceActivo();
    const routed = options();
    try {
      const rows = await rpc<Agent[]>("list_providers", {}, routed);
      if (!disposed && revision === composerRevision) setAgents(rows);
      return;
    } catch {
      if (disposed || revision !== composerRevision || !routed.headers["x-terminus-machine"]) return;
    }
    try {
      const headers: Record<string, string> = workspace ? { "x-terminus-workspace": workspace } : {};
      const rows = await rpc<Agent[]>("list_providers", {}, { headers });
      if (!disposed && revision === composerRevision) setAgents(rows);
    } catch { /* A transient provider probe keeps the last known installation list. */ }
  }
  function installEffects() {
    if (installed || disposed) return;
    installed = true;
  createEffect(on([composerMachine, workspaceActivo], () => {
    if (disposed) return;
    composerRevision++;
    cancelCreditsRetry();
    creditsRetries = 0;
    catalogosEnVuelo.clear();
    batch(() => {
      setCatalogos({});
      setSuperficies(isNoMachines() ? [] : null);
    });
    if (connected() && workspaceActivo() && !isNoMachines()) {
      void cargarSuperficies(false);
      void refreshProviders();
    }
  }, { defer: true }));
  createEffect(on(deps.scope.machineOn, (encendida, antes) => {
    if (encendida && antes !== true && connected() && workspaceActivo() && !isNoMachines()) {
      void cargarSuperficies(false);
      void refreshProviders();
    }
  }, { defer: true }));
  let lastAvailability = machineAvailability().kind;
  createEffect(on(() => machineAvailability().kind, (kind) => {
    const prev = lastAvailability;
    lastAvailability = kind;
    if (disposed || kind === prev) return;
    if (kind === "no_machines") {
      batch(() => {
        setSuperficies([]);
        setAgents([]);
        setModos([]);
        setCliCommands([]);
        setSkills([]);
        setSideCommand(null);
      });
      return;
    }
    if (prev === "no_machines" && (kind === "ready" || kind === "offline") && connected() && workspaceActivo()) {
      void cargarSuperficies(false);
      void refreshProviders();
      refreshCommandsIfWanted(agent());
    }
  }, { defer: true }));

  createEffect(on(agent, (a) => void cargarModelos(a)));
  // Los modos se piden una vez por (proveedor, máquina, workspace) y solo con el workspace confirmado: los cambios
  // del arranque en el mismo turno se juntan en una lectura, y otra en vuelo con la misma clave se comparte.
  let modesKey: string | null = null;
  let modesScheduled = false;
  const modesKeyOf = () => `${agent()}\0${composerMachine() ?? ""}\0${workspaceActivo() ?? ""}`;
  function cargarModos() {
    if (modesScheduled) return;
    modesScheduled = true;
    queueMicrotask(() => {
      modesScheduled = false;
      if (disposed) return;
      const a = agent();
      if (!a || isNoMachines()) {
        modesKey = null;
        setModos([]);
        return;
      }
      if (!workspaceActivo()) return;
      const key = modesKeyOf();
      if (key === modesKey) return;
      modesKey = key;
      let read = modesInFlight.get(key);
      if (!read) {
        read = rpc<ModoDePermiso[]>("list_permission_modes", { provider: a }, options());
        const shared = read;
        modesInFlight.set(key, shared);
        void shared.then(() => modesInFlight.delete(key), () => modesInFlight.delete(key));
      }
      read
        .then((lista) => {
          if (disposed || key !== modesKeyOf()) return;
          batch(() => {
            setModos(lista);
            const puede = lista.filter((m) => !m.falta);
            // Con una tarea abierta manda el modo que dice el motor: el que la
            // lista no ofrece (p. ej. `lectura` por el techo de su encargado)
            // se enseña tal cual, no se cambia por el del workspace.
            if (!puede.some((m) => m.id === modo()) && !(sessionId() && modo())) {
              setModo(modoInicial(lista, workspaceMode() ?? DEFAULT_PERMISSION_MODE));
            }
          });
        })
        .catch(() => { if (disposed || key !== modesKeyOf()) return; modesKey = null; setModos([]); });
    });
  }
  createEffect(on([agent, composerMachine, workspaceActivo], () => cargarModos()));

  createEffect(on(workspaceMode, startWithWorkspaceMode, { defer: true }));

  createEffect(
    on([superficies, agent, model, models, sessionId], ([sups, a, m, cat, sesion]) => {
      if (disposed || !sups) return;
      if (!sesion) {
        const elegida = sups.find((s) => s.id === superficie());
        if (!elegida?.usable) {
          const primera = sups.find((s) => s.usable);
          batch(() => {
            setSuperficie(primera?.id ?? "");
            if (primera && primera.provider !== a) {
              setAgent(primera.provider);
              setModel("");
              setEffort("");
            }
          });
          return;
        }
      }
      const id = superficieDe(sups, a, m, cat?.models ?? [], superficie());
      if ((id ?? "") !== superficie()) setSuperficie(id ?? "");
    }),
  );
  createEffect(
    on([superficie, superficies, models], ([id, sups, cat]) => {
      if (disposed) return;
      const s = sups?.find((x) => x.id === id);
      const lista = (cat?.models ?? []).filter((m) => esDe(s, m));
      if (lista.length === 0) return;
      if (!lista.some((m) => m.id === model())) {
        const initial = modeloPredeterminadoDe(s, lista);
        if (initial) setModel(initial.id);
      }
    }),
  );
  onMount(() => {
    const refrescar = () => {
      void cargarSuperficies(false);
    };
    window.addEventListener("harness:consentimiento", refrescar);
    onCleanup(() => window.removeEventListener("harness:consentimiento", refrescar));
    if (typeof document === "undefined") return;
    // La persona va a escribir: tocar o teclear en un composer (`data-composer`) trae el menú de `/`.
    const intent = (event: Event) => { if (!commandsWanted && (event.target as Element | null)?.closest?.("[data-composer]")) wantCommands(); };
    for (const type of ["pointerdown", "keydown", "input"]) document.addEventListener(type, intent, true);
    onCleanup(() => { for (const type of ["pointerdown", "keydown", "input"]) document.removeEventListener(type, intent, true); });
  });
  createEffect(on([agent, composerMachine, workspaceActivo], ([a]) => refreshCommandsIfWanted(a)));
  // Una tarea abierta pinta su conversación, y los chips de `/comando` de sus mensajes salen de este menú.
  createEffect(on(sessionId, (session) => { if (session && !commandsWanted) wantCommands(); }));

  }
  return {
    agents, agent, superficies, superficie, catalogos, models, modelosParaAgentes, model, effort, modo, modos, skills, cliCommands, sideCommand,
    menu: menuDeSuperficies, options, installEffects, refreshProviders, startNewDraft: startWithWorkspaceMode,
    refreshSurfaces: cargarSuperficies, refreshCommands: refreshCommandsIfWanted, wantCommands, readModels: cargarModelos,
    snapshot: (): ComposerConfiguration => ({ agent: agent(), surface: superficie(), model: model(), effort: effort() }),
    effortForTurn: () => effort() || models()?.models.find(option => option.id === model())?.default_effort || null,
    restoreDraft, restoreSessionDraft, useProfile, resumeTask, runtimeFact, selectModel, modoLimite,
    /**
     * El modo de la tarea abierta tal como lo aplica su motor (`load_session`):
     * `effective_permission_mode` y su límite. Es la única fuente de la caja
     * con una tarea abierta; un motor anterior solo manda `permission_mode`.
     */
    taskMode: (state: { permission_mode?: string | null; effective_permission_mode?: string | null; permission_mode_limit?: PermissionModeLimit | null }) => {
      if (disposed) return;
      batch(() => {
        setModo(state.effective_permission_mode ?? state.permission_mode ?? "");
        setModoLimite(state.permission_mode_limit ?? null);
      });
    },
    chooseEffort: (id: string) => { if (!disposed) setEffort(id); },
    chooseMode: (id: string) => { if (!disposed) { recordarModo(id); setModo(id); } },
    unavailable: () => { if (!disposed) setSuperficies([]); },
    dispose: () => { disposed = true; composerRevision++; cancelCreditsRetry(); catalogosEnVuelo.clear(); },
  };
}
