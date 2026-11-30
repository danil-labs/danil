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
import { MachineRequiredNotice, MachineRequiredState } from "./MachineRequiredNotice";
import AgentPackages from "./AgentPackages";
import { createAgentPackages } from "../queries/agent-packages-store";
import { createWorkspaceRole } from "../queries/workspace-role";
import { resolveAccountGroup } from "../model/account-plan";
import { agentEntryKey, agentLabelKey, agentOrigin, AGENT_PACKAGES, agentShadowedBy, isKnownPackage, packageTextKey, repoAgentsMissingFrom, resolveAgentLevels, type AgentOrigin, type LeveledAgent, type MachinePackageAgent, type RepoAgent } from "../model/agent-packages";
import type { SesionesDeAjustes } from "../model/sessions-port";
import type { PackagesScope } from "../queries/agent-packages";
import { SettingsPanel, SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";

/** Una fila de la lista: un agente en un nivel. `own`: lo declara la máquina (se puede borrar si es del workspace). */
type Fila = { id: string; origin: AgentOrigin; shadowedBy: AgentOrigin | null; own: boolean; agent: HandlerDefinition; profile: AgentProfile; folders: string[] };

/** Los agentes de la máquina en los tres niveles, sin repetir una misma (nivel, nombre). */
function filasDelCatalogo(catalog: CatalogoDeAgentes): Fila[] {
  const rows = new Map<string, Fila>();
  const add = (own: boolean, row: { agent: HandlerDefinition; profile: AgentProfile; folders: string[] }) => {
    const origin = agentOrigin(row.agent);
    const id = agentEntryKey(origin, row.agent.name);
    if (!rows.has(id)) rows.set(id, { id, origin, shadowedBy: agentShadowedBy(row.agent), own, agent: row.agent, profile: row.profile, folders: row.folders });
  };
  for (const row of catalog.own) add(true, row);
  for (const row of catalog.repository ?? []) add(false, row);
  return [...rows.values()];
}

/** Su descripción y, si el mismo nombre está en otro nivel, dónde más está definido (y quién lo tapa). */
function AgentDescription(props: { text: string | null | undefined; also: string | null }) {
  return <span class="grid gap-1">
    <Show when={props.text}>{text => <span>{text()}</span>}</Show>
    <Show when={props.also}>{also => <span data-agent-also-defined="">{also()}</span>}</Show>
  </span>;
}

/** La etiqueta de su nivel (Repo, Proyecto o Workspace). Los íconos de los agentes Business llegan aparte a `packages/ui`. */
function OriginBadge(props: { origin: AgentOrigin }) {
  return <Badge forma="dato" class="shrink-0" data-agent-origin-badge={props.origin}>{t(`settings.agents.origin.${props.origin}`)}</Badge>;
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
}) {
  const { AstroAvatar, NewAgent, displayName, notifyProfiles } = props.piezas;
  /**
   * Los agentes de los tres niveles juntos (`repo`, `project`, `workspace`), cada uno con su origen. El
   * mismo nombre en dos niveles son dos filas; no se decide aquí cuál gana (solo `shadowed_by` lo marca).
   */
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
  /** Los agentes de un paquete que la máquina ya lista: también salen en el detalle de su tarjeta, con «Abrir perfil». */
  const [machinePackageAgents, setMachinePackageAgents] = createSignal<readonly MachinePackageAgent[]>([]);
  /**
   * Los agentes del repo `.agents/` de la cuenta que la máquina aún no lista (no sincronizó, o no hay
   * máquina): son agentes del workspace como los demás, sin duplicar los que vienen de las dos fuentes.
   */
  const accountOnly = createMemo(() => {
    const view = packages.view();
    return view?.kind === "ready" ? repoAgentsMissingFrom(view.agents, agents.map((row) => row.id)) : [];
  });
  /**
   * Una fila por nombre: gana el nivel más específico (repo > proyecto > workspace, `resolveAgentLevels`);
   * los tapados no se listan y se nombran en la fila del que gana.
   */
  const resolved = createMemo(() => resolveAgentLevels<Fila | RepoAgent>([
    ...agents.map((row): LeveledAgent<Fila | RepoAgent> => ({ name: row.agent.name, origin: row.origin, shadowedBy: row.shadowedBy, package: row.agent.package ?? null, item: row })),
    ...accountOnly().map((agent): LeveledAgent<Fila | RepoAgent> => ({ name: agent.name, origin: "workspace", shadowedBy: null, package: agent.package, item: agent })),
  ]));
  const shownMachine = () => resolved().shown.flatMap((entry) => ("agent" in entry.item ? [entry.item] : []));
  const shownAccount = () => resolved().shown.flatMap((entry) => ("agent" in entry.item ? [] : [entry.item]));
  const alsoDefined = (name: string) => {
    const losers = resolved().shadowed.get(name);
    if (!losers?.length) return null;
    const levels = losers.map((entry) => {
      const mark = packageMark(entry.package);
      return mark ? `${t(`settings.agents.origin.${entry.origin}`)} (${mark})` : t(`settings.agents.origin.${entry.origin}`);
    }).join(", ");
    return t("settings.agents.also_defined", { levels, winner: t(`settings.agents.origin.${losers[0].shadowedBy ?? "repo"}`) });
  };
  const packageMark = (name: string | null | undefined) => {
    const pkg = AGENT_PACKAGES.find((p) => p.name === name);
    return pkg ? t(`settings.${packageTextKey(pkg, "title")}`) : null;
  };
  const repoAgentLabel = (name: string, pkgName: string | null) => {
    const pkg = AGENT_PACKAGES.find((p) => p.name === pkgName);
    const key = pkg ? agentLabelKey(pkg, name) : null;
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
      setMachinePackageAgents(rows.flatMap((row) => isKnownPackage(row.agent.package) ? [{ name: row.agent.name, package: row.agent.package }] : []));
      // Los de un paquete son agentes del workspace como los demás (Alejandro, 2026-11-30): llevan su marca.
      setAgents(reconcile(rows, { key: "id" }));
      setError(null);
    } catch (e) { if (current === generation && !isNoMachines()) setError(prosaDe(e)); }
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
  async function remove() {
    const row = deleting();
    if (!row || row.agent.package || busy()) return;
    setBusy(true);
    try {
      await deleteAgent({ project: "", name: row.agent.name });
      setDeleting(null);
      notifyProfiles();
      window.dispatchEvent(new Event("harness:encargados"));
      await refresh();
    } catch (e) { setError(prosaDe(e)); }
    finally { setBusy(false); }
  }
  return <SettingsPanel>
    <AgentPackages state={packages} piezas={props.piezas} machine={machinePackageAgents()} onAgentProfile={(name) => props.onAgentProfile?.("", name)} />
    <SettingsSection aria-labelledby="agents-own" title={<span id="agents-own">{t("settings.agents.own_title")}</span>} aside={
      <Show when={!isNoMachines()}>
        <Button variant="secondary" size="sm" onClick={() => setCreating(true)}><Plus size={14} />{t("settings.agents.new")}</Button>
      </Show>
    }>
      <Show when={!isNoMachines() || accountOnly().length} fallback={<MachineRequiredState />}>
      <Show when={error()}>{message => <p role="alert" class="text-caption text-error-strong">{message()}</p>}</Show>
      <Show when={ready() && !resolved().shown.length && !error()}><EmptyState title={t("settings.agents.own_empty")} /></Show>
      <div role="list">
        <For each={shownMachine()}>{row => <SettingsRow role="listitem" data-agent-entry={row.agent.name} data-agent-origin={row.origin}
          lead={<AstroAvatar name={row.agent.name} body={row.profile.body} avatar={row.profile.avatar} status="awake" size={36} />}
          label={
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate">{displayName(row.agent.name, row.profile)}</span>
              <OriginBadge origin={row.origin} />
              <Show when={row.agent.managed}>
                <Badge tone="info" class="shrink-0">{t("settings.scope.organization")}</Badge>
              </Show>
              <Show when={packageMark(row.agent.package)}>{mark => <Badge class="shrink-0" data-agent-package-mark={row.agent.package}>{mark()}</Badge>}</Show>
            </span>
          }
          description={<AgentDescription text={row.agent.description} also={alsoDefined(row.agent.name)} />}>
          <Button variant="secondary" size="sm" onClick={() => props.onAgentProfile?.(row.origin === "workspace" ? "" : row.folders[0] ?? "", row.agent.name)}>{t("settings.agents.open_profile")}</Button>
          <Show when={row.origin === "workspace" && row.own && !row.agent.package && !row.agent.managed}>
            <Button variant="ghost" size="compact" onClick={() => { setError(null); setDeleting(row); }}>{t("projects.agents.profile_delete")}</Button>
          </Show>
        </SettingsRow>}</For>
        <For each={shownAccount()}>{item => <SettingsRow role="listitem" data-account-agent={item.name} data-agent-entry={item.name} data-agent-origin="workspace"
          lead={<AstroAvatar name={item.name} body={item.package ? `${item.package}-${item.name}` : undefined} status="asleep" size={36} />}
          label={
            <span class="flex min-w-0 items-center gap-2">
              <span class="truncate">{repoAgentLabel(item.name, item.package)}</span>
              <OriginBadge origin="workspace" />
              <Show when={packageMark(item.package)}>{mark => <Badge class="shrink-0" data-agent-package-mark={item.package ?? undefined}>{mark()}</Badge>}</Show>
            </span>
          }
          description={<AgentDescription text={t("settings.agent_packages.pending_sync")} also={alsoDefined(item.name)} />} />}</For>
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
