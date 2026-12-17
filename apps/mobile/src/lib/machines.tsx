import { ALPHA_DEMO, demoDenied } from "./alpha-mode";
import type { Answer, Computer } from "../../../../packages/platform-client/src/api.ts";
import { placeWorkspaces, type EdgeWorkspace } from "./edge-workspaces";
import { type EngineEvent, type WorkspaceAttention, mergeAttention } from "@danil/protocol";
import { store } from "./store";
import { clearAllSliceStorage, sliceStorage } from "./sliceStorage";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import { useAccount } from "./account";
import { BRIDGE_ENABLED, BRIDGE_WITHOUT_ACCOUNT, loadPairing, savePairing } from "./bridge";
import { type Notice, attentionOf, noticer, recentTurns } from "./engine";
import { cooldown, singleflight } from "./focusGate";
import { latestFailureSentence } from "./failureNotice";
import { type AccountFleet, type Host, type Pairing, accountFleet, bridgeHost } from "./hosts";
import type { TaskMachine } from "./task-machine";
import { taskHostOf } from "./task-host";
import { isMachinesContextReady, shouldRetryMachinesRead } from "./authGuard";
import { t } from "./i18n";
import { retryingRead } from "./reload";

/** `context`: el de la máquina que habló; una pantalla compara máquina y contexto, nunca solo el id (SEC-3). */
type Listener = (host: string, events: EngineEvent[], gap: boolean, context?: string) => void;

/**
 * Lo que dijo `/v1/computers`, o que el relay detuvo las sesiones por la licencia
 * (`license`: Terminus de pago; la lista ya no la pide). La licencia y el error no se
 * confunden con «no tienes máquinas».
 */
export type Fleet = "loading" | "ok" | "license" | "no_account" | "error" | "signed_out";

type Machines = {
  ready: boolean;
  contextReady: boolean;
  fleet: Fleet;
  /** Las máquinas de la persona y, si está emparejado, el Terminus de la red. */
  hosts: Host[];
  /**
   * La máquina `id`. Con `workspace` (la ruta de una tarea), la de la organización de esa tarea: la de la lista si el
   * workspace es de la organización activa, la fijada con el contexto de su organización si se resolvió bajo demanda,
   * y ninguna mientras no se sepa (nunca el enlace de otra organización, SEC-3).
   */
  hostOf: (id: string, workspace?: string) => Host | undefined;
  /**
   * La pantalla de una tarea fija su máquina mientras está abierta (devuelve con qué soltarla). Si la máquina no está
   * en la flota (es de otra organización de la persona), la resuelve bajo demanda con una lectura de su contexto
   * (`task-machine.ts`); si no es suya, sigue sin máquina. Nunca cambia la organización activa.
   */
  holdTask: (id: string, workspace: string) => () => void;
  /** Las máquinas de tareas que se están resolviendo bajo demanda: la tarea dice «cargando», no «no está». */
  resolving: ReadonlySet<string>;
  /** Los workspaces de la cuenta (`GET /v1/workspaces`), con sus máquinas apagadas o no; `null` si el plano de control no los dice. */
  /** El catálogo del borde, con el rol de la persona en cada workspace. */
  registry: EdgeWorkspace[] | null;
  /** Un límite de la sesión: hay que elegir organización, o esa organización no dio acceso a un espacio. */
  access: "organization" | "workspace" | null;
  /** La máquina por omisión para tareas nuevas: la última usada, la VM administrada o la primera. */
  preferred: (eligible: Host[]) => Host | null;
  rememberMachine: (id: string) => void;
  pairing: Pairing | null;
  pair: (pairing: Pairing | null) => Promise<void>;
  reloadComputers: () => Promise<void>;
  /** «Reintentar» del aviso de licencia: reabre las sesiones detenidas y relee la lista. */
  retryLicense: () => void;
  /** Atención por máquina: `hostId → workspaces`. */
  attention: Record<string, WorkspaceAttention[]>;
  activity: { notice: Notice; at: number }[];
  /** Por qué se detuvo, `host/sesión` → frase. Lo lee la campana. */
  reasonOf: (key: string) => string | undefined;
  titleOf: (key: string) => string | undefined;
  rememberTitles: (entries: [string, string][]) => void;
  subscribe: (listener: Listener) => () => void;
  /** Cambia cuando una máquina cambia de estado: para repintar. */
  tick: number;
};

