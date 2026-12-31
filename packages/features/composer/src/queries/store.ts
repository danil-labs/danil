import { batch, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from "solid-js";
import { COMPOSER_ENGINE_DOMAINS, ENGINE_STALE_MS, type QueryClient, type QueryKey, engineQueryKeys, fetchEngineQuery, getEngineQueryClient, invalidateEngineDomain } from "../../../../engine-client/src/queries.ts";
import { isNoMachines, machineAvailability } from "../../../../host/src/platform.ts";
import type { Agent, AgentModels, ModoDePermiso, PermissionModeLimit } from "../../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos, effortAlCambiarDeModelo, type OpcionDeModelo } from "../../../../ui/src/lib/models.ts";
import type { CliCommand, Skill } from "../../../../ui/src/lib/skills.ts";
import { esDe, modeloPredeterminadoDe, paraElMenu, type Superficie, superficieDe } from "../../../../ui/src/lib/surfaces.ts";
import { createCreditsRetry } from "./credits-retry.ts";
import { ownAccountOver } from "./own-account.ts";
import { createPermissionModesLoader } from "./permission-modes.ts";
import { createProvidersLoader } from "./providers.ts";
import { createSlashCommandsLoader } from "./slash-commands.ts";

type Invoke = <T>(command: string, args?: Record<string, unknown>, options?: { headers: Record<string, string> }) => Promise<T>;
export type ComposerConfiguration = { agent: string; surface: string; model: string; effort: string; mode?: string; auto?: boolean };
type DraftSelection = { configuration?: ComposerConfiguration; provider?: { from: string; to: string } };
type Scope = {
  workspace: () => string | null;
  machine: () => string | null;
  machineOn: () => boolean | undefined;
  machineWakes?: () => boolean;
  connected: () => boolean;
  session: () => string | null;
};

const DEFAULT_PERMISSION_MODE = "auto";
const machineKey = (machine: string | null) => (!machine || machine === "local" ? "local" : machine);

/** Owns the composer selection and the catalogs that make it executable. Task sending owns persistence. */
export function createComposerStore(deps: {
  invoke: Invoke;
  withLastAnswer: <T>(machine: string | null, key: string, read: () => Promise<T>, scope?: string | null) => Promise<T>;
  peekLastAnswer?: <T>(machine: string | null, key: string, scope?: string | null) => T | undefined;
  scope: Scope;
  workspaceMode: () => string | null;
  draftConfiguration: () => ComposerConfiguration | undefined;
  modoInicial: (modos: ModoDePermiso[], recordado: string) => string;
  modoRecordado?: () => string;
  recordarModo: (id: string) => void;
  queries?: QueryClient;
}) {
  const { invoke: rpc, withLastAnswer, peekLastAnswer, modoInicial, recordarModo, workspaceMode } = deps;
  const { machine: composerMachine, workspace: workspaceActivo, connected, session: sessionId } = deps.scope;
  const queries = deps.queries ?? getEngineQueryClient();
  const read = <T>(queryKey: QueryKey, queryFn: () => Promise<T>, staleTime: number, fresh = false) => fetchEngineQuery(queries, { queryKey, queryFn, staleTime, fresh });
  const borrador = () => ({ configuration: deps.draftConfiguration() });
  let disposed = false, installed = false;
  const [agents, setAgents] = createSignal<Agent[]>([]);
  const [agent, setAgent] = createSignal("");
  const [superficies, setSuperficies] = createSignal<Superficie[] | null>(null);
  /** `true` solo cuando el motor confirmó en vivo `list_surfaces` para este ámbito (nunca tras un fallo con VM apagada). */
  const [surfacesConfirmed, setSurfacesConfirmed] = createSignal(false);
  const [superficie, setSuperficie] = createSignal("");
  const [catalogos, setCatalogos] = createSignal<CatalogosDeModelos>({});
  const models = createMemo(() => catalogos()[agent()] ?? null);
  const modelosParaAgentes = createMemo(() => ({ superficies: superficies() ?? [], catalogos: catalogos() }));
  const [model, setModel] = createSignal("");
  const [effort, setEffort] = createSignal("");
  /** Lo elegido lo puso Danil (la primera cuenta utilizable) y no la persona: solo eso puede cambiar solo. */
  let chosenByDanil = false;
  const [modo, setModo] = createSignal("");
  /** Con una tarea abierta: quién deja su modo por debajo del elegido, según el motor. */
  const [modoLimite, setModoLimite] = createSignal<PermissionModeLimit | null>(null);
  const [modos, setModos] = createSignal<ModoDePermiso[]>([]);
  const [skills, setSkills] = createSignal<Skill[]>([]);
  const [cliCommands, setCliCommands] = createSignal<CliCommand[]>([]);
  const [sideCommand, setSideCommand] = createSignal<string | null>(null);
  const options = (workspaceOverride?: string | null) => {
    const machine = composerMachine(), workspace = workspaceOverride ?? workspaceActivo();
    return { headers: {
      ...(machine && machine !== "local" ? { "x-danil-machine": machine } : {}),
      ...(workspace ? { "x-danil-workspace": workspace } : {}),
    } };
  };
  const scopeKey = () => `${machineKey(composerMachine())}\0${workspaceActivo() ?? ""}`;
  let composerRevision = 0, surfacesSettledRevision = -1, modelsStale = false;
  let lastMachineKey: string | undefined, lastScopeKey: string | undefined;
  let superficiesEnVuelo: { revision: number; inicial: boolean; forceModels: boolean; fresh: boolean; promise: Promise<void> } | null = null;
  const catalogosEnVuelo = new Map<string, Promise<void>>();
  const creditsRetry = createCreditsRetry({
    isDisposed: () => disposed,
    canRetry: (revision) => !disposed && revision === composerRevision && !isNoMachines() && connected() && Boolean(workspaceActivo()),
    retry: () => { void cargarSuperficies(false, true); },
  });
  const slashCommands = createSlashCommandsLoader({
    rpc, isDisposed: () => disposed, revision: () => composerRevision,
    agent, machine: composerMachine, workspace: workspaceActivo, options,
    setCliCommands, setSkills, setSideCommand, queries,
  });
  const providersLoader = createProvidersLoader({
    rpc, withLastAnswer, peekLastAnswer, isDisposed: () => disposed, revision: () => composerRevision,
    syncScope, workspace: workspaceActivo, options, setAgents, queries,
  });
  /** Lo que la persona eligió a mano sigue mientras se pueda usar, aunque haya otra cuenta antes en la lista. */
  const keepsChosen = (all: readonly Superficie[]) => !chosenByDanil && Boolean(untrack(superficie)) && all.some((s) => s.usable && s.id === untrack(superficie));
  function hydrateFromCache(machine: string | null, workspace: string | null) {
    if (!peekLastAnswer || isNoMachines()) return false;
    const savedSurfaces = peekLastAnswer<Superficie[]>(machine, "list_surfaces", workspace);
    const savedProviders = peekLastAnswer<Agent[]>(machine, "list_providers", workspace);
    if (!Array.isArray(savedSurfaces) || savedSurfaces.length === 0) {
      if (Array.isArray(savedProviders) && savedProviders.length > 0 && untrack(agents).length === 0) {
        setAgents(savedProviders);
      }
      return false;
    }
    const primera = savedSurfaces.find((x) => x.usable);
    batch(() => {
      setSuperficies(savedSurfaces);
      if (Array.isArray(savedProviders) && savedProviders.length > 0) setAgents(savedProviders);
      for (const s of savedSurfaces) {
        const savedModels = peekLastAnswer<AgentModels>(machine, `list_models:${s.provider}`, workspace);
        if (savedModels?.models?.length) {
          setCatalogos((actuales) => (actuales[s.provider] ? actuales : { ...actuales, [s.provider]: savedModels }));
        }
      }
      if (!sessionId() && primera && !keepsChosen(savedSurfaces)) {
        chosenByDanil = true;
        setSuperficie(primera.id);
        const switched = primera.provider !== agent();
        if (switched) {
          setAgent(primera.provider);
          setEffort("");
        }
        const savedModels = peekLastAnswer<AgentModels>(machine, `list_models:${primera.provider}`, workspace);
        const disponibles = savedModels?.models?.filter((m) => esDe(primera, m)) ?? [];
        const initial = modeloPredeterminadoDe(primera, disponibles);
        if (switched) setModel(initial?.id ?? "");
        else if (!model() && initial) setModel(initial.id);
      }
    });
    return true;
  }
  function syncScope() {
    const nextMachine = untrack(() => machineKey(composerMachine()));
    const nextScope = untrack(scopeKey);
    if (lastScopeKey === undefined) {
      lastMachineKey = nextMachine;
      lastScopeKey = nextScope;
      if (deps.scope.machineOn() === false) hydrateFromCache(untrack(composerMachine), untrack(workspaceActivo));
      return false;
    }
    if (nextScope === lastScopeKey) return false;
    const sameMachine = nextMachine === lastMachineKey;
    lastMachineKey = nextMachine;
    lastScopeKey = nextScope;
    composerRevision++;
    superficiesEnVuelo = null;
    providersLoader.clear();
    creditsRetry.reset();
    catalogosEnVuelo.clear();
    setSurfacesConfirmed(false);
    const machineOff = deps.scope.machineOn() === false;
    if (!sameMachine || isNoMachines() || machineOff) {
      modelsStale = false;
      batch(() => {
        setCatalogos({});
        setSuperficies(isNoMachines() ? [] : null);
      });
      if (!isNoMachines() && machineOff) {
        hydrateFromCache(untrack(composerMachine), untrack(workspaceActivo));
      }
    } else {
      modelsStale = true;
    }
    return true;
  }
  function cargarModelos(a: string, forzar = false, fresh = forzar, workspaceOverride?: string | null) {
    if (!a || disposed || isNoMachines()) return Promise.resolve();
    if (!forzar && untrack(() => catalogos()[a])) return Promise.resolve();
    const machine = composerMachine(), workspace = workspaceOverride ?? workspaceActivo(), routed = options(workspace);
    const flightKey = `${a}\u0000${workspace ?? ""}`;
    const yaVa = catalogosEnVuelo.get(flightKey);
    if (yaVa) return yaVa;
    const revision = composerRevision;
    const pedido = withLastAnswer(machine, `list_models:${a}`, () => read(engineQueryKeys.models(machine, workspace, a), () => rpc<AgentModels>("list_models", { provider: a }, routed), ENGINE_STALE_MS.models, fresh), workspace)
      .then((catalogo) => {
        if (disposed || revision !== composerRevision) return;
        setCatalogos((actuales) =>
          catalogo.fallback && catalogo.models.length === 0 && (actuales[a]?.models.length ?? 0) > 0
            ? actuales
            : { ...actuales, [a]: catalogo },
        );
        if (a !== agent()) return;
        const actual = superficies()?.find((s) => s.id === superficie());
        const disponibles = catalogo.models.filter((m) => esDe(actual, m));
        // Un catálogo de respaldo (la máquina no contestó el suyo) no quita el modelo que la persona eligió (A5).
        if (catalogo.fallback && model()) return;
        if (disponibles.length > 0 && !disponibles.some((m) => m.id === model())) {
          const initial = modeloPredeterminadoDe(actual, disponibles);
          if (initial) setModel(initial.id);
        }
      })
      .catch(() => {
        if (disposed || revision !== composerRevision) return;
        setCatalogos((actuales) => (actuales[a] === undefined ? { ...actuales, [a]: null } : actuales));
      })
      .finally(() => { if (catalogosEnVuelo.get(flightKey) === pedido) catalogosEnVuelo.delete(flightKey); });
    catalogosEnVuelo.set(flightKey, pedido);
    return pedido;
  }
  /** La primera cuenta utilizable decide el agente; sin ninguna, el composer queda sin modelo. */
  function usarPrimera(primera: Superficie | undefined, actual: string) {
    chosenByDanil = true;
    setSuperficie(primera?.id ?? "");
    if (primera?.provider === actual) return;
    if (primera) setAgent(primera.provider);
    setModel("");
    setEffort("");
  }
  function cargarSuperficies(inicial: boolean, fresh = !inicial, workspaceOverride?: string | null): Promise<void> {
    if (disposed) return Promise.resolve();
    syncScope();
    if (isNoMachines()) {
      setSuperficies([]);
      setSurfacesConfirmed(true);
      return Promise.resolve();
    }
    if (superficiesEnVuelo && superficiesEnVuelo.revision === composerRevision && !workspaceOverride) {
      if (inicial) superficiesEnVuelo.inicial = true;
      if (!inicial) superficiesEnVuelo.forceModels = true;
      if (fresh) superficiesEnVuelo.fresh = true;
      return superficiesEnVuelo.promise;
    }
    const revision = composerRevision;
    const entry = { revision, inicial, forceModels: !inicial, fresh, promise: Promise.resolve() };
    const promise = (async () => {
      let s: Superficie[];
      let liveAnswered = false;
      const machine = composerMachine(), workspace = workspaceOverride ?? workspaceActivo(), routed = options(workspace);
      try {
        s = await withLastAnswer(
          machine,
          "list_surfaces",
          async () => {
            const live = await read(engineQueryKeys.surfaces(machine, workspace), () => rpc<Superficie[]>("list_surfaces", {}, routed), ENGINE_STALE_MS.surfaces, fresh);
            liveAnswered = true;
            return live;
          },
          workspace,
        );
      } catch {
        if (superficiesEnVuelo === entry) superficiesEnVuelo = null;
        if (disposed || revision !== composerRevision) return;
        // Sin respuesta del motor (ej. VM apagada): nunca marcar `surfacesConfirmed`
        // ni fingir «sin cuentas». Si hay caché persistente para `(org/workspace, máquina)`, úsala.
        if (!hydrateFromCache(machine, workspace)) {
          const wakeableOff = deps.scope.machineOn() === false && (deps.scope.machineWakes?.() ?? false);
          if (!wakeableOff) setSuperficies((antes) => antes ?? []);
        }
        return;
      }
      if (superficiesEnVuelo === entry) superficiesEnVuelo = null;
      if (disposed || revision !== composerRevision || isNoMachines()) return;
      if (liveAnswered) {
        surfacesSettledRevision = revision;
        setSurfacesConfirmed(true);
      }
      const primera = s.find((x) => x.usable);
      batch(() => {
        setSuperficies(s);
        if (sessionId()) return;
        if (entry.inicial ? !keepsChosen(s) : ownAccountOver(s, superficie(), chosenByDanil)) usarPrimera(primera, agent());
      });
      if (!isNoMachines() && connected() && (workspace ?? workspaceActivo())) creditsRetry.schedule(s, revision);
      const agentes = new Set(
        s.filter((x) => x.usable || (primera && x.provider === agent())).map((x) => x.provider),
      );
      if (untrack(agents).length === 0) void providersLoader.refresh();
      const forceModels = entry.forceModels || modelsStale;
      modelsStale = false;
      await Promise.all([...agentes].map((a) => cargarModelos(a, forceModels, entry.fresh, workspace)));
    })();
    entry.promise = promise;
    superficiesEnVuelo = entry;
    return promise;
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
      // Un borrador sin la marca es de antes: no se sabe quién eligió y se respeta.
      chosenByDanil = configuration.auto === true;
      if (configuration.mode) setModo(configuration.mode);
      const all = untrack(superficies);
      if (all && !sessionId() && ownAccountOver(all, configuration.surface, chosenByDanil)) usarPrimera(all.find((x) => x.usable), configuration.agent);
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
    if (profile.provider || profile.model) chosenByDanil = false;
    batch(() => { if (profile.provider) setAgent(profile.provider); if (profile.model) setModel(profile.model); if (profile.effort) setEffort(profile.effort); });
  }
  function resumeTask(selection: { provider: string; model: string; effort: string; mode?: string }) {
    if (disposed) return;
    // Lo que trae una tarea pudo elegirlo la persona: solo sigue siendo de Danil si es lo mismo que ya había puesto.
    if (selection.provider !== untrack(agent) || selection.model !== untrack(model)) chosenByDanil = false;
    batch(() => { setAgent(selection.provider); setModel(selection.model); setEffort(selection.effort); if (selection.mode !== undefined) setModo(selection.mode); });
  }
  function runtimeFact(fact: { kind: "model" | "effort" | "mode"; value: string }) {
    if (disposed) return;
    if (fact.kind === "model") setModel(fact.value); else if (fact.kind === "effort") setEffort(fact.value); else setModo(fact.value);
  }
  function selectModel(choice: OpcionDeModelo) {
    const level = effortAlCambiarDeModelo(effort(), choice.model);
    if (!disposed) batch(() => { chosenByDanil = false; setSuperficie(choice.superficie); setAgent(choice.agent); setModel(choice.model.id); setEffort(level); });
    return level;
  }
  function installEffects() {
    if (installed || disposed) return;
    installed = true;
    // App.tsx initializes composerMachine after installEffects(); seed initial scope in the first effect to avoid TDZ.
    createEffect(() => {
      if (!disposed && lastScopeKey === undefined) syncScope();
    });
    createEffect(on([composerMachine, workspaceActivo], () => {
      if (disposed) return;
      const changed = syncScope();
      if (!connected() || !workspaceActivo() || isNoMachines()) return;
      if (!changed && (superficiesEnVuelo?.revision === composerRevision || (surfacesSettledRevision === composerRevision && untrack(superficies) !== null))) {
        void providersLoader.refresh();
        return;
      }
      void cargarSuperficies(false, false);
      void providersLoader.refresh();
    }, { defer: true }));
    createEffect(on(connected, (isConnected, wasConnected) => {
      if (disposed || !isConnected || wasConnected === true || isNoMachines() || !workspaceActivo()) return;
      syncScope();
      if (surfacesSettledRevision === composerRevision && untrack(superficies) !== null) return;
      void cargarSuperficies(false, false);
      void providersLoader.refresh();
      slashCommands.refreshIfWanted(agent());
    }, { defer: true }));
    createEffect(on(deps.scope.machineOn, (encendida, antes) => {
      if (disposed || isNoMachines()) return;
      if (encendida === false) {
        if (!untrack(surfacesConfirmed) && !untrack(superficies)?.some((s) => s.usable)) {
          hydrateFromCache(untrack(composerMachine), untrack(workspaceActivo));
        }
        return;
      }
      if (!encendida || antes === true) return;
      if (connected() && workspaceActivo()) {
        void cargarSuperficies(false, true);
        void providersLoader.refresh(true);
      } else {
        surfacesSettledRevision = -1;
      }
    }, { defer: true }));
    let lastAvailability = machineAvailability().kind;
    createEffect(on(() => machineAvailability().kind, (kind) => {
      const prev = lastAvailability;
      lastAvailability = kind;
      if (disposed || kind === prev) return;
      if (kind === "no_machines") {
        composerRevision++;
        superficiesEnVuelo = null;
        providersLoader.clear();
        creditsRetry.cancel();
        catalogosEnVuelo.clear();
        batch(() => {
          setSuperficies([]); setSurfacesConfirmed(true); setAgents([]); setModos([]);
          setCliCommands([]); setSkills([]); setSideCommand(null);
        });
        return;
      }
      if (prev === "no_machines" && (kind === "ready" || kind === "offline")) {
        surfacesSettledRevision = -1;
        setSurfacesConfirmed(false);
        if (kind === "offline") {
          hydrateFromCache(untrack(composerMachine), untrack(workspaceActivo));
        } else if (connected() && workspaceActivo()) {
          void cargarSuperficies(false, false);
          void providersLoader.refresh();
          slashCommands.refreshIfWanted(agent());
        }
      }
    }, { defer: true }));

    createEffect(on(agent, (a) => void cargarModelos(a)));
    const cargarModos = createPermissionModesLoader({
      rpc, isDisposed: () => disposed, agent, machine: composerMachine, workspace: workspaceActivo,
      session: sessionId, modo, workspaceMode, defaultMode: DEFAULT_PERMISSION_MODE, options, modoInicial, setModos, setModo, queries,
    });
    createEffect(on([agent, composerMachine, workspaceActivo], () => cargarModos()));

    createEffect(on(workspaceMode, startWithWorkspaceMode, { defer: true }));

    createEffect(
      on([superficies, agent, model, models, sessionId], ([sups, a, m, cat, sesion]) => {
        if (disposed || !sups) return;
        if (!sesion) {
          // Chat nuevo (incluido un encargado sin mensajes): nunca arranca en un proveedor sin cuenta
          // ni cae al paso 4 de `surfaceOf`. Si el proveedor pedido no tiene superficie usable, toma
          // la primera usable disponible (normalmente Danil).
          const candidateId = a ? superficieDe(sups, a, m, cat?.models ?? [], superficie()) : undefined;
          const candidate = candidateId ? sups.find((s) => s.id === candidateId) : undefined;
          if (candidate?.usable) {
            if (candidate.id !== superficie()) setSuperficie(candidate.id);
            return;
          }
          const primera = sups.find((s) => s.usable);
          batch(() => usarPrimera(primera, a));
          return;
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
      const refrescar = () => { void cargarSuperficies(false, true); };
      window.addEventListener("harness:consentimiento", refrescar);
      onCleanup(() => window.removeEventListener("harness:consentimiento", refrescar));
      if (typeof document === "undefined") return;
      // La persona va a escribir: tocar o teclear en un composer (`data-composer`) trae el menú de `/`.
      const intent = (event: Event) => { if (!slashCommands.isWanted() && (event.target as Element | null)?.closest?.("[data-composer]")) slashCommands.want(); };
      for (const type of ["pointerdown", "keydown", "input"]) document.addEventListener(type, intent, true);
      onCleanup(() => { for (const type of ["pointerdown", "keydown", "input"]) document.removeEventListener(type, intent, true); });
    });
    createEffect(on([agent, composerMachine, workspaceActivo], ([a]) => slashCommands.refreshIfWanted(a)));
    // Una tarea abierta pinta su conversación, y los chips de `/comando` de sus mensajes salen de este menú.
    createEffect(on(sessionId, (session) => { if (session && !slashCommands.isWanted()) slashCommands.want(); }));
  }
  // Función derivada (no `createMemo` síncrono): `App.tsx` inicializa `composerMachine` después de crear el store.
  const canSendWithoutSurfaces = () =>
    !isNoMachines() && !surfacesConfirmed() && !superficies()?.some((s) => s.usable) && (deps.scope.machineWakes?.() ?? false);
  const effortForTurn = () => effort() || models()?.models.find(option => option.id === model())?.default_effort || null;
  /**
   * Tras despertar una VM detenida en un navegador frío, valida en vivo las
   * superficies y el catálogo de modelos del proveedor elegido antes de emitir `send_message`.
   */
  async function resolveAfterWake(): Promise<
    | { provider: string; model: string | null; effort: string | null }
    | { noAccount: true }
    | null
  > {
    if (disposed || isNoMachines()) return null;
    // En arranque frío con VM apagada el workspace activo puede seguir `null` hasta que el motor responda `list_workspaces`.
    // Fijarlo en el enrutador antes evita esperar 10 s en `window-context.ts`; `harness:workspace` se emite AL FINAL
    // para no disparar `syncScope()` / `composerRevision++` mientras las lecturas vivas siguen en vuelo.
    let ws = untrack(workspaceActivo);
    let hydratedWorkspace = false;
    if (!ws) {
      const startup = await rpc<{ active?: string | null; workspaces?: { id: string }[] }>("list_workspaces", {}).catch(() => null);
      ws = startup?.active ?? startup?.workspaces?.[0]?.id ?? null;
      if (ws) {
        await rpc("set_active_workspace", { id: ws }).catch(() => null);
        hydratedWorkspace = true;
      }
    }
    const machine = untrack(composerMachine);
    const routed = options(ws);
    let liveSurfaces: Superficie[];
    let liveAnswered = false;
    try {
      liveSurfaces = await withLastAnswer(
        machine,
        "list_surfaces",
        async () => {
          const live = await read(engineQueryKeys.surfaces(machine, ws), () => rpc<Superficie[]>("list_surfaces", {}, routed), ENGINE_STALE_MS.surfaces, true);
          liveAnswered = true;
          return live;
        },
        ws,
      );
    } catch {
      return null;
    }
    if (disposed || !liveAnswered) return null;
    const kept = keepsChosen(liveSurfaces) ? liveSurfaces.find((s) => s.id === untrack(superficie)) : undefined;
    const usable = kept ?? liveSurfaces.find((s) => s.usable);
    if (!usable) {
      batch(() => {
        setSuperficies(liveSurfaces);
        setSurfacesConfirmed(true);
        setSuperficie("");
        setModel("");
        setEffort("");
      });
      // No emitir `harness:workspace` aquí: el borrador se restaura inmediatamente en `send-gates.ts`
      // y un `aplicar()` asíncrono del cambio `null -> ws` pisaría el texto restaurado en la caja.
      return { noAccount: true };
    }
    let cat: AgentModels | null = null;
    try {
      cat = await withLastAnswer(
        machine,
        `list_models:${usable.provider}`,
        () => read(engineQueryKeys.models(machine, ws, usable.provider), () => rpc<AgentModels>("list_models", { provider: usable.provider }, routed), ENGINE_STALE_MS.models, true),
        ws,
      );
    } catch {
      cat = untrack(catalogos)[usable.provider] ?? null;
    }
    if (disposed) return null;
    const disponibles = (cat?.models ?? []).filter((m) => esDe(usable, m));
    const currentModel = untrack(model);
    const resolvedModel =
      (currentModel && disponibles.some((m) => m.id === currentModel) ? currentModel : null) ??
      modeloPredeterminadoDe(usable, disponibles)?.id ??
      (currentModel || null);
    if (!kept) chosenByDanil = true;
    batch(() => {
      setSuperficies(liveSurfaces);
      setSurfacesConfirmed(true);
      setSuperficie(usable.id);
      if (cat) setCatalogos((actuales) => ({ ...actuales, [usable.provider]: cat }));
      if (usable.provider !== untrack(agent)) setAgent(usable.provider);
      if (resolvedModel && resolvedModel !== untrack(model)) setModel(resolvedModel);
    });
    const resolvedEffort = untrack(effort) || cat?.models.find((o) => o.id === resolvedModel)?.default_effort || null;
    if (hydratedWorkspace && typeof window !== "undefined") window.dispatchEvent(new Event("harness:workspace"));
    void providersLoader.refresh(true);
    return {
      provider: usable.provider,
      model: resolvedModel,
      effort: resolvedEffort,
    };
  }
  return {
    agents, agent, superficies, superficie, surfacesConfirmed, canSendWithoutSurfaces, catalogos, models, modelosParaAgentes, model, effort, modo, modos, skills, cliCommands, sideCommand,
    menu: menuDeSuperficies, options, installEffects, refreshProviders: (fresh = true) => providersLoader.refresh(fresh), startNewDraft: startWithWorkspaceMode,
    refreshSurfaces: cargarSuperficies, resolveAfterWake, refreshCommands: (a: string) => slashCommands.refreshIfWanted(a, true), wantCommands: slashCommands.want, readModels: cargarModelos,
    snapshot: (): ComposerConfiguration => ({ agent: agent(), surface: superficie(), model: model(), effort: effort(), ...(chosenByDanil ? { auto: true } : {}) }),
    effortForTurn,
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
    unavailable: () => { if (!disposed) { setSurfacesConfirmed(false); setSuperficies((antes) => antes ?? []); } },
    dispose: () => {
      disposed = true; composerRevision++; superficiesEnVuelo = null; providersLoader.clear(); creditsRetry.cancel(); catalogosEnVuelo.clear();
      if (!deps.queries) for (const d of COMPOSER_ENGINE_DOMAINS) invalidateEngineDomain(queries, d);
    },
  };
}
