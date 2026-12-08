import "../../../../ui/src/locales/danilPhrases";
import "../../../../ui/src/locales/settingsPhrases";
import Plus from "lucide-solid/icons/plus";
import { createEffect, createMemo, createSignal, For, type JSX, on, onCleanup, onMount, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { isNoMachines, machineAvailability } from "../../../../host/src/platform";
import { t } from "../../../../ui/src/lib/i18n";
import { deleteAgent, listMachineAgents } from "../queries/engine-agents";
import type { AgentProfile, CatalogoDeAgentes, HandlerDefinition } from "../../../../ui/src/lib/model";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { EmptyState } from "../../../../ui/src/EmptyState";
import { prosaDe } from "../../../../ui/src/Failure";
import type { ModelChoices } from "../../../../ui/src/lib/model-choices";
import { createFreeRouterConsent } from "./free-router-consent";
import type { PiezasDeAjustes } from "../model/features-port";
import type { MaquinasDeAjustes } from "../model/machines-port";
import { isCalmMachineFailure, isCalmMachinePhase } from "../model/settings-machine-state";
import { ensureMachineReady, onMachineReady, useSettingsMachinePhase } from "../queries/machine-ready";
import { MachineOfflineBanner } from "./MachineOfflineBanner";
import { MachineRequiredNotice, MachineRequiredState } from "./MachineRequiredNotice";
import AgentPackages from "./AgentPackages";
import { createAgentPackages } from "../queries/agent-packages-store";
import { createWorkspaceRole } from "../queries/workspace-role";
import { resolveAccountGroup } from "../model/account-plan";
import { agentEntryKey, agentOrigin, declaredIcon, agentProject, agentShadowedBy, describeAlsoIn, isKnownPackage, packageAgentLabelKey, packageMarkKey, resolveAgentsInContext, type AgentOrigin, type LeveledAgent, type MachinePackageAgent, type MergedAgent } from "../model/agent-packages";
import type { SesionesDeAjustes } from "../model/sessions-port";
import { accountAgentIcon, type PackagesScope } from "../queries/agent-packages";
import { SettingsPanel, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";

/**
 * Una fila del catálogo: un agente en un nivel y, si es de repo o de proyecto, en su carpeta (`project`).
 * `own`: lo declara la máquina (se puede borrar si es del workspace).
 */
type Fila = { id: string; origin: AgentOrigin | null; shadowedBy: AgentOrigin | null; project: string | null; own: boolean; agent: HandlerDefinition; profile: AgentProfile; folders: string[] };

/**
 * Todo lo que lista la máquina, una fila por (nivel, carpeta, nombre). Qué se ve no se decide aquí:
 * lo decide `resolveAgentsInContext` con el contexto de esta pantalla (el workspace).
 */
function filasDelCatalogo(catalog: CatalogoDeAgentes): Fila[] {
  const rows = new Map<string, Fila>();
  const add = (own: boolean, listedIn: string | null, row: { agent: HandlerDefinition; profile: AgentProfile; folders: string[] }) => {
    const origin = agentOrigin(row.agent);
    const project = agentProject(row.agent, listedIn);
    const id = agentEntryKey(origin, row.agent.name, project);
    if (!rows.has(id)) rows.set(id, { id, origin, shadowedBy: agentShadowedBy(row.agent), project, own, agent: row.agent, profile: row.profile, folders: row.folders });
  };
  for (const row of catalog.own) add(true, row.folders[0] ?? null, row);
  // El catálogo del repositorio es el nivel `repo` por su fuente, traiga o no `own_scope`: uno por carpeta.
  for (const row of catalog.repository ?? []) {
    const agent = { ...row.agent, level: row.agent.level ?? "repo" as const };
    for (const folder of row.folders.length ? row.folders : [""]) add(false, folder || null, { ...row, agent });
  }
  return [...rows.values()];
}

/** Su descripción y, si el mismo nombre está en otro nivel, dónde más está definido (y quién lo tapa). */
function AgentDescription(props: { text: string | null | undefined; also: string | null }) {
  return <span class="grid gap-1">
    <Show when={props.text}>{text => <span>{text()}</span>}</Show>
    <Show when={props.also}>{also => <span data-agent-also-defined="">{also()}</span>}</Show>
  </span>;
}

export default function Agents(props: {
  modelos: ModelChoices;
  piezas: PiezasDeAjustes;
  proyecto: string;
  onAgentProfile?: (project: string, name: string) => void;
  after?: JSX.Element;
  /** Id del workspace en el motor y contexto de la sesión: los paquetes se leen por el borde. */
  workspace?: string | null;
  context?: string | null;
  sesiones?: SesionesDeAjustes;
  maquinas?: MaquinasDeAjustes;
}) {
  const { AgentAvatar, NewAgent, displayName, notifyProfiles } = props.piezas;
  const machinePhase = useSettingsMachinePhase(() => props.maquinas);
  /** Lo que lista la máquina en todos sus niveles y carpetas (`filasDelCatalogo`), sin resolver. */
  const [agents, setAgents] = createStore<Fila[]>([]);
  const [ready, setReady] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [creating, setCreating] = createSignal(false);
  const [deleting, setDeleting] = createSignal<Fila | null>(null);
  const [busy, setBusy] = createSignal(false);
  const rail = () => props.sesiones?.sessionRailState();
  const group = createMemo(() => {
    const r = rail();
    const workspace = props.workspace;
    return r && workspace ? resolveAccountGroup(r.groups(), { workspace, context: props.context ?? null }) ?? null : null;
  });
  const role = createWorkspaceRole(group, () => props.workspace ?? null, () => {
    const r = rail();
    return r ? (context, method, path) => r.sessions.send(context, method, path) : null;
  });
  const scope = createMemo<PackagesScope | null>(() => {
    const r = rail();
    const g = group();
    const workspace = props.workspace;
    if (!r || !g || !workspace) return null;
    return { context: g.context_id, workspace, role: role(), send: (context, method, path, body, key) => r.sessions.send(context, method, path, body, key) };
  }, null, { equals: (a, b) => a?.context === b?.context && a?.workspace === b?.workspace && a?.role === b?.role });
  const packages = createAgentPackages(scope);
  const accountIcon = (name: string) => accountAgentIcon(packages.view(), name);
  /** Los agentes de un paquete que la máquina ya lista: también salen en el detalle de su tarjeta, con «Abrir perfil». */
  const [machinePackageAgents, setMachinePackageAgents] = createSignal<readonly MachinePackageAgent[]>([]);
  /**
   * «Agentes del workspace» es el contexto sin proyecto (Alejandro, 2026-11-30): solo los del nivel
   * workspace, paquete incluido, más los del repo `.agents/` de la cuenta que la máquina aún no
   * sincronizó. Los de repo o de proyecto se ven en el contexto de su proyecto, no aquí.
   */
  const merged = createMemo(() => {
    const view = packages.view();
    const listed = agents.map((row): LeveledAgent<Fila> => ({ name: row.agent.name, origin: row.origin, shadowedBy: row.shadowedBy, package: row.agent.package ?? null, project: row.project, item: row }));
    return resolveAgentsInContext(listed, view?.kind === "ready" ? view.agents : [], {});
  });
  // Filas con identidad estable: la misma entrada no remonta su fila (ni vuelve a pedir su avatar).
  const stable = new Map<string, MergedAgent<Fila> & { row: Fila }>();
  const shownMachine = createMemo(() => merged().flatMap((entry) => {
    if (!entry.item) return [];
    const key = entry.item.id;
    const before = stable.get(key);
    const same = before && before.item === entry.item && before.package === entry.package && JSON.stringify(before.alsoIn) === JSON.stringify(entry.alsoIn);
    const next = same ? before : { ...entry, row: entry.item };
    stable.set(key, next);
    return [next];
  }));
  const accountStable = new Map<string, MergedAgent<Fila>>();
  const shownAccount = createMemo(() => merged().filter((entry) => entry.pendingSync).map((entry) => {
    const before = accountStable.get(entry.name);
    const same = before && before.package === entry.package && JSON.stringify(before.alsoIn) === JSON.stringify(entry.alsoIn);
    const next = same ? before : entry;
    accountStable.set(entry.name, next);
    return next;
  }));
  const packageMark = (name: string | null | undefined) => {
    const key = packageMarkKey(name);
    return key ? t(`settings.${key}`) : null;
  };
  const alsoDefined = (entry: MergedAgent<Fila>) => describeAlsoIn(entry, {
    origin: (origin) => t(`settings.agents.origin.${origin}`),
    mark: packageMark,
    line: (levels, winner) => t("settings.agents.also_defined", { levels, winner }),
  });
  const repoAgentLabel = (name: string, pkgName: string | null) => {
    const key = packageAgentLabelKey(pkgName, name);
    return key ? t(`settings.${key}`) : name;
  };
  let generation = 0;
  async function refresh() {
    const current = ++generation;
    if (isNoMachines()) {
      setAgents(reconcile([], { key: "id" }));
      setMachinePackageAgents([]);
      setError(null);
      setReady(true);
      return;
    }
    try {
      const catalog = await listMachineAgents<CatalogoDeAgentes>();
      if (current !== generation) return;
      const rows = filasDelCatalogo(catalog);
      // Un paquete es del workspace: una copia en el repo de una carpeta no es del paquete.
      setMachinePackageAgents(rows.flatMap((row) => row.origin === "workspace" && isKnownPackage(row.agent.package) ? [{ name: row.agent.name, package: row.agent.package, icon: row.profile.icon }] : []));
      // Los de un paquete son agentes del workspace como los demás (Alejandro, 2026-11-30): llevan su marca.
      setAgents(reconcile(rows, { key: "id" }));
      setError(null);
    } catch (e) {
      if (current !== generation || isNoMachines()) return;
      if (isCalmMachineFailure(e, machinePhase())) {
        setError(null);
        return;
      }
      setError(prosaDe(e));
    }
    finally { if (current === generation) setReady(true); }
  }
  onMount(() => {
    void refresh();
    const reload = () => { void refresh(); };
    for (const event of ["harness:encargados", "harness:profiles", "harness:workspace"]) window.addEventListener(event, reload);
    onCleanup(() => {
      generation++;
      for (const event of ["harness:encargados", "harness:profiles", "harness:workspace"]) window.removeEventListener(event, reload);
    });
  });
  let lastAvailability = machineAvailability().kind;
  createEffect(on(() => machineAvailability().kind, (kind) => {
    const prev = lastAvailability;
    lastAvailability = kind;
    if (kind === prev) return;
    if (kind === "no_machines") {
      setAgents(reconcile([], { key: "id" }));
      setMachinePackageAgents([]);
      setError(null);
      setReady(true);
      return;
    }
    if (prev === "no_machines" && (kind === "ready" || kind === "offline")) void refresh();
  }, { defer: true }));
  onMachineReady(() => props.maquinas, () => {
    setError(null);
    void refresh();
  });
  async function remove() {
    const row = deleting();
    if (!row || row.agent.package || busy()) return;
    setBusy(true);
    try {
      await ensureMachineReady(props.maquinas);
      await deleteAgent({ project: "", name: row.agent.name });
      setDeleting(null);
      notifyProfiles();
      window.dispatchEvent(new Event("harness:encargados"));
      await refresh();
    } catch (e) { setError(prosaDe(e)); }
    finally { setBusy(false); }
  }
  async function abrirCrear() {
    if (busy()) return;
    setError(null);
    if (machinePhase().kind !== "ready") {
      setBusy(true);
      try {
        await ensureMachineReady(props.maquinas);
      } catch (e) {
        setError(prosaDe(e));
        return;
      } finally {
        setBusy(false);
      }
    }
    setCreating(true);
  }
  return <SettingsPanel>
    <AgentPackages state={packages} piezas={props.piezas} machine={machinePackageAgents()} onAgentProfile={(name) => props.onAgentProfile?.("", name)} />
    <SettingsSection aria-labelledby="agents-own" title={<span id="agents-own">{t("settings.agents.own_title")}</span>} aside={
      <Show when={!isNoMachines()}>
        <Button variant="secondary" size="sm" disabled={busy()} onClick={() => void abrirCrear()}><Plus size={14} />{t("settings.agents.new")}</Button>
      </Show>
    }>
      <Show when={!isNoMachines() || shownAccount().length} fallback={<MachineRequiredState />}>
      <MachineOfflineBanner maquinas={props.maquinas} hasCachedData={shownMachine().length > 0} />
      <Show when={error()}>{message => <p role="alert" class="text-caption text-error-strong">{message()}</p>}</Show>
      <Show when={ready() && !merged().length && !error() && !isCalmMachinePhase(machinePhase())}><EmptyState title={t("settings.agents.own_empty")} /></Show>
      <div role="list">
        <For each={shownMachine()}>{entry => <SettingsRow role="listitem" data-agent-entry={entry.name} data-agent-origin={entry.origin ?? undefined}
          lead={<AgentAvatar name={entry.name} icon={declaredIcon(entry.row.profile.icon, accountIcon(entry.name), entry.origin)} status="awake" size={36} />}
          label={
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate">{entry.row.profile.display_name?.trim() || repoAgentLabel(entry.name, entry.package)}</span>
              <Show when={entry.row.agent.managed}>
                <Badge tone="info" class="shrink-0">{t("settings.scope.organization")}</Badge>
              </Show>
              <Show when={packageMark(entry.package)}>{mark => <Badge class="shrink-0" data-agent-package-mark={entry.package ?? undefined}>{mark()}</Badge>}</Show>
            </span>
          }
          description={<AgentDescription text={entry.row.agent.description} also={alsoDefined(entry)} />}>
          <Button variant="secondary" size="sm" onClick={() => props.onAgentProfile?.(entry.project ?? "", entry.name)}>{t("settings.agents.open_profile")}</Button>
          <Show when={entry.origin === "workspace" && entry.row.own && !entry.package && !entry.row.agent.managed}>
            <Button variant="ghost" size="compact" onClick={() => { setError(null); setDeleting(entry.row); }}>{t("projects.agents.profile_delete")}</Button>
          </Show>
        </SettingsRow>}</For>
        <For each={shownAccount()}>{entry => <SettingsRow role="listitem" data-account-agent={entry.name} data-agent-entry={entry.name} data-agent-origin="workspace"
          lead={<AgentAvatar name={entry.name} icon={declaredIcon(null, accountIcon(entry.name), "workspace")} status="asleep" size={36} />}
          label={
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate">{repoAgentLabel(entry.name, entry.package)}</span>
              <Show when={packageMark(entry.package)}>{mark => <Badge class="shrink-0" data-agent-package-mark={entry.package ?? undefined}>{mark()}</Badge>}</Show>
            </span>
          }
          description={<AgentDescription text={t("settings.agent_packages.pending_sync")} also={alsoDefined(entry)} />} />}</For>
      </div>
      <Show when={isNoMachines()}><MachineRequiredNotice /></Show>
      </Show>
    </SettingsSection>
    <NewAgent abierto={creating()} onAbrir={setCreating} project="" workspaceOnly modelos={props.modelos} createFreeRouterConsent={createFreeRouterConsent} onCreado={() => { void refresh(); }} />
    <Dialog open={deleting() !== null} onOpenChange={open => { if (!open && !busy()) setDeleting(null); }}>
      <Show when={deleting()}>{row => <DialogContent role="alertdialog" aria-describedby="delete-workspace-agent">
        <DialogTitle>{t("projects.agents.profile_delete_title", { name: displayName(row().agent.name, row().profile) })}</DialogTitle>
        <p id="delete-workspace-agent" class="text-ui text-neutral-500">{t("projects.agents.profile_delete_what")}</p>
        <Show when={error()}>{message => <p role="alert" class="text-caption text-error-strong">{message()}</p>}</Show>
        <div class="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy()} onClick={() => setDeleting(null)}>{t("projects.agents.profile_delete_cancel")}</Button>
          <Button disabled={busy()} onClick={() => void remove()}>{t("projects.agents.profile_delete_confirm")}</Button>
        </div>
      </DialogContent>}</Show>
    </Dialog>
    {props.after}
  </SettingsPanel>;
}