const Context = createContext<Machines | null>(null);

export function useMachines() {
  const value = useContext(Context);
  if (!value) throw new Error("useMachines outside MachinesProvider");
  return value;
}

/** Como `useMachines`, sin exigir el proveedor. */
export function useMachinesMaybe() {
  return useContext(Context);
}

const LAST = "danil.machine.last";

function sayFailure(key: string, vars?: Record<string, string | number>) {
  return t(key as Parameters<typeof t>[0], vars);
}

/** La frase del turno guardado. Una sola lectura: si todavía no está, queda el aviso genérico. No enciende la máquina. */
async function failureReason(host: Host, notice: Notice): Promise<string> {
  if (notice.state !== "failed" || !notice.folder) return "";
  try {
    const turns = await recentTurns(host, notice.workspace, notice.folder, notice.session);
    return latestFailureSentence(turns, sayFailure) ?? "";
  } catch {
    return "";
  }
}

/** Un plano de control que aún no contesta la lista se vuelve a leer solo, con espera creciente (regla 10). */
const RETRY_FIRST_MS = 5_000;
// Ventana mínima entre recargas de la lista por volver al frente.
const RETURN_COOLDOWN_MS = 30_000;
const RETRY_MAX_MS = 5 * 60_000;

const demoHost: Host = {
  id: "demo-host", label: t("alpha.machine_demo"), kind: "computer", managed: false,
  linked: new Set(["demo-workspace"]), power: () => "off", canAct: () => "asleep",
  onChange: () => () => {}, onEvents: () => () => {},
  call: async () => { throw demoDenied(); }, wake: async () => { throw demoDenied(); }, close: () => {},
};

export function MachinesProvider({ children, active = true }: { children: ReactNode; active?: boolean }) {
  const account = useAccount();
  if (ALPHA_DEMO) return <Context.Provider value={{ ready: true, contextReady: true, fleet: "ok", hosts: [demoHost], hostOf: (id) => id === demoHost.id ? demoHost : undefined, holdTask: () => () => {}, resolving: new Set(), registry: null, access: null, preferred: () => demoHost, rememberMachine: () => {}, pairing: null, pair: async () => { throw demoDenied(); }, reloadComputers: async () => {}, retryLicense: () => {}, attention: {}, activity: [], reasonOf: () => undefined, titleOf: () => undefined, rememberTitles: () => {}, subscribe: () => () => {}, tick: 0 }}>{children}</Context.Provider>;
  return <LiveMachinesProvider key={account.session?.user.id ?? "signed-out"} active={active}>{children}</LiveMachinesProvider>;
}

