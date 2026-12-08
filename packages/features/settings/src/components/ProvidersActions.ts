import { createEffect, on, onCleanup, onMount } from "solid-js";
import { isNoMachines, machineAvailability } from "../../../../host/src/platform.ts";
import { attachRepo, gitHostProjects } from "../queries/engine-git";
import { asFailure } from "../../../../ui/src/Failure";
import { listGitHosts } from "../../../../session/src/gitHosts.ts";
import { type Provider, type ProyectoRemoto, rankOf } from "./ProvidersModel";
import type { ProvidersProps } from "./ProvidersView";
import type { createProveedores } from "./ProvidersState";
import { isCalmMachineFailure, isCalmMachinePhase } from "../model/settings-machine-state";
import { ensureMachineReady, onMachineReady, useSettingsMachinePhase } from "../queries/machine-ready";

const GITHUB_ACCOUNT_ONLY: Provider = {
  id: "github",
  name: "GitHub",
  connected: null,
  unverified: null,
  browser_login: false,
  select_area: false,
  fields: [],
  token_label: "",
  token_url: null,
  setup_url: null,
  source: null,
} as unknown as Provider;

export function createAccionesDeProveedores(props: ProvidersProps, proveedores: ReturnType<typeof createProveedores>) {
  const { setCargando, setLista, resolveScope, setFallo, lista, montajes, actualizarAcceso, ocupado, setRepos, verAreas, comprobado, setComprobado, comprobar, abierta, setAbierta, repos, setOcupado, setFallas, setTrayendo, setTraidos } = proveedores;
  const machinePhase = useSettingsMachinePhase(() => props.maquinas);
  async function cargar() {
    if (isNoMachines()) {
      setLista([GITHUB_ACCOUNT_ONLY]);
      setFallo(null);
      setCargando(false);
      return;
    }
    // Con la máquina apagada o encendiéndose, GitHub Account corre por el borde: se pinta al instante sin esperar al motor.
    if (isCalmMachinePhase(machinePhase()) && lista() === null) {
      setLista([GITHUB_ACCOUNT_ONLY]);
      setCargando(false);
    } else if (lista() === null) {
      setCargando(true);
    }
    try {
      setLista(await listGitHosts<Provider>(await resolveScope()));
      setFallo(null);
    } catch (e) {
      if (isNoMachines() || isCalmMachineFailure(e, machinePhase())) {
        // GitHub Account corre por el borde: nunca se oculta si la VM está apagada.
        if (lista() === null) setLista([GITHUB_ACCOUNT_ONLY]);
        setFallo(null);
        return;
      }
      // Cargando, vacío y error son tres pantallas distintas: dejar la lista
      // vacía haría que el catálogo apareciera como si no hubiera proveedores.
      setLista(null);
      setFallo(asFailure(e));
    } finally {
      setCargando(false);
    }
  }

  onMount(() => {
    void cargar();
  });

  let lastAvailability = machineAvailability().kind;
  createEffect(on(() => machineAvailability().kind, (kind) => {
    const prev = lastAvailability;
    lastAvailability = kind;
    if (kind === prev) return;
    if (kind === "no_machines") {
      setLista([GITHUB_ACCOUNT_ONLY]);
      setFallo(null);
      setCargando(false);
      return;
    }
    if (prev === "no_machines" && (kind === "ready" || kind === "offline")) void cargar();
  }, { defer: true }));

  onMachineReady(() => props.maquinas, () => void cargar());

  onMount(() => {
    const refresh = () => {
      for (const p of lista() ?? []) {
        if (p.id === "github") continue;
        if (montajes()[p.id]) void actualizarAcceso(p.id);
        else if (p.connected && p.select_area && !ocupado()[p.id]) {
          setRepos({});
          void verAreas(p.id);
        }
      }
    };
    window.addEventListener("focus", refresh);
    onCleanup(() => window.removeEventListener("focus", refresh));
  });

  // Revalidar al abrir: "conectado" tiene que ser algo comprobado hoy y no algo
  // que se dijo una vez. Un token revocado se descubre aquí, no cuando alguien
  // intente usarlo.
  //
  // Con `on(lista, …)`: el cuerpo lee `comprobado` y `ocupado`, y rastreándolos
  // se relanzaría a sí mismo — `setComprobado` es lo primero que hace.
  createEffect(
    on(lista, (l) => {
      if (!l || machinePhase().kind !== "ready") return;
      for (const p of l) {
        if (p.id === "github") continue;
        if (p.connected && !comprobado()[p.id] && !ocupado()[p.id]) {
          setComprobado((c) => ({ ...c, [p.id]: true }));
          void comprobar(p.id);
        }
      }
    }),
  );

  async function verProyectos(id: string, area: string) {
    const clave = `${id}/${area}`;
    if (abierta()[id] === area) {
      setAbierta((a) => ({ ...a, [id]: null }));
      return;
    }
    setAbierta((a) => ({ ...a, [id]: area }));
    if (repos()[clave]) return;
    setOcupado((o) => ({ ...o, [id]: "listando" }));
    setFallas((f) => ({ ...f, [id]: null }));
    try {
      await ensureMachineReady(props.maquinas);
      const r = await gitHostProjects<ProyectoRemoto[]>({ id, area, scope: await resolveScope() });
      setRepos((x) => ({ ...x, [clave]: r }));
    } catch (e) {
      setFallas((f) => ({ ...f, [id]: asFailure(e) }));
      setAbierta((a) => ({ ...a, [id]: null }));
    } finally {
      setOcupado((o) => ({ ...o, [id]: null }));
    }
  }

  /**
   * Trae una copia del repositorio al workspace activo.
   *
   * Sin proyecto: aquí se está mirando lo que hay en la organización, no
   * trabajando en algo concreto. La fuente queda dada de alta en el
   * workspace, y se adjunta a un proyecto desde la pantalla que sabe a cuál.
   */
  async function traer(id: string, r: ProyectoRemoto) {
    setTrayendo(r.clone_url);
    setFallas((f) => ({ ...f, [id]: null }));
    try {
      await ensureMachineReady(props.maquinas);
      await attachRepo({
        project: "",
        gitHost: id,
        cloneUrl: r.clone_url,
        branch: r.branch || undefined,
        name: r.name,
      });
      setTraidos((x) => ({ ...x, [r.clone_url]: true }));
    } catch (e) {
      setFallas((f) => ({ ...f, [id]: asFailure(e) }));
    } finally {
      setTrayendo(null);
    }
  }

  const visibles = () => {
    const l = lista();
    if (!l) return [];
    const solo = props.solo ? [props.solo].flat() : null;
    // Uno por id, el conectado si hay: el estado va por id, y con dos `github` del motor la sección sale dos veces.
    const unicos = new Map<string, Provider>();
    for (const p of solo ? l.filter((p) => solo.includes(p.id)) : l) {
      if (!unicos.has(p.id) || (p.connected && !unicos.get(p.id)!.connected)) unicos.set(p.id, p);
    }
    return [...unicos.values()].sort((a, b) => rankOf(a.id) - rankOf(b.id));
  };
  return { visibles, verProyectos, traer, cargar };
}
