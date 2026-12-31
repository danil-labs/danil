/**
 * Las máquinas de la cuenta detrás de la ventana (`@danil/fleet`). En el
 * escritorio, local primero: lo de esta computadora va siempre nativo y pinta
 * aunque no haya red; las otras solo suman su rebanada. En la web (`self` y
 * `native` en `null`) todo es de otras máquinas: lo guardado de cada una pinta
 * ya y lo vivo llega detrás. Cuando una rebanada cambia, la ventana vuelve a
 * leer (`harness:machine-slices`).
 *
 * La máquina de una llamada es la de la cabecera `x-danil-machine`, o la de
 * la ventana. En el escritorio un id de otra máquina sin esa cabecera es un
 * error antes de mandar: el id no elige la máquina. En la web no hay máquina de
 * la ventana; si los argumentos nombran una sola (el id con su prefijo), la
 * llamada va allá, y si nombran dos se rechaza igual. En el escritorio `danil_*`
 * y Radiant van siempre aquí; las cuentas de IA, a la máquina de la cabecera o del
 * id, y su lista junta las de todas. Un workspace de la cuenta que esta computadora
 * no tiene se lee de sus miembros y actúa en el primero.
 */
import { isDeferrable, systemOf } from "../../../../platform-client/src/machine.ts";
import { callWorkspace } from "../model/links.ts";
import { AttentionBook, classOf, type Envelope, FleetError, type MachineInfo, registryRow, type Slice, unwrap, wrap } from "../model/fleet/index.ts";
import { clavesConocidas, manifiesto, t } from "../../../../ui/src/lib/i18n.ts";
import { STORAGE_NOTICE_KEYS, isDiskFull } from "../../../../ui/src/lib/disk-space.ts";
import { plainSentence, statusOf } from "../../../../ui/src/lib/status/index.ts";
import { setMachineRoute as engineSetMachineRoute } from "../../../../engine-client/src/client.ts";

export const setMachineRoute = (route: Parameters<typeof engineSetMachineRoute>[0]) => engineSetMachineRoute(route);
import { readActiveTurns } from "./active-turns-read.ts";
import { type ContextRouterConfig, createContextRouter } from "./context-router.ts";
import type { EngineWorkspace } from "./engine-workspaces.ts";
import type { RouterConfig } from "../model/router-config.ts";
import { headerOf, LIVE_AWAKE, LIVE_READ, withoutHeader } from "../model/router-headers.ts";
import { markUnconfirmedOpen } from "../model/unconfirmedOpen.ts";
import { createWebEventQueue } from "../model/web-event-queue.ts";
import { FAN, CONTEXT, STORAGE, LISTING, CREATE, ofThisMachine, ofThisWindow, UNKNOWN, REFUSED_WORKSPACE, FILES, WINDOW_FILES, SERVICE_KEYS, REFRESH_GAP, NOTIFY_AFTER, REGISTRY_FOR, REGISTRY_WAIT, FRESH_WAIT, FIRST_ANSWER_GRACE, PROGRESSIVE, NO_SETUP, LIGHT_STATE, LIGHT_COPIES, INDEXED, LOCAL_INDEX_FOR, COPY_INDEX_FOR, CHANGES, withoutChannel, gitSlice, type Args, type Options, type Invoke, type Failure, type SliceChange } from "../model/router-commands.ts";
export type { Invoke, SliceChange } from "../model/router-commands.ts";

export { unconfirmedOpen } from "../model/unconfirmedOpen.ts";

export type { RouterConfig } from "../model/router-config.ts";

/** Escrituras que cambian las tareas de otra máquina: invalidan su lectura en caché. */
const SESSION_WRITE = new Set(["task_lifecycle_apply", "send_message", "create_empty_session", "move_session", "delete_session"]);