function LiveMachinesProvider({ children, active }: { children: ReactNode; active: boolean }) {
  const account = useAccount();
  const signedIn = active && account.ready && Boolean(account.session);
  const [computers, setComputers] = useState<Computer[]>([]);
  const [registry, setRegistry] = useState<EdgeWorkspace[] | null>(null);
  const [access, setAccess] = useState<"organization" | "workspace" | null>(null);
  const [fleet, setFleet] = useState<Fleet>("loading");
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [pairingLoaded, setPairingLoaded] = useState(false);
  const [hosts, setHosts] = useState<Host[]>([]);
  const [tick, setTick] = useState(0);
  /** Cambia cuando una tarea fija o suelta la máquina de otra organización: la lista de máquinas se rehace. */
  const [pinned, setPinned] = useState(0);
  const [attention, setAttention] = useState<Record<string, WorkspaceAttention[]>>({});
  const [activity, setActivity] = useState<{ notice: Notice; at: number }[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const reasonsRef = useRef(reasons);
  const triedReason = useRef(new Set<string>());
  const rememberReason = useCallback((key: string, reason: string) => {
    if (!reason || reasonsRef.current[key] === reason) return;
    const next = { ...reasonsRef.current, [key]: reason };
    reasonsRef.current = next;
    setReasons(next);
  }, []);
  const [last, setLast] = useState<string | null>(null);
  const listeners = useRef(new Set<Listener>());
  const titles = useRef(new Map<string, string>());

  const signedInAs = account.session?.user.id;
  const plane = account.plane;
  const requiresRegistry = plane.limitToRegistry || Boolean(plane.taskMachine);

  useEffect(() => {
    if (!active) { setPairing(null); setPairingLoaded(true); return; }
    void loadPairing().then((saved) => {
      setPairing(BRIDGE_ENABLED ? saved : null);
      setPairingLoaded(true);
    });
    void store.get(LAST).then(setLast);
  }, [active]);

  // La lista se relee sola mientras el plano de control no la tenga (404/501) o no conteste (`reload.ts`).
  const reader = useMemo(() => {
    type Read = { answer: Answer<Computer[]>; workspaces: Answer<EdgeWorkspace[]> | null; access: "organization" | "workspace" | null };
    const sameComputers = (old: Computer[], next: Computer[]) => {
      const linked = (computer: Computer) => JSON.stringify(computer.workspaces ?? null);
      return (
        old.length === next.length &&
        old.every((computer, index) => computer.computer_id === next[index].computer_id && computer.provider === next[index].provider && computer.name === next[index].name && linked(computer) === linked(next[index]))
      );
    };
    return retryingRead<Read | null>(
      async () => {
        if (!signedIn) return null;
        const [answer, workspaces] = await Promise.all([
          plane.computers().catch((): Answer<Computer[]> => ({ kind: "error", status: null })),
          plane.workspaces().catch(() => null),
        ]);
        const blocked = (code: string | undefined) => code === "organization_selection_required";
        const access =
          (answer.kind === "error" && blocked(answer.code)) || (workspaces?.kind === "error" && blocked(workspaces.code))
            ? "organization"
            : workspaces?.kind === "error" && workspaces.code === "no_workspace_access"
              ? "workspace"
              : null;
        return { answer, workspaces, access };
      },
      (read) => {
        if (!read) {
          setComputers([]);
          setRegistry(null);
          setAccess(null);
          setFleet("signed_out");
          return;
        }
        const { answer, workspaces, access } = read;
        const applyComputers = (next: Computer[]) => {
          machinesFleetRef.current?.observe(next);
          setComputers((old) => (sameComputers(old, next) ? old : next));
        };
        setAccess(access);
        if (access === "organization") {
          setRegistry([]);
          setComputers([]);
          setFleet("ok");
          return;
        }
        const listed = answer.kind === "ok" ? answer.value : [];
        if (access === "workspace") {
          setRegistry([]);
          if (answer.kind === "ok") {
            setFleet("ok");
            applyComputers(placeWorkspaces([], listed).machines);
          } else if (answer.kind === "license" || answer.kind === "no_account") setFleet(answer.kind);
          else if (answer.kind !== "unauthorized") setFleet("error");
          return;
        }
        // Un plano de control sin el registro, o un fallo de red, deja la lista de antes.
        if (workspaces?.kind === "ok") {
          const placed = plane.limitToRegistry ? placeWorkspaces(workspaces.value, listed) : null;
          const registryValue = placed ? placed.registry : workspaces.value;
          setRegistry((old) => (JSON.stringify(old) === JSON.stringify(registryValue) ? old : registryValue));
          if (answer.kind === "ok") {
            setFleet("ok");
            applyComputers(placed ? placed.machines : answer.value);
          }
        } else if (answer.kind === "ok") {
          setFleet("ok");
          applyComputers(answer.value);
        }
        if (answer.kind === "license" || answer.kind === "no_account") {
          void clearAllSliceStorage();
          setFleet(answer.kind);
        } else if (answer.kind === "unauthorized") {
          void clearAllSliceStorage();
        } else if (answer.kind === "error") setFleet("error");
      },
      { retry: (read) => shouldRetryMachinesRead(read, requiresRegistry), first: RETRY_FIRST_MS, max: RETRY_MAX_MS },
    );
  }, [signedIn, plane, requiresRegistry]);
  const reloadComputers = reader.run;

  useEffect(() => {
    if (signedIn) setFleet("loading");
    void reloadComputers();
    // Al volver al frente, la lista (y su estado) puede haber cambiado. Nunca enciende nada.
    // Con ventana mínima desde la carga anterior: las ráfagas de foco no recargan.
    const gate = cooldown(RETURN_COOLDOWN_MS);
    gate.mark();
    const sub = AppState.addEventListener("change", (state) => state === "active" && gate.hit() && void reloadComputers());
    return () => {
      sub.remove();
      reader.stop();
    };
  }, [signedIn, reader, reloadComputers]);

  // Una sola flota por sesión de Danil (`@danil/fleet`), como el escritorio y la web: una sesión de relay por computadora.
  const machinesFleetRef = useRef<AccountFleet | null>(null);
  const [machinesFleet, setMachinesFleet] = useState<AccountFleet | null>(null);
  const activeOrgId = account.organizations?.state.kind === "ready" ? account.organizations.state.active : null;
  // Exige frontera explícita `(org, persona)`: sin organización lista nunca persiste rebanadas en disco.
  const storageScope = activeOrgId && account.session?.user.id
    ? `${activeOrgId}:${account.session.user.id}`
    : null;
  useEffect(() => {
    if (!signedIn) {
      void clearAllSliceStorage();
      machinesFleetRef.current = null;
      return setMachinesFleet(null);
    }
    let made: AccountFleet | null = null;
    let gone = false;
    // M reconexiones simultáneas comparten una sola lectura de `plane.computers()`; se reinicia con la sesión o el plano.
    const listing = singleflight(() => plane.computers());
    void sliceStorage(storageScope).then((storage) => {
      if (gone) return;
      made = accountFleet({
        ...plane.relay,
        onUnauthorized: () => {
          void clearAllSliceStorage();
          void account.unauthorized();
        },
        // Fijar, archivar o cerrar una sesión no son intenciones del relay: la VM se enciende por aquí.
        wake: plane.wake,
        beforeReconnect: (computer, context) => async () => {
          // La máquina de una tarea de otra organización no está en esta lista: la decide su ticket (403 la suelta).
          if (context && context !== (plane.scope ?? undefined)) return true;
          const answer = await listing();
          if (answer.kind === "license" || answer.kind === "no_account") {
            void clearAllSliceStorage();
            setFleet(answer.kind);
          } else if (answer.kind === "unauthorized") {
            void clearAllSliceStorage();
          }
          if (answer.kind === "ok" && !answer.value.some((c) => c.computer_id === computer)) return false;
          return answer.kind !== "license" && answer.kind !== "no_account" && answer.kind !== "unauthorized";
        },
        storage,
        storageScope,
        // La máquina de una tarea de otra organización se soltó (401/403 o su contexto salió): la lista se rehace.
        onRevoked: () => setPinned((n) => n + 1),
      });
      machinesFleetRef.current = made;
      setMachinesFleet(made);
    });
    // Al irse al fondo se guarda lo último de cada máquina.
    const sub = AppState.addEventListener("change", (state) => state !== "active" && made?.flush());
    // Un contexto que salió del conjunto de sesiones suelta al momento la máquina que una tarea fijaba con él.
    const stopSessions = plane.onSessionContexts?.((contexts) => made?.prune(contexts));
    return () => { gone = true; machinesFleetRef.current = null; sub.remove(); stopSessions?.(); made?.close(); };
  }, [signedIn, plane, account.unauthorized, storageScope]);

  // Las computadoras de la cuenta en la flota (altas y bajas en vivo) y el bridge si está emparejado.
  useEffect(() => {
    // En el orden de la web: las administradas primero; la primera encabeza un workspace compartido.
    const next: Host[] = active && machinesFleet ? machinesFleet.set(computers, plane.scope ?? undefined) : [];
    // Sin la sesión de Danil no se sincroniza: el bridge también la pide, salvo el lab sin cuenta.
    if (active && pairing && (signedIn || BRIDGE_WITHOUT_ACCOUNT)) next.push(bridgeHost(pairing, t("machines.network")));
    setHosts(next);
    const unsubscribe = next.flatMap((host) => {
      const notices = noticer(host.id);
      const refreshAttention = () =>
        void attentionOf(host).then((list) => {
          notices.reset(list);
          setAttention((old) => ({ ...old, [host.id]: list }));
        });
      refreshAttention();
      return [
        host.onChange(() => {
          setTick((n) => n + 1);
          if (host.power() === "on") refreshAttention();
        }),
        host.onEvents((events, gap) => {
          if (gap) refreshAttention();
          for (const event of events) {
            if (event.name === "attention" && Array.isArray(event.payload)) {
              // Lista entera o una entrada suelta (`mergeAttention`).
              setAttention((old) => ({ ...old, [host.id]: mergeAttention(old[host.id] ?? [], event.payload as WorkspaceAttention[]) }));
            }
            for (const notice of notices.take(event)) {
              setActivity((old) => [{ notice, at: Date.now() }, ...old].slice(0, 100));
              const key = `${notice.host}/${notice.session}`;
              void failureReason(host, notice).then((sentence) => {
                if (sentence) rememberReason(key, sentence);
              });
            }
          }
          for (const listener of listeners.current) listener(host.id, events, gap, host.context);
        }),
      ];
    });
    return () => {
      for (const off of unsubscribe) off();
      // Las computadoras las cierra la flota cuando dejan la cuenta; el bridge, aquí.
      for (const host of next) if (host.kind === "bridge") host.close();
    };
  }, [active, machinesFleet, computers, pairing, signedIn, rememberReason, plane]);

  // Lo que ya estaba detenido al abrir: la campana también dice por qué. Una lectura por tarea.
  useEffect(() => {
    for (const host of hosts) {
      for (const workspace of attention[host.id] ?? []) {
        for (const task of workspace.tasks) {
          if (task.state !== "failed" || !task.project) continue;
          const key = `${host.id}/${task.session}`;
          if (reasonsRef.current[key] || triedReason.current.has(key)) continue;
          triedReason.current.add(key);
          void recentTurns(host, workspace.workspace, task.project, task.session)
            .then((turns) => {
              const reason = latestFailureSentence(turns, sayFailure);
              if (reason) rememberReason(key, reason);
            })
            .catch(() => {});
        }
      }
    }
  }, [attention, hosts, rememberReason]);

  const pair = useCallback(async (next: Pairing | null) => {
    await savePairing(next);
    setPairing(next);
  }, []);

  const rememberMachine = useCallback((id: string) => {
    setLast(id);
    void store.set(LAST, id);
  }, []);

  const preferred = useCallback(
    (eligible: Host[]) => {
      const remembered = eligible.find((h) => h.id === last);
      if (remembered) return remembered;
      // La regla de `defaultComputer`: la VM administrada, si no la primera.
      return eligible.find((h) => h.managed) ?? eligible[0] ?? null;
    },
    [last],
  );

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);
  const rememberTitles = useCallback((entries: [string, string][]) => {
    for (const [key, title] of entries) titles.current.set(key, title);
  }, []);
  const titleOf = useCallback((key: string) => titles.current.get(key), []);
  const reasonOf = useCallback((key: string) => reasons[key], [reasons]);
  /** La máquina de la tarea (`id`, `workspace`) de otra organización, con el contexto con que se resolvió y se fijó. */
  // `count`: cuántas pantallas montadas la piden (dos tareas de la misma máquina y workspace comparten la entrada).
  const [taskHosts, setTaskHosts] = useState<ReadonlyMap<string, { machine: string; context: string; count: number }>>(new Map());
  const taskKey = (id: string, workspace: string) => `${id}\0${workspace}`;
  /** El workspace es de la organización activa: está en el directorio `/v1/workspaces` ya leído (o no hay directorio). */
  // Por el borde, mientras el directorio no llega no se sabe: ni la de la lista ni una lectura (se espera al directorio).
  const ofActive = useCallback((workspace: string): boolean | null => (registry ? registry.some((row) => row.id === workspace) : plane.taskMachine ? null : true), [registry, plane]);
  // `hosts` solo trae las de la organización activa (y el bridge); las de otra organización se piden por la tarea.
  const hostOf = useCallback(
    (id: string, workspace?: string) =>
      taskHostOf(
        {
          hosts,
          listedContext: plane.scope ?? undefined,
          ofActive,
          resolved: (machine, ws) => taskHosts.get(taskKey(machine, ws))?.context,
          pinnedHost: (machine, context) => machinesFleet?.pinnedHost(machine, context),
        },
        id,
        workspace,
      ),
    // `pinned` cambia cuando una fijación se suelta (401/403, su contexto salió): la tarea deja de ver ese `Host`.
    [hosts, taskHosts, ofActive, machinesFleet, pinned, plane],
  );
  // Los eventos de las máquinas fijadas por tareas de otra organización llegan a quien escucha con su contexto,
  // sin pasar por la atención ni los avisos de la organización activa.
  useEffect(() => {
    if (!machinesFleet) return;
    const offs = [...taskHosts.values()].flatMap(({ machine, context }) => {
      const host = machinesFleet.pinnedHost(machine, context);
      if (!host) return [];
      return [
        host.onChange(() => setTick((n) => n + 1)),
        host.onEvents((events, gap) => {
          for (const listener of listeners.current) listener(host.id, events, gap, host.context);
        }),
      ];
    });
    return () => {
      for (const off of offs) off();
    };
  }, [machinesFleet, taskHosts, pinned]);
  const hostsRef = useRef(hosts);
  hostsRef.current = hosts;
  const hasHosts = hosts.length > 0;
  const resolving = useRef(new Map<string, Promise<TaskMachine | null>>());
  const [resolvingIds, setResolvingIds] = useState<ReadonlySet<string>>(new Set());
  const holdTask = useCallback(
    (id: string, workspace: string) => {
      // La tarea es de la organización activa: su máquina de la lista se fija mientras está abierta.
      const active = workspace ? ofActive(workspace) : true;
      if (active === null) return () => {};
      if (active) {
        const listed = hostsRef.current.find((h) => h.id === id);
        return listed?.hold?.() ?? (() => {});
      }
      const fleetNow = machinesFleet;
      if (!fleetNow || !plane.taskMachine) return () => {};
      let held: { machine: string; context: string } | null = null;
      let gone = false;
      const key = taskKey(id, workspace);
      // Una sola lectura por máquina y workspace aunque la pantalla se monte dos veces; cada quien fija la suya.
      let run = resolving.current.get(key);
      if (!run) {
        run = plane.taskMachine(id, workspace).catch(() => null);
        resolving.current.set(key, run);
        setResolvingIds((old) => new Set([...old, id]));
        void run.finally(() => {
          resolving.current.delete(key);
          setResolvingIds((old) => new Set([...old].filter((other) => other !== id)));
        });
      }
      void run.then((found) => {
        if (!found || gone) return;
        fleetNow.pin(found.computer, found.context, found.org);
        held = { machine: id, context: found.context };
        setTaskHosts((old) => {
          const known = old.get(key);
          return new Map([...old, [key, { machine: id, context: found.context, count: (known?.context === found.context ? known.count : 0) + 1 }]]);
        });
        setPinned((n) => n + 1);
      });
      return () => {
        gone = true;
        if (!held) return;
        fleetNow.unpin(held.machine, held.context);
        setTaskHosts((old) => {
          const known = old.get(key);
          if (!known || known.context !== held?.context) return old;
          const next = new Map(old);
          if (known.count > 1) next.set(key, { ...known, count: known.count - 1 });
          else next.delete(key);
          return next;
        });
        setPinned((n) => n + 1);
      };
    },
    [machinesFleet, plane, ofActive, hasHosts],
  );

  const retryLicense = useCallback(() => {
    machinesFleet?.retry();
    void reloadComputers();
  }, [machinesFleet, reloadComputers]);
  // El relay detiene la sesión (`license_required`) aunque `/v1/computers` conteste: el
  // aviso sale de la flota. `tick` cambia cuando una sesión se detiene o vuelve.
  const fleetState: Fleet = fleet === "ok" && machinesFleet?.license() ? "license" : fleet;

  const value = useMemo<Machines>(
    () => ({
      ready: account.ready && pairingLoaded,
      contextReady: isMachinesContextReady({
        signedIn,
        fleet,
        hasFleet: Boolean(machinesFleet),
        allHostsMounted: computers.every((computer) => hosts.some((host) => host.id === computer.computer_id)),
        requiresRegistry,
        registryLoaded: registry !== null,
        access,
      }),
      fleet: fleetState,
      hosts,
      hostOf,
      holdTask,
      resolving: resolvingIds,
      registry,
      access,
      preferred,
      rememberMachine,
      pairing,
      pair,
      reloadComputers,
      retryLicense,
      attention,
      activity,
      reasonOf,
      titleOf,
      rememberTitles,
      subscribe,
      tick,
    }),
    [account.ready, pairingLoaded, signedIn, fleet, machinesFleet, computers, requiresRegistry, fleetState, retryLicense, hosts, hostOf, holdTask, resolvingIds, registry, access, preferred, rememberMachine, pairing, pair, reloadComputers, attention, activity, reasonOf, titleOf, rememberTitles, subscribe, tick],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