function createRouterCore(config: RouterConfig) {
  const { self, fleet } = config;
  const rawNative: Invoke = config.native ?? (() => Promise.reject(new FleetError("unknown_machine", null)));
  const native: Invoke = (command, args, options) => rawNative(command, args, withoutHeader(options, "x-danil-machine"));
  /** Con motor propio (el escritorio); sin él, la web. */
  const local = config.native !== null;
  const contextOwners = new Map<string, string>();
  const sourceCatalogs = new Map<string, Map<string, Set<string>>>();
  function rememberContexts(value: unknown) {
    const rows = (value as { workspaces?: { id?: unknown; context_root?: unknown; context_machine?: unknown }[] } | null)?.workspaces;
    for (const row of rows ?? []) {
      if (typeof row.id !== "string") continue;
      if (row.context_root && typeof row.context_machine === "string") contextOwners.set(row.id, row.context_machine);
      else contextOwners.delete(row.id);
    }
  }
  function rememberSources(command: string, machine: string, workspace: string | null, value: unknown) {
    if (command !== "list_sources" || !workspace || !Array.isArray(value)) return;
    const catalogs = sourceCatalogs.get(workspace) ?? new Map<string, Set<string>>();
    catalogs.set(machine, new Set(value.map((row) => row?.id).filter((id): id is string => typeof id === "string")));
    sourceCatalogs.set(workspace, catalogs);
  }
  function contextOwner(command: string, args: Args, workspace: string | null): string | null {
    if (!workspace || !CONTEXT.has(command)) return null;
    const source = typeof args.id === "string" ? args.id : typeof args.source === "string" ? args.source : null;
    const origins = source ? [...(sourceCatalogs.get(workspace) ?? [])].filter(([, ids]) => ids.has(source)).map(([machine]) => machine) : [];
    if (origins.length > 1) throw { what: t("projects.context.ambiguous"), detail: "context_ambiguous" };
    return origins[0] ?? contextOwners.get(workspace) ?? null;
  }

  const attention = new AttentionBook();

  /**
   * Lo leído del índice por (workspace, máquina o `null` para esta, recurso), con
   * su versión: se vuelve a pedir con ella (`not_modified`) solo si un aviso lo
   * marcó o ya pasó su tiempo.
   */
  type Indexed = { version: string | null; rows: Args[]; at: number; stale: boolean };
  const index = new Map<string, Indexed>();
  const indexReads = new Map<string, Promise<Args[] | null>>();
  const indexKey = (workspace: string, machine: string | null, resource: string) => JSON.stringify([workspace, machine, resource]);
  const announces = (feature: string) => local && (config.engineFeatures?.() ?? []).includes(feature);
  function indexed(workspace: string, machine: string | null, resource: "tasks" | "projects"): Promise<Args[] | null> {
    const key = indexKey(workspace, machine, resource);
    const known = index.get(key);
    if (known && !known.stale && Date.now() - known.at < (machine === null ? LOCAL_INDEX_FOR : COPY_INDEX_FOR)) return Promise.resolve(known.rows);
    const running = indexReads.get(key);
    if (running) return running;
    const version = known?.version ?? null;
    const ask = machine === null
      ? native("state_resource", { workspace, resource, version })
      : native("state_copy", { workspace, machine, resource, version });
    const read = ask
      .then((raw) => {
        const answer = raw as { version?: unknown; not_modified?: unknown; data?: unknown } | null;
        if (answer?.not_modified === true && known) {
          index.set(key, { ...known, at: Date.now(), stale: false });
          return known.rows;
        }
        if (!Array.isArray(answer?.data)) return null;
        const rows = (answer.data as unknown[]).filter((r): r is Args => !!r && typeof r === "object");
        index.set(key, { version: typeof answer.version === "string" ? answer.version : null, rows, at: Date.now(), stale: false });
        return rows;
      })
      // Sin copia o sin índice (otro motor), se lee como antes.
      .catch(() => {
        index.delete(key);
        return null;
      })
      .finally(() => indexReads.delete(key));
    indexReads.set(key, read);
    return read;
  }

  /** Las filas del índice para una lectura de la barra; `null` si hay que leerla como antes (una pestaña archivada que el índice no trae). */
  function fromIndex(command: string, rows: Args[], args: Args, machine: string): unknown[] | null {
    if (command === "list_projects") return rows.map((p) => projectRow(p));
    const project = typeof args.project === "string" ? args.project : "";
    const mine = rows.filter((r) => (r.folder ?? "") === project);
    const open = (fleet.argsFor(machine, args).open ?? []) as unknown[];
    const all = new Set(rows.map((r) => r.id));
    return open.every((id) => typeof id !== "string" || all.has(id)) ? mine : null;
  }

  /** Un proyecto de la copia de otra máquina (`ProjectEntry`) con los campos que la barra espera de `list_projects`. */
  const projectRow = (p: Args): Args => ({
    node: null, sources: [], created_at: 0, updated_at: 0, sessions: 0,
    kind: typeof p.remote_url === "string" && p.remote_url ? "git" : "folder",
    ...p,
  });

  /** La rebanada de otra máquina desde su copia en el motor de aquí; `null` si no la hay. */
  async function copySlice(envelope: Envelope): Promise<Slice | null> {
    if (envelope.command === "list_live_sessions" && freshSessions.has(freshSessionKey(envelope.machine, envelope.workspace)) && fleet.power(envelope.machine) === "on") return null;
    const resource = INDEXED[envelope.command];
    if (!resource || !envelope.workspace || !announces(LIGHT_COPIES)) return null;
    const rows = await indexed(envelope.workspace, envelope.machine, resource);
    const value = rows && fromIndex(envelope.command, rows, envelope.args ?? {}, envelope.machine);
    if (!value) return null;
    const at = index.get(indexKey(envelope.workspace, envelope.machine, resource))?.at ?? Date.now();
    // Encendida, la copia es la de ahora; apagada, la última que dejó.
    return { machine: envelope.machine, status: fleet.power(envelope.machine) === "on" ? "ok" : "cached", has: true, value, at };
  }

  /** La barra de esta máquina desde su índice; `null` sin él o si hay que leer el disco. */
  async function localIndexed(command: string, args: Args, workspace: string | null): Promise<unknown[] | null> {
    if (command !== "list_live_sessions" || !workspace || !announces(LIGHT_STATE)) return null;
    const rows = await indexed(workspace, null, "tasks");
    return rows && fromIndex(command, rows, args, self as string);
  }
  /** Los workspaces que esta computadora tiene, según su última lista; `null` antes de leerla. */
  let listed: Set<string> | null = null;
  let active: string | null = null;
  /** Máquinas cuyo motor no sabe hacer suyo un workspace de la cuenta. */
  const stale = new Set<string>();
  const lastRead = new Map<string, number>();
  // Cambiar `open` no borra las filas ya vistas mientras llega la nueva lectura.
  const sessionReads = new Map<string, Envelope>();
  // Máquinas con escritura reciente de tareas: su siguiente `list_live_sessions` pide estado fresco.
  const freshSessions = new Set<string>();
  const freshSessionKey = (machine: string, workspace: string | null) => `${machine}\0${workspace ?? ""}`;
  // Las lecturas con pestañas nuevas que su máquina no contestó a tiempo: la siguiente no vuelve a esperar.
  const unanswered = new Set<string>();
  let pending = new Set<SliceChange>();
  let notifyTimer: ReturnType<typeof setTimeout> | undefined;

  let registryAt = 0;
  let registryRead: Promise<void> | null = null;
  const readRegistry = (): Promise<void> => {
    if (!config.registry || Date.now() - registryAt < REGISTRY_FOR) return Promise.resolve();
    registryRead ??= config
      .registry()
      .catch(() => null)
      .then((list) => {
        registryAt = Date.now();
        // Uno que falla deja el último bueno.
        if (list) fleet.setRegistry(list);
      })
      .finally(() => {
        registryRead = null;
      });
    return Promise.race([registryRead, new Promise<void>((done) => setTimeout(done, REGISTRY_WAIT))]);
  };

  const scopedLocal = config.localWorkspace;
  const hasHere = (workspace: string | null) => local && (scopedLocal
    ? !!workspace && scopedLocal(workspace)
    : !workspace || listed === null || listed.has(workspace));
  /** Los workspaces de la cuenta que esta computadora no tiene viven en sus otras máquinas, y los de una organización en su servidor. En la web, todos. */
  const elsewhere = (workspace: string | null) => !local || (!hasHere(workspace) && (scopedLocal || fleet.inRegistry(workspace) || organizations().has(workspace as string)));
  /**
   * Las máquinas de un workspace; sin workspace (en la web), todas. En la web, solo las que lo listan en su
   * `list_workspaces`: un workspace es de la cuenta, y lo consume la máquina con acceso que lo tiene. Ninguna
   * otra recibe sus llamadas (ni la hospedada ni una «primera encendida»).
   */
  const childHosted = (m: MachineInfo, workspace: string) =>
    m.child === true && (!m.host ? hasHere(workspace) : fleet.lists(m.host, workspace) === true);
  const hostsHere = (m: MachineInfo, workspace: string) =>
    fleet.lists(m.id, workspace) === true || childHosted(m, workspace);
  /**
   * En un contexto de organización de pago, el catálogo de workspaces vive en
   * el servicio de workspaces y cualquier máquina hospedada autorizada de esa
   * organización (ya filtrada por `/v1/machines`) puede atenderlos bajo demanda
   * sin exigir que ya tenga `workspaces/<id>` en disco. Una máquina personal
   * conectada (`hosted: false`) solo atiende los workspaces que ya aloja aquí.
   */
  const catalogMember = (m: MachineInfo, workspace: string | null): boolean =>
    !!config.organizationCatalog
    && !!workspace
    && !m.child
    && m.kind === "organization"
    && m.hosted !== false
    && !!m.organizationId
    && (!m.organization || m.organization.workspaces.some((w) => w.id === workspace))
    && (!m.linked || m.linked.has(workspace));
  /** Una VM que despierta sola y sigue apagada sin lista conocida sigue elegible para despertar al enviar. */
  const wakeableFor = (m: MachineInfo, workspace: string | null): boolean =>
    !!workspace
    && m.wakes
    && fleet.power(m.id) !== "on"
    && fleet.lists(m.id, workspace) === null
    && (!m.organization || m.organization.workspaces.some((w) => w.id === workspace))
    && (!m.linked || m.linked.has(workspace));
  const membersOf = (workspace: string | null) => {
    if (!workspace) return fleet.machines().map((m) => m.id);
    return local && !scopedLocal
      ? fleet.membersOf(workspace)
      : fleet.machines().filter((m) => hostsHere(m, workspace) || catalogMember(m, workspace)).map((m) => m.id);
  };
  /** En la web: sin máquina que lo liste, se dice y no se intenta nada. */
  const noMachine = () => ({ what: t("web.machines.none_for_workspace"), detail: "no_machine" });
  /** La máquina que atiende un workspace que no está aquí: encendida que ya lo tiene > encendida elegible > apagada que ya lo tiene > despertable > resto. */
  const leadOf = (workspace: string | null): string | null => {
    const members = membersOf(workspace).filter((m) => fleet.power(m) !== "outdated");
    const primary = members.filter((m) => !fleet.info(m)?.child);
    const pick = (list: string[]) => {
      if (!workspace) return list.find((m) => fleet.power(m) === "on") ?? list[0] ?? null;
      const hosted = (id: string) => {
        const info = fleet.info(id);
        return !!info && hostsHere(info, workspace);
      };
      return list.find((m) => fleet.power(m) === "on" && hosted(m))
        ?? list.find((m) => fleet.power(m) === "on")
        ?? list.find((m) => hosted(m))
        ?? list.find((m) => fleet.info(m)?.wakes)
        ?? list[0]
        ?? null;
    };
    const found = pick(primary) ?? pick(members);
    if (found || !workspace) return found;
    return fleet.machines().find((m) => fleet.power(m.id) !== "outdated" && !m.child && wakeableFor(m, workspace))?.id ?? null;
  };
  /** Los workspaces de `machine` que su fila dice y el registro no le atribuye: los que le da una organización. */
  const givenTo = (info: MachineInfo): string[] => {
    const registry = fleet.getRegistry();
    if (!registry || !info.linked) return [];
    return [...info.linked].filter((id) => !registry.find((w) => w.id === id)?.computers.includes(info.id));
  };
  /** Sin `organization` en su fila (un plano de control anterior), una VM con un workspace que el registro no le da es el servidor de una organización. */
  const guessed = (info: MachineInfo) => (info.organization || !info.wakes ? [] : givenTo(info));
  /** Lo que una organización (o, según el motor, otra cuenta de la persona) le da y su registro no tiene: cada workspace con su nombre y las máquinas que lo atienden. */
  const organizations = (): Map<string, { name: string; machines: string[] }> => {
    const known = config.engineWorkspaces?.() ?? null;
    // El motor manda: lo de todas las sesiones de aquí, que solo se va cuando él lo borra.
    if (known) return fromEngine(known);
    const found = new Map(fleet.organizationWorkspaces().map((w) => [w.id, { name: w.name, machines: w.machines }]));
    for (const info of fleet.machines())
      for (const id of guessed(info)) {
        const name = found.get(id)?.name;
        if (name) found.set(id, { name, machines: [...(found.get(id)?.machines ?? []), info.id] });
      }
    for (const id of found.keys()) if (fleet.inRegistry(id)) found.delete(id);
    return found;
  };
  /** Los workspaces que esta computadora no tiene y otra máquina de la persona sirve, sin los del registro (esos ya vienen en la lista). */
  const fromEngine = (known: readonly EngineWorkspace[]) => {
    const found = new Map<string, { name: string; machines: string[] }>();
    for (const w of known) {
      const name = w.name;
      if (w.local || !w.machines.length || !name || fleet.inRegistry(w.id)) continue;
      found.set(w.id, { name, machines: [...w.machines] });
    }
    return found;
  };
  /** El servidor de una organización solo atiende los workspaces de ella que su fila dice: no hace suyo otro. */
  const confined = (info: MachineInfo) => !!info.organization || guessed(info).length > 0;
  /** Si el relay deja a `machine` hacer suyo `workspace`: solo uno de la cuenta, y nunca el servidor de una organización. */
  const permitted = (info: MachineInfo, workspace: string | null) =>
    !confined(info) && (!workspace || organizations().has(workspace) || !fleet.getRegistry() || !info.linked || fleet.inRegistry(workspace));
  /** Si `machine` puede hacer suyo `workspace` al crear ahí. */
  const adopts = (info: MachineInfo, workspace: string | null) => !stale.has(info.id) && permitted(info, workspace);
  /** La lista de workspaces con los de una organización que ninguna lectura trajo: la ventana puede abrirlos. */
  function withOrganizations<T>(merged: T): T {
    const rows = (merged as { workspaces?: { id?: unknown }[] } | null)?.workspaces;
    if (!Array.isArray(rows)) return merged;
    const extra = [...organizations()]
      .filter(([id]) => !rows.some((w) => w?.id === id))
      .map(([id, w]) => ({ ...registryRow({ id, name: w.name, projects: [], computers: [] }), machines: w.machines }));
    return extra.length ? { ...merged, workspaces: [...rows, ...extra] } : merged;
  }
  /** Sin elegir, lo nuevo nace en la máquina de la ventana; en un workspace que no está aquí, en su primera. */
  const defaultMachine = (workspace: string | null) => (elsewhere(workspace) ? (leadOf(workspace) ?? (scopedLocal ? null : self)) : self);

  /** Las máquinas que ya se encienden y por las que la ventana espera para volver a leer. */
  const rereadOnline = new Set<string>();
  const named = (error: FleetError): Failure => {
    const name = error.machine ? fleet.name(error.machine) : "";
    const state = error.machine ? fleet.state(error.machine) : "unknown";
    const power = error.machine ? fleet.power(error.machine) : "off";
    const wakes = error.canWake !== false && !!error.machine && (fleet.info(error.machine)?.wakes ?? false);
    const lang = manifiesto().codigo.startsWith("en") ? "en" : "es";
    // El disco lleno de allá se dice igual aunque llegue envuelto (`operation_failed`, `command_failed`).
    if (isDiskFull(error)) {
      const st = statusOf({ code: "disk_full" }, { machineName: name, state, power, wakes, lang });
      const what = { clave: STORAGE_NOTICE_KEYS.full };
      return {
        what,
        detail: error.detail == null ? error.code : { code: error.code, detail: error.detail },
        code: st.code,
        clase: st.clase,
        status: { ...st, what },
      };
    }
    if (error.code === "cross_machine") {
      console.error(`[máquinas] bug: ${error.code}`, error.machine, error.detail);
      const st = statusOf(error, { machineName: name, state, power, wakes, lang });
      return { what: { clave: "shell.service.failed" }, detail: error.code, code: st.code, clase: st.clase, status: st };
    }
    if (error.code === "command_failed" || error.code === "operation_failed") {
      const own = error.detail as { what?: unknown } | string | null;
      if (own && typeof own === "object" && "what" in own) {
        const innerStatus = statusOf(own, { machineName: name, state, power, wakes, lang });
        return { ...(own as Failure), code: innerStatus.code, clase: innerStatus.clase, status: innerStatus };
      }
      if (typeof own === "string" && own) {
        if (!plainSentence(own)) console.warn(`[máquinas] ${error.code}:`, own);
        const innerStatus = statusOf(own, { machineName: name, state, power, wakes, lang, rawText: own });
        return { what: own, detail: own, code: innerStatus.code, clase: innerStatus.clase, status: innerStatus };
      }
      const st = statusOf({ code: error.code }, { machineName: name, state, power, wakes, lang });
      return { what: { clave: "shell.service.failed" }, detail: error.code, code: st.code, clase: st.clase, status: st };
    }
    const st = statusOf(error, {
      machineName: name,
      state,
      power,
      wakes,
      lang,
      otherOrg: error.code === "unknown_machine" ? false : undefined,
    });
    if (st.code === "unknown") {
      const own = `cli.error.${error.code}`;
      const clave = SERVICE_KEYS[error.code] ?? (clavesConocidas().has(own) ? own : "shell.service.failed");
      const detail = error.detail == null ? error.code : { code: error.code, detail: error.detail };
      return { what: { clave }, detail, code: st.code, clase: st.clase, status: st };
    }
    const detail =
      error.detail != null && typeof error.detail === "object" && !st.code.startsWith("machine_") && st.code !== "start_failed"
        ? { code: error.code, detail: error.detail }
        : st.code === "machine_stopped" || (error.code === "machine_off" && st.code === "not_remotely_startable")
          ? "machine_off"
          : st.code;
    const rawWhat =
      typeof st.what !== "string" && st.what.clave === "shell.service.engine_down" && name
        ? { clave: "web.machines.lost", datos: { name } }
        : st.what;
    const what =
      typeof rawWhat === "string"
        ? rawWhat
        : rawWhat.clave.startsWith("web.")
          ? t(rawWhat.clave, rawWhat.datos)
          : rawWhat;
    return {
      what,
      detail,
      code: st.code,
      clase: st.clase,
      status: { ...st, what: rawWhat },
    };
  };
  const missing = (machine: string): Failure => {
    const name = fleet.name(machine);
    const st = statusOf({ code: "workspace_missing" }, { machineName: name });
    return { what: t("web.machines.missing_workspace", { name }), detail: "workspace_missing", code: st.code, clase: st.clase, status: st };
  };

  function notify(command: string) {
    const change = CHANGES[command];
    if (!change) return;
    pending.add(change);
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      const changes = [...pending];
      pending = new Set();
      config.onSlices?.(changes);
    }, NOTIFY_AFTER);
  }

  /** Los listados traen telemetría viva (`machine_resources`, `cached_at`) que cambia en cada lectura sin alterar los workspaces. */
  function stableSliceValue(value: unknown): unknown {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    if (!("machine_resources" in value) && !("cached_at" in value)) return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(
        ([name]) => name !== "machine_resources" && name !== "cached_at",
      ),
    );
  }

  const differs = (a: Slice | null, b: Slice, command?: string) => {
    if (!a || a.has !== b.has) return true;
    const statusChanged = a.status !== b.status && !(command === "list_live_sessions" && a.status === "cached" && b.status === "ok");
    if (statusChanged) return true;
    const va = command && LISTING.has(command) ? stableSliceValue(a.value) : a.value;
    const vb = command && LISTING.has(command) ? stableSliceValue(b.value) : b.value;
    return JSON.stringify(va) !== JSON.stringify(vb);
  };

  const readId = (envelope: Envelope) =>
    JSON.stringify([envelope.machine, envelope.command, envelope.workspace, fleet.argsFor(envelope.machine, envelope.args ?? {})]);

  const clearMachineLastRead = (machine: string) => {
    const prefix = `[${JSON.stringify(machine)},`;
    for (const id of [...lastRead.keys()]) if (id.startsWith(prefix)) lastRead.delete(id);
  };

  /** Pregunta otra vez a `envelope.machine` si hace rato que no; si su rebanada cambió, la ventana relee. */
  function refresh(envelope: Envelope, before: Slice | null) {
    const id = readId(envelope);
    const last = lastRead.get(id) ?? 0;
    if (Date.now() - last < REFRESH_GAP) return;
    lastRead.set(id, Date.now());
    void fleet.read(envelope).then(
      (slice) => {
        if (slice.has && slice.status === "ok") lastRead.set(id, Date.now());
        if (envelope.command === "list_live_sessions" && slice.has) {
          sessionReads.set(JSON.stringify([envelope.machine, envelope.workspace, envelope.args?.project]), envelope);
        }
        if (differs(before, slice, envelope.command)) notify(envelope.command);
      },
      () => {},
    ).finally(() => {
      if (envelope.command === "list_live_sessions") freshSessions.delete(freshSessionKey(envelope.machine, envelope.workspace));
    });
  }

  /**
   * Lo de cada máquina: lo guardado ya, y se relee detrás (si cambia, la ventana
   * relee); la que no tiene nada guardado de esta lectura se espera. Con `fresh`, lo que la ventana no vuelve a leer sola (la lista de
   * workspaces, las cuentas) espera a lo vivo un momento (`FRESH_WAIT`). Solo sin
   * nada guardado de ninguna (ni el registro de la cuenta, con `settles`) se
   * espera a que contesten, con su tope. Una apagada con copia contesta de su copia sin preguntar.
   */
  async function gather(envelopes: Envelope[], { settles = false, fresh = false } = {}): Promise<Slice[]> {
    if (PROGRESSIVE.has(envelopes[0]?.command)) return gatherAvailable(envelopes, settles);
    const before = envelopes.map((envelope) => fleet.peek(envelope));
    if (!settles && !before.some((b) => b?.has)) return Promise.all(envelopes.map((e) => fleet.read(e)));
    if (!fresh) {
      // La que tiene algo guardado de esta lectura contesta ya; la que no, se espera con su tope.
      return Promise.all(
        envelopes.map((envelope, i) => {
          const kept = before[i];
          if (!kept?.has) return fleet.read(envelope);
          refresh(envelope, kept);
          return kept;
        }),
      );
    }
    const live = Promise.all(envelopes.map((e) => fleet.read(e)));
    const quick = await Promise.race([live, new Promise<null>((done) => setTimeout(() => done(null), FRESH_WAIT))]);
    if (quick) return quick;
    void live.then(
      (slices) => {
        const command = envelopes[0]?.command ?? "";
        if (slices.some((slice, i) => differs(before[i], slice, command))) notify(command);
      },
      () => {},
    );
    return before.filter((b): b is Slice => !!b);
  }

  /** La primera máquina con datos libera la lista; las pendientes conservan su última rebanada y avisan al contestar. */
  async function gatherAvailable(envelopes: Envelope[], settles: boolean): Promise<Slice[]> {
    const needsFresh = envelopes.map((envelope) =>
      envelope.command === "list_live_sessions" &&
      freshSessions.has(freshSessionKey(envelope.machine, envelope.workspace)) &&
      fleet.power(envelope.machine) === "on",
    );
    const waitingFresh = needsFresh.some(Boolean);
    const pendingFresh = new Set<number>();
    for (let i = 0; i < needsFresh.length; i++) if (needsFresh[i]) pendingFresh.add(i);
    const slices = envelopes.map(previousSlice);
    let returned = false;
    let finish!: () => void;
    const available = new Promise<void>(resolve => { finish = resolve; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { timer ??= setTimeout(finish, FIRST_ANSWER_GRACE); };
    if (waitingFresh) timer = setTimeout(finish, FRESH_WAIT);
    else if (settles || slices.some(slice => slice?.has)) timer = setTimeout(finish, 0);
    const live = envelopes.map(async (envelope, i) => {
      const before = slices[i];
      const id = readId(envelope);
      const exact = fleet.peek(envelope);
      if (!needsFresh[i] && exact?.has && exact.status === "ok" && Date.now() - (lastRead.get(id) ?? 0) < REFRESH_GAP) {
        return;
      }
      lastRead.set(id, Date.now());
      const slice = await fleet.read(envelope);
      if (slice.has && slice.status === "ok") lastRead.set(id, Date.now());
      if (envelope.command === "list_live_sessions") freshSessions.delete(freshSessionKey(envelope.machine, envelope.workspace));
      slices[i] = slice;
      if (envelope.command === "list_live_sessions" && slice.has) sessionReads.set(JSON.stringify([envelope.machine, envelope.workspace, envelope.args?.project]), envelope);
      pendingFresh.delete(i);
      if (returned) {
        if (differs(before, slice, envelope.command)) notify(envelope.command);
      } else if (waitingFresh) {
        if (pendingFresh.size === 0 && (settles || slices.some(s => s?.has))) finish();
      } else if (slice.has) soon();
    });
    await Promise.race([Promise.all(live), available]);
    returned = true;
    clearTimeout(timer);
    return slices.filter((slice): slice is Slice => !!slice);
  }

  /** Nadie trajo nada: se dice por qué, y la ventana se queda con lo que tenía. */
  function noAnswer(slices: Slice[], workspace: string | null): Failure {
    const failed = slices.find((s) => s.error) ?? slices[0];
    const machine = failed?.machine ?? leadOf(workspace);
    const state = machine ? fleet.state(machine) : "unknown";
    const power = machine ? fleet.power(machine) : "off";
    const canWake = machine ? (fleet.info(machine)?.wakes ?? false) : false;
    const rawError = failed?.error;
    const disconnectError = rawError === "machine_lost" || rawError === "machine_timeout" || rawError === "app_unavailable";
    const code =
      failed?.status === "outdated" ? "version_mismatch"
      : state === "suspended" || rawError === "machine_suspended" || rawError === "plan_blocked" ? "machine_suspended"
      : rawError === "machine_off" || rawError === "machine_stopped" || rawError === "machine_starting" || !failed ? "machine_off"
      : disconnectError && (state === "stopped" || state === "starting") ? "machine_off"
      : (rawError ?? "machine_timeout");
    const detail =
      code === "machine_suspended" ? "machine_suspended"
      : state === "starting" || power === "starting" || rawError === "machine_starting" ? "machine_starting"
      : state === "stopped" || rawError === "machine_stopped" ? "machine_stopped"
      : null;
    // Leer nunca enciende una máquina: la enciende un mensaje o una acción (`fleet.send`).
    // Si ya se está encendiendo (la encendió otro), la ventana vuelve a leer cuando esté en línea.
    if (code === "machine_off" && machine && power === "starting" && !rereadOnline.has(machine)) {
      rereadOnline.add(machine);
      void fleet
        .untilOnline(machine)
        .then(() => {
          clearMachineLastRead(machine);
          config.onSlices?.(["workspaces", "projects", "sessions", "attention", "mentions"]);
        })
        .catch(() => {})
        .finally(() => rereadOnline.delete(machine));
    }
    // Una lectura no sabe si el relay la encendería: lo dice la lista de la cuenta (`wakes`).
    const failure = named(new FleetError(code, machine, detail, code === "machine_off" ? canWake : false));
    if (detail === "machine_starting") {
      const name = machine ? fleet.name(machine) : "";
      const rawCalm = name ? { clave: "web.machines.starting_read", datos: { name } } : { clave: "shell.service.busy" };
      const calmWhat = name ? t(rawCalm.clave, rawCalm.datos) : t(rawCalm.clave);
      return {
        ...failure,
        what: calmWhat,
        status: failure.status ? { ...failure.status, what: rawCalm } : failure.status,
      };
    }
    return failure;
  }

  /**
   * Las pestañas de esa máquina que ninguna de sus rebanadas del workspace conoce
   * (una tarea recién creada), con el id del panel. Una pestaña sin fila en
   * ninguna carpeta cierra la vista: solo la respuesta de su máquina a este
   * `open` puede confirmarlo. Una máquina sin lecturas aquí no retrasa la lista.
   */
  function unknownOpen(envelope: Envelope): string[] {
    if (envelope.command !== "list_live_sessions") return [];
    const open = fleet.argsFor(envelope.machine, envelope.args ?? {}).open;
    if (!Array.isArray(open) || open.length === 0 || fleet.peek(envelope)?.has) return [];
    let seen = false;
    const known = new Set<unknown>();
    for (const [key, read] of sessionReads) {
      const [machine, workspace] = JSON.parse(key) as [string, string | null];
      const slice = machine === envelope.machine && workspace === envelope.workspace ? fleet.peek(read) : null;
      if (!slice?.has || !Array.isArray(slice.value)) continue;
      seen = true;
      for (const row of slice.value) if (row && typeof row === "object") known.add((row as { id?: unknown }).id);
    }
    return seen ? open.filter((id): id is string => typeof id === "string" && !known.has(id)).map(id => wrap(envelope.machine, id)) : [];
  }

  /**
   * La lectura de una máquina con pestañas que nadie conoce: se espera su
   * respuesta un momento (`FRESH_WAIT`). Si no llega o falla, contesta lo
   * anterior de esa máquina, esas pestañas quedan sin confirmar y la siguiente
   * lectura ya no espera; lo que llegue tarde avisa a la ventana para releer.
   */
  async function openRead(envelope: Envelope, unknown: string[], unconfirmed: string[]): Promise<Slice | null> {
    const before = previousSlice(envelope);
    const key = JSON.stringify([envelope.machine, envelope.workspace, fleet.argsFor(envelope.machine, envelope.args ?? {})]);
    if (unanswered.has(key)) refresh(envelope, before);
    else {
      const live = fleet.read(envelope);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const slice = await Promise.race([live, new Promise<null>(done => { timer = setTimeout(() => done(null), FRESH_WAIT); })]).finally(() => clearTimeout(timer));
      if (slice?.has) {
        sessionReads.set(JSON.stringify([envelope.machine, envelope.workspace, envelope.args?.project]), envelope);
        return slice;
      }
      unanswered.add(key);
      if (!slice) void live.then(late => {
        if (!late.has) return;
        sessionReads.set(JSON.stringify([envelope.machine, envelope.workspace, envelope.args?.project]), envelope);
        if (differs(before, late, envelope.command)) notify(envelope.command);
      }, () => {});
    }
    unconfirmed.push(...unknown);
    return before;
  }

  function previousSlice(envelope: Envelope): Slice | null {
    const slice = fleet.peek(envelope);
    if (envelope.command !== "list_live_sessions") return slice;
    const key = JSON.stringify([envelope.machine, envelope.workspace, envelope.args?.project]);
    if (slice?.has) {
      sessionReads.set(key, envelope);
      return slice;
    }
    const previous = sessionReads.get(key);
    const kept = previous ? fleet.peek(previous) : null;
    return kept?.has ? { ...kept, status: "cached" } : slice;
  }

  /** Una lectura de la barra: lo de aquí ya, más lo último de cada otra máquina del workspace. */
  async function fanRead(command: string, args: Args, workspace: string | null, options: Options): Promise<unknown> {
    const members = command === "list_workspace_attention" ? fleet.machines().map((m) => m.id) : membersOf(workspace);
    if (elsewhere(workspace) && (!local || scopedLocal) && workspace && !members.length && command !== "list_workspace_attention") throw noMachine();
    // El canal de avance se queda en la ventana: por el relay vuelve solo la respuesta final.
    const envelopes = members.map((machine) => ({ machine, workspace, command, args: withoutChannel(command, args) }));
    const slices: Slice[] = [];
    const unconfirmed: string[] = [];
    // Lo que las copias del motor de aquí ya tienen no se pregunta a su máquina.
    const copies = scopedLocal && !hasHere(workspace) ? [] : await Promise.all(envelopes.map(copySlice));
    const asked = envelopes.filter((_, i) => !copies[i]);
    slices.push(...copies.filter((slice): slice is Slice => !!slice));
    if (!elsewhere(workspace)) {
      const value = (await localIndexed(command, args, workspace)) ?? (await native(command, fleet.argsFor(self as string, args), options));
      slices.unshift({ machine: self as string, status: "ok", has: true, value, at: Date.now() });
      const remoteSlices = await Promise.all(asked.map(async envelope => {
        const unknown = unknownOpen(envelope);
        if (unknown.length) return openRead(envelope, unknown, unconfirmed);
        const before = previousSlice(envelope);
        refresh(envelope, before);
        return before;
      }));
      slices.push(...remoteSlices.filter((slice): slice is Slice => !!slice));
    } else if (asked.length) {
      // El refresco remoto de Git depende de que la observación local haya terminado en el motor.
      const opening = asked.map(unknownOpen);
      const result = command === "list_session_git"
        ? await Promise.all(asked.map(envelope => fleet.read(envelope)))
        : (await Promise.all([
            gather(asked.filter((_, i) => !opening[i].length)),
            ...asked.map((envelope, i) => (opening[i].length ? openRead(envelope, opening[i], unconfirmed).then(slice => (slice ? [slice] : [])) : null)).filter(read => !!read),
          ])).flat();
      slices.push(...result);
    }
    if (command === "list_workspace_attention") for (const s of slices) if (s.has) attention.set(s.machine, fleet.encode(s.machine, s.value));
    if (command === "list_live_sessions" && Array.isArray(args.open) && args.open.length) {
      const answered = new Set(slices.filter((s) => s.has).map((s) => s.machine));
      for (const envelope of asked) {
        if (answered.has(envelope.machine)) continue;
        const machineOpen = fleet.argsFor(envelope.machine, args).open;
        if (!Array.isArray(machineOpen)) continue;
        for (const id of machineOpen) {
          if (typeof id === "string") {
            const wrapped = wrap(envelope.machine, id);
            if (!unconfirmed.includes(wrapped)) unconfirmed.push(wrapped);
          }
        }
      }
    }
    const merged = fleet.merge(command, command === "list_session_git" ? slices.map(gitSlice) : slices, workspace);
    if (Array.isArray(merged) && unconfirmed.length) markUnconfirmedOpen(merged, unconfirmed);
    if (merged !== undefined) return merged;
    throw noAnswer(slices, workspace);
  }

  /** Una llamada a otra máquina. Crear algo en un workspace que esa máquina no acepta se dice con su nombre. */
  async function remote(machine: string, command: string, args: Args, workspace: string | null, live: string | null = null): Promise<unknown> {
    if (!CREATE.has(command)) return remoteCall(machine, command, args, workspace, live);
    try {
      return await remoteCall(machine, command, args, workspace);
    } catch (error) {
      if (error instanceof FleetError && REFUSED_WORKSPACE.has(error.code))
        throw { what: t("web.machines.workspace_refused", { name: fleet.name(machine) }), detail: error.code };
      throw error;
    }
  }

  /** Una llamada a otra máquina, con el workspace del sobre. Una lectura sale de su rebanada: apagada con copia, no se pregunta. */
  async function remoteCall(machine: string, command: string, args: Args, workspace: string | null, live: string | null = null): Promise<unknown> {
    args = withoutChannel(command, args);
    // Lo leído decide una escritura, que la enciende igual: ni la copia de una apagada ni otra lectura en camino.
    if (live) {
      const envelope = { machine, workspace, command, args };
      if (live === LIVE_AWAKE) {
        if (fleet.power(machine) !== "on") throw fleet.inactiveErrorFor(machine);
        return fleet.readLive(envelope);
      }
      await fleet.wake(machine);
      try {
        return await fleet.readLive(envelope);
      } catch (error) {
        // Parecía encendida y contestó la copia: su `state` llega con ella, y ahora sí se enciende. Una vez.
        if (!(error instanceof FleetError) || error.code !== "machine_off") throw error;
        await fleet.wake(machine);
        return fleet.readLive(envelope);
      }
    }
    // Apagada o encendiéndose, el resumen de la máquina sale de su copia (la de
    // la flota o la del relay) con su hora, sin encenderla: es una lectura.
    if (command === "list_workspaces" && fleet.power(machine) !== "on") {
      const slice = await fleet.read({ machine, workspace: null, command, args });
      if (!slice.has || !slice.value || typeof slice.value !== "object") throw fleet.inactiveErrorFor(machine);
      return { ...(fleet.encode(machine, slice.value, command) as object), cached_at: slice.at };
    }
    if (STORAGE.has(command) || command === "list_workspaces" || command === "workspaces_startup" || command === "set_provider_consent") {
      if (fleet.power(machine) !== "on") throw fleet.inactiveErrorFor(machine);
      if (STORAGE.has(command) && !workspace) throw missing(machine);
      return fleet.call({ machine, workspace: command === "list_workspaces" ? null : workspace, command, args });
    }
    if (CREATE.has(command) && workspace && fleet.inRegistry(workspace) && !fleet.membersOf(workspace).includes(machine)) await materialize(machine, workspace);
    if (command === "load_history") {
      const session = await remoteCall(machine, "load_session", {
        project: args.project, id: args.id,
        history_request: { version: 1, before: args.before ?? null, revision: args.revision ?? null },
      }, workspace) as { turns?: unknown[]; history?: unknown } | null;
      if (session?.history) return session;
      const total = Array.isArray(session?.turns) ? session.turns.length : 0;
      return { ...session, history: { total, start: 0, end: total, limit: total, has_more: false } };
    }
    const envelope = { machine, workspace, command, args };
    // Apagada no hay turnos ni árbol que revisar: archivar sigue y se aplaza.
    if (command === "task_blockers" && fleet.power(machine) === "off") return { unsaved: [], not_finished: false };
    if (classOf(command) !== "read") {
      const value = await fleet.call(envelope);
      clearMachineLastRead(machine);
      // Con la máquina apagada el relay la guardó y su copia ya la refleja: la lista se relee de allá.
      if (isDeferrable(command)) deferredChanged(machine);
      if (SESSION_WRITE.has(command)) sessionsChanged(machine, workspace);
      if (
        config.organizationCatalog
        && workspace
        && fleet.lists(machine, workspace) !== true
        && fleet.power(machine) === "on"
      ) {
        void fleet.read({ machine, workspace: null, command: "list_workspaces", args: {} }).catch(() => {});
      }
      return value;
    }
    const slice = await fleet.read(envelope);
    if (!slice.has) throw noAnswer([slice], workspace);
    rememberSources(command, machine, workspace, slice.value);
    return fleet.encode(machine, command === "list_session_git" ? gitSlice(slice).value : slice.value, command);
  }

  /** Una escritura remota de tareas invalida las lecturas y copias locales de esa máquina. */
  function sessionsChanged(machine: string, workspace: string | null) {
    clearMachineLastRead(machine);
    if (workspace) {
      const known = index.get(indexKey(workspace, machine, "tasks"));
      if (known) known.stale = true;
    }
    if (fleet.power(machine) === "on") freshSessions.add(freshSessionKey(machine, workspace));
    notify("list_live_sessions");
  }

  /** Cambió la cola de aplazadas de `machine`: sus lecturas salen otra vez al relay ya, sin esperar el respiro. */
  function deferredChanged(machine: string) {
    clearMachineLastRead(machine);
    notify("list_live_sessions");
  }

  /** Una orden en el motor de aquí. */
  async function callLocal(command: string, _workspace: string | null, args: Args, opts: Options): Promise<unknown> {
    return native(command, fleet.argsFor(self as string, args), opts);
  }

  /** Una máquina que no tiene el workspace de algo nuevo lo hace suyo primero, con el mismo id. */
  async function materialize(machine: string, workspace: string) {
    if (stale.has(machine)) throw missing(machine);
    try {
      // Por el relay toda llamada dice su workspace (seldon-host #106): el que se hace suyo.
      await fleet.call({ machine, workspace, command: "materialize_workspace", args: { id: workspace } });
    } catch (error) {
      const code = error instanceof FleetError ? error.code : null;
      if (!code || !UNKNOWN.has(code)) throw error;
      stale.add(machine);
      throw missing(machine);
    }
  }

  async function listing(command: string, args: Args, options: Options): Promise<unknown> {
    await readRegistry();
    if (!local) return webListing(command, args);
    if (scopedLocal) {
      const value = await native(command, args, options).catch(() => null) as { workspaces?: { id: string }[] } | null;
      const workspaces = value?.workspaces?.filter(row => scopedLocal(row.id)) ?? [];
      return webListing(command, args, workspaces.length
        ? [{ machine: self as string, status: "ok", has: true, value: { ...value, workspaces, active }, at: Date.now() }]
        : []);
    }
    const value = (await native(command, args, options)) as { workspaces?: { id?: unknown }[]; active?: unknown } | null;
    if (Array.isArray(value?.workspaces)) listed = new Set(value.workspaces.map((w) => w?.id).filter((id): id is string => typeof id === "string"));
    if (active === null && typeof value?.active === "string") active = value.active;
    const merged = withOrganizations(fleet.merge(command, [{ machine: self as string, status: "ok", has: true, value, at: Date.now() }], null) as { active?: unknown } | undefined);
    if (!merged) return value;
    // El activo es el de esta ventana, aunque sea un workspace que solo tienen otras máquinas.
    return active && elsewhere(active) ? { ...merged, active } : merged;
  }

  /** En la web: ninguna máquina ni el registro dijeron los workspaces la última vez. */
  let unlisted = false;
  /** Los workspaces en la web: los del registro de la cuenta ya, más lo que lista cada máquina. El activo es de esta página. */
  async function webListing(command: string, args: Args, localSlices: Slice[] = []): Promise<unknown> {
    const envelopes = fleet.machines().map((m) => ({ machine: m.id, workspace: null, command, args }));
    const slices = await gather(envelopes, { settles: !!fleet.getRegistry(), fresh: true });
    const rawMerged = withOrganizations(fleet.merge(command, [...localSlices, ...slices], null) as { workspaces?: { id?: unknown }[]; active?: unknown } | undefined);
    const catalog = config.catalogWorkspaces?.() ?? null;
    const toCatalogRow = (w: { id: string; name: string; org?: string | null }) => ({
      ...registryRow({ id: w.id, name: w.name, computers: [], projects: [], settings: null, created_at: null }),
      id: w.id,
      ...(w.org ? { account: { org: w.org } } : {}),
    });
    if (!rawMerged && localSlices.length === 0 && slices.length === 0 && catalog !== null) {
      unlisted = true;
      const workspaces = catalog.map(toCatalogRow);
      const ids = workspaces.map((w) => w.id);
      if (!active) active = ids[0] ?? null;
      return { workspaces, active };
    }
    unlisted = !rawMerged;
    if (!rawMerged) throw noAnswer(slices, null);
    let merged: { workspaces?: { id?: unknown }[]; active?: unknown } = rawMerged;
    if (catalog?.length) {
      const existing = new Set((merged.workspaces ?? []).map((w) => w?.id).filter((id): id is string => typeof id === "string"));
      const extra = catalog.filter((w) => !existing.has(w.id)).map(toCatalogRow);
      if (extra.length) merged = { ...merged, workspaces: [...(merged.workspaces ?? []), ...extra] };
    }
    const ids = (merged.workspaces ?? []).map((w) => w?.id).filter((id): id is string => typeof id === "string");
    // Una máquina sin workspaces no deja la página sin ninguno abierto: el primero de la cuenta.
    // El abierto es de la página: que ninguna máquina lo liste no lo cambia por otro (se dice «sin máquina»).
    if (!active) active = typeof merged.active === "string" && ids.includes(merged.active) ? merged.active : (ids[0] ?? null);
    rememberContexts(merged);
    return { ...merged, active };
  }

  async function poll(args: Args, options: Options): Promise<unknown> {
    if (!local) return webPoll();
    const page = (await native("service_poll", args, options)) as { batches?: { events?: { name: string; payload: unknown }[] }[] } | null;
    // El `attention` de aquí habla solo de esta máquina: la ventana recibe la lista de todas.
    if (page && Array.isArray(page.batches) && fleet.machines().length)
      page.batches = page.batches.map((b) =>
        Array.isArray(b?.events) ? { ...b, events: b.events.map((e) => (e.name === "attention" ? { ...e, payload: attention.update(self as string, e.payload) } : e)) } : b,
      );
    return page;
  }

  const webEvents = createWebEventQueue();
  const webPoll = () => webEvents.poll();

  const selfMaterializes = (workspace: string | null) => ({ materializes: !scopedLocal || hasHere(workspace) });

  function machineList() {
    const workspace = active;
    const lead = defaultMachine(workspace);
    const members = new Set(membersOf(workspace));
    // En la web o en contexto de organización, las máquinas no elegibles no sirven ni adoptan el workspace.
    const owned = (!local || !!scopedLocal) && !!workspace;
    const home = config.home?.();
    const selfOs = systemOf(home?.os);
    const selfFeatures = config.engineFeatures?.() ?? home?.features;
    const selfRefuses = !!scopedLocal && !!workspace && !hasHere(workspace);
    return [
      ...(self !== null ? [{ id: self, local: true, active: lead === self, on: true, power: "on" as const, hosts: hasHere(workspace), ...selfMaterializes(workspace), ...(selfRefuses ? { refuses: true } : {}), wakes: home?.wakes ?? false, ...(selfFeatures?.length ? { features: [...selfFeatures] } : {}), ...(home?.version ? { version: home.version } : {}), ...(selfOs ? { os: selfOs } : {}) }] : []),
      // Una de otro contrato no corre tareas nuevas hasta actualizarse.
      ...fleet.machines().filter((m) => fleet.power(m.id) !== "outdated").map((m) => {
        const os = systemOf(m.os);
        const listedHere = workspace ? fleet.lists(m.id, workspace) : null;
        const hostedHere = !!workspace && (owned ? hostsHere(m, workspace) : members.has(m.id));
        const eligible = catalogMember(m, workspace);
        const wakeable = owned && wakeableFor(m, workspace);
        return {
          id: m.id,
          local: false,
          active: lead === m.id,
          on: fleet.power(m.id) === "on",
          connection: fleet.state(m.id),
          power: fleet.power(m.id),
          hosts: workspace ? (hostedHere ? true : listedHere === null && (eligible || wakeable) ? null : false) : null,
          materializes: owned ? (hostedHere || eligible) : adopts(m, workspace),
          refuses: owned ? (!hostedHere && !eligible && !wakeable) : !permitted(m, workspace) && m.kind !== "organization",
          wakes: m.wakes,
          ...(m.features?.length ? { features: [...m.features] } : {}),
          ...(m.version ? { version: m.version } : {}),
          ...(os ? { os } : {}),
        };
      }),
    ];
  }

  /**
   * En la web los ids de otra máquina llevan su prefijo. Si los argumentos
   * nombran una sola, esa es la máquina de la llamada; si nombran dos, `null`
   * y el candado de la flota la rechaza.
   */
  const OWN_ARG = new Set(["id", "session", "parent", "portfolio", "account", "space", "task"]);
  function homeOf(args: Args): string | null {
    const found = new Set<string>();
    const walk = (value: unknown, key: string | null): void => {
      if (typeof value === "string") {
        if (!key || !OWN_ARG.has(key)) return;
        const own = unwrap(value, fleet.remotes());
        if (own) found.add(own.machine);
        return;
      }
      if (Array.isArray(value)) {
        for (const item of value) walk(item, key);
        return;
      }
      if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return;
      for (const [k, item] of Object.entries(value as Record<string, unknown>)) walk(item, k);
    };
    walk(args, null);
    return found.size === 1 ? [...found][0] : null;
  }

  /** Lo de una máquina sin máquina en el sobre, en la web: las cuentas de todas juntas; lo demás, en la que nombra el id o en la que atiende el workspace. */
  async function ofAMachine(command: string, args: Args, workspace: string | null): Promise<unknown> {
    if (command === "list_accounts") {
      const envelopes = membersOf(workspace).map((machine) => ({ machine, workspace, command, args }));
      const slices = await gather(envelopes, { fresh: true });
      const merged = fleet.merge(command, slices, workspace);
      if (merged !== undefined) return merged;
      throw noAnswer(slices, workspace);
    }
    const named = homeOf(args);
    const lead = (named && fleet.has(named) ? named : null) ?? leadOf(workspace) ?? (local && !scopedLocal ? leadOf(null) : null);
    if (!lead) throw noMachine();
    return remote(lead, command, args, callWorkspace(workspace, args));
  }

  /** En el escritorio, las cuentas de esta computadora y las de las demás, agrupadas como en la web: cada una con sus máquinas. */
  async function accountsHere(args: Args, workspace: string | null, options: Options): Promise<unknown> {
    const value = await native("list_accounts", args, options);
    const envelopes = membersOf(workspace).map((machine) => ({ machine, workspace, command: "list_accounts", args }));
    const others = await gather(envelopes, { fresh: true }).catch(() => [] as Slice[]);
    const merged = fleet.merge("list_accounts", [{ machine: self as string, status: "ok", has: true, value, at: Date.now() }, ...others.filter((s) => s.has)], workspace);
    return merged === undefined ? value : merged;
  }

  async function handle(command: string, args: Args = {}, options?: Options): Promise<unknown> {
    if (command === "machine_list") return machineList();
    if (command === "machine_select") {
      const id = args.id;
      if (typeof id === "string" && (id === self && (!scopedLocal || hasHere(active)) || fleet.has(id))) return { runtime: null };
    }
    const machine = headerOf(options, "x-danil-machine");
    // Una lista no lleva el workspace de la página; `workspaces_startup` lleva el que nombra su cabecera: por el relay, sin él no hay activo ni política del Router.
    const asked = command === "list_workspaces" ? null : headerOf(options, "x-danil-workspace");
    const workspace = LISTING.has(command) ? asked : asked ?? active;
    const live = headerOf(options, LIVE_READ);
    if (live) options = withoutHeader(options, LIVE_READ);
    if (local && machine && machine === self && WINDOW_FILES.has(command)) return native(command, args, options);
    if (scopedLocal && machine && machine === self && !LISTING.has(command) && !hasHere(workspace)) throw missing(machine);
    if (command === "list_workspaces") options = withoutHeader(options, "x-danil-workspace");
    if (command === "handler_action") {
      const input = args.input as Args | undefined;
      if (!local || !self || !input || (machine && machine !== self) || namesOther(input) || elsewhere(workspace))
        throw { what: t("shell.machines.local_only"), detail: "handler_local_only" };
      return native(command, { input: fleet.argsFor(self, input) }, options);
    }
    if (STORAGE.has(command) && !workspace) throw { what: { clave: "shell.service.failed" }, detail: "workspace_missing" };
    if (local && (ofThisWindow(command, machine, self) || ofThisMachine(command))) {
      if (ofThisWindow(command, machine, self)) return native(command, args, options);
      try {
        // Los chips de una cuenta actúan en su máquina: la de la cabecera o la que nombra el id.
        const there = machine && machine !== self && fleet.has(machine) ? machine : homeOf(args);
        if (there && fleet.has(there)) return await remote(there, command, args, callWorkspace(workspace, args));
        if (machine && machine !== self) throw new FleetError("unknown_machine", machine);
        // Workspace que vive en otra máquina (la VM de la organización): sus cuentas, allá.
        if (!machine && elsewhere(workspace)) return await ofAMachine(command, args, workspace);
        if (command === "list_accounts" && fleet.machines().length) return await accountsHere(args, workspace, withoutHeader(options, "x-danil-machine"));
      } catch (error) {
        if (error instanceof FleetError) throw named(error);
        throw error;
      }
      return native(command, args, withoutHeader(options, "x-danil-machine"));
    }
    if (!local && command in NO_SETUP) return NO_SETUP[command];
    if (FILES.test(command) && ((machine && machine !== self && fleet.has(machine)) || namesOther(args)))
      throw { what: t("shell.machines.local_only"), detail: "machine_files" };
    try {
      if (command === "list_active_turns") return await readActiveTurns(args, workspace, { fleet, self, machine, native: local ? () => native(command, args, options) : null, here: !elsewhere(workspace) });
      if (machine && machine === self && (STORAGE.has(command) || command === "list_workspaces" || command === "workspaces_startup" || command === "set_provider_consent")) {
        if (STORAGE.has(command) && !hasHere(workspace)) throw missing(machine);
        const value = await native(command, fleet.argsFor(machine, args), withoutHeader(options, "x-danil-machine"));
        if (scopedLocal && LISTING.has(command) && value && typeof value === "object") {
          const row = value as { workspaces?: { id?: unknown }[]; active?: unknown };
          const workspaces = Array.isArray(row.workspaces)
            ? row.workspaces.filter((w) => typeof w?.id === "string" && scopedLocal(w.id))
            : undefined;
          const activeUpdate = "active" in row
            ? { active: typeof row.active === "string" && scopedLocal(row.active) ? row.active : null }
            : {};
          return { ...row, ...(workspaces !== undefined ? { workspaces } : {}), ...activeUpdate };
        }
        return value;
      }
      // Elegida esta computadora para algo nuevo: se crea aquí aunque el workspace viva en otra.
      if (local && machine && machine === self && (CREATE.has(command) || command === "get_project_directory")) {
        const opts = withoutHeader(options, "x-danil-machine");
        const targetWorkspace = callWorkspace(workspace, args);
        if (CREATE.has(command) && targetWorkspace && !hasHere(targetWorkspace)) {
          await native("materialize_workspace", { id: targetWorkspace }, opts);
          listed?.add(targetWorkspace);
        }
        return await callLocal(command, targetWorkspace, args, opts);
      }
      if (machine && machine !== self && fleet.has(machine)) {
        const targetInfo = fleet.info(machine);
        const scopedWs = callWorkspace(workspace, args);
        if (
          (!local || scopedLocal)
          && scopedWs
          && !LISTING.has(command)
          && !CREATE.has(command)
          && !ofThisMachine(command)
          && command !== "list_workspace_attention"
          && targetInfo
          && !hostsHere(targetInfo, scopedWs)
          && !catalogMember(targetInfo, scopedWs)
          && !wakeableFor(targetInfo, scopedWs)
        ) {
          if (fleet.lists(machine, scopedWs) === null && Boolean(config.organizationCatalog) && targetInfo.hosted === false) {
            await fleet.read({ machine, workspace: null, command: "list_workspaces", args: {} }).catch(() => null);
          }
          if (fleet.lists(machine, scopedWs) === false) throw missing(machine);
        }
        return await remote(machine, command, args, scopedWs, live);
      }
      // Una máquina que ya no es de la cuenta no se cambia por otra en silencio.
      if (machine && machine !== self) throw new FleetError("unknown_machine", machine);
      if (!local && ofThisMachine(command)) return await ofAMachine(command, args, workspace);
      if (!local) {
        const named = homeOf(args);
        if (named && fleet.has(named)) return await remote(named, command, args, callWorkspace(workspace, args), live);
      }
      const opts = withoutHeader(options, "x-danil-machine");
      if (command === "set_active_workspace" && typeof args.id === "string") {
        const id = args.id;
        // En la web el activo es de la página: el relay no lo cambia en ninguna máquina.
        if (elsewhere(id)) {
          active = id;
          return null;
        }
        const value = await native(command, args, opts);
        active = id;
        return value;
      }
      if (LISTING.has(command)) return await listing(command, args, opts);
      if (command === "service_poll") return await poll(args, opts);
      if (FAN.has(command)) return await fanRead(command, args, workspace, opts);
      const context = !local ? contextOwner(command, args, workspace) : null;
      if (context) return await remote(context, command, args, callWorkspace(workspace, args), live);
      if (elsewhere(workspace)) {
        // En la web, un workspace sin máquinas propias en el registro se atiende en la VM de la cuenta, como las cuentas de IA.
        const lead = leadOf(workspace);
        if (lead) return await remote(lead, command, args, callWorkspace(workspace, args), live);
        if (!local || scopedLocal) throw noMachine();
      }
      const value = await callLocal(command, workspace, args, opts);
      rememberSources(command, self as string, workspace, value);
      if (command === "remove_workspace" && args.id === active) active = null;
      return value;
    } catch (error) {
      if (error instanceof FleetError) throw named(error);
      throw error;
    }
  }

  const namesOther = (args: Args) => {
    if (self === null) return true;
    try {
      fleet.argsFor(self, args);
      return false;
    } catch {
      return true;
    }
  };

  /** Eventos de otra máquina: `attention` sale como la lista de todas. */
  function events(machine: string, list: { name: string; payload: unknown }[], context?: { cursor?: number | null; runtime?: string; replay?: boolean; replayId?: string; gap?: boolean; resync?: boolean }) {
    // Un cambio de tarea, carpeta, portafolio o espacio (`cli-changed`)
    // invalida el intervalo: la relectura que dispara el evento debe consultar
    // la VM aunque acabemos de leer su lista.
    if (list.some((event) => event.name === "session" || event.name === "cli-changed" || event.name === "attention")) {
      for (const id of [...lastRead.keys()]) {
        const [owner, command] = JSON.parse(id) as [string, string];
        if (owner === machine && (FAN.has(command) || LISTING.has(command))) lastRead.delete(id);
      }
    }
    // `machine-usage` y `loopback-login` no dicen de qué máquina llegan: se marcan con `machine`.
    const mapped = list.map((e) => (e.name === "attention" ? { ...e, payload: attention.update(machine, e.payload) }
      : (e.name === "machine-usage" || e.name === "loopback-login") && e.payload && typeof e.payload === "object"
        ? { ...e, payload: { ...(e.payload as Record<string, unknown>), machine } } : e));
    if (local || config.deliverRemote) config.deliver?.(mapped);
    else webEvents.push(mapped, context);
  }

  /** Dónde se crea algo nuevo de `workspace` ahora y si esa máquina lo encabeza; `null` si ninguna puede. */
  function createsOn(workspace: string | null): { machine: string; lead: boolean } | null {
    const ws = workspace ?? active;
    const picked = config.pickedFor?.(ws) ?? null;
    const lead = defaultMachine(ws);
    // Una elegida que no tiene permiso en este workspace no cuenta: «Ejecutar en» no la ofrece aquí.
    const runs = (id: string) => {
      if (id === self) return !scopedLocal || hasHere(ws);
      const info = fleet.info(id);
      if (!info) return false;
      if (!ws) return true;
      return local && !scopedLocal
        ? fleet.membersOf(ws).includes(id) || permitted(info, ws)
        : membersOf(ws).includes(id) || wakeableFor(info, ws);
    };
    const machine = picked && runs(picked) ? picked : lead;
    return machine ? { machine, lead: machine === lead } : null;
  }

  /** `state.changed` de esta máquina: lo leído de ese recurso se vuelve a pedir con su versión. */
  function stateChanged(payload: unknown) {
    const { workspace, resource } = (payload ?? {}) as { workspace?: unknown; resource?: unknown };
    if (typeof workspace !== "string" || typeof resource !== "string") return;
    const known = index.get(indexKey(workspace, null, resource));
    if (known) known.stale = true;
  }

  /** `state.copy_changed`: cambió la copia de otra máquina; solo ese recurso se vuelve a pedir y la barra lo relee. */
  function copyChanged(payload: unknown) {
    const { workspace, machine, resource } = (payload ?? {}) as { workspace?: unknown; machine?: unknown; resource?: unknown };
    if (typeof workspace !== "string" || typeof machine !== "string" || typeof resource !== "string") return;
    const known = index.get(indexKey(workspace, machine, resource));
    if (known) known.stale = true;
    if (workspace !== active) return;
    if (resource === "tasks") notify("list_live_sessions");
    if (resource === "projects") notify("list_projects");
  }

  return {
    handle,
    events,
    stateChanged,
    copyChanged,
    deferredChanged,
    createsOn,
    activeWorkspace: () => active,
    /** Si nadie dijo los workspaces la última vez: al encenderse una máquina, la ventana los vuelve a leer. */
    unlisted: () => unlisted,
    forget(machine: string) {
      attention.forget(machine);
      clearMachineLastRead(machine);
      for (const [key, envelope] of sessionReads) if (envelope.machine === machine) sessionReads.delete(key);
      for (const key of freshSessions) if (key.startsWith(`${machine}\0`)) freshSessions.delete(key);
    },
    /** El registro de la cuenta cambió (un workspace recién vinculado): la próxima lista lo vuelve a leer. */
    registryChanged() {
      registryAt = 0;
      for (const id of [...lastRead.keys()]) {
        const [, command] = JSON.parse(id) as [string, string];
        if (LISTING.has(command)) lastRead.delete(id);
      }
    },
    close() {
      sessionReads.clear();
      freshSessions.clear();
      clearTimeout(notifyTimer);
      webEvents.close();
      fleet.close();
    },
  };
}

export const createRouter = (config: ContextRouterConfig) => createContextRouter(config, createRouterCore);
export type Router = ReturnType<typeof createRouter>;
