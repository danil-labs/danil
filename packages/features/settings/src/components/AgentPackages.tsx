import PackageIcon from "lucide-solid/icons/package";
import { createSignal, For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";
import {
  AGENT_PACKAGES,
  agentLabelKey,
  declaredIcon,
  installedSkills,
  installGate,
  packageAgentNames,
  packageTextKey,
  sharedSkills,
  templateRow,
  versionOf,
  type AgentPackage,
  type MachinePackageAgent,
  type PackageRow,
} from "../model/agent-packages";
import type { PiezasDeAjustes } from "../model/features-port";
import type { AgentPackagesState } from "../queries/agent-packages-store";
import { accountAgentIcon } from "../queries/agent-packages";

const NOTICE_KEYS = {
  not_yet: "settings.agent_packages.notice.not_yet",
  retry_exhausted: "settings.agent_packages.notice.retry_exhausted",
  template_empty: "settings.agent_packages.notice.template_empty",
  manifest_broken: "settings.agent_packages.notice.manifest_broken",
  forbidden: "settings.agent_packages.notice.forbidden",
  error: "settings.agent_packages.notice.error",
} as const;

const title = (pkg: AgentPackage) => t(`settings.${packageTextKey(pkg, "title")}`);
const description = (pkg: AgentPackage) => t(`settings.${packageTextKey(pkg, "description")}`);
const agentName = (pkg: AgentPackage, name: string) => {
  const key = agentLabelKey(pkg, name);
  return key ? t(`settings.${key}`) : name;
};
const includes = (agents: readonly string[]) => t("settings.agent_packages.includes", { agents: agents.map((a) => `@${a}`).join(", ") });

/**
 * Configuración › Agentes y skills › Agentes: los paquetes de agentes del workspace. Sus agentes
 * se ven aquí y en su detalle, no en «Agentes propios». `machine`: los agentes de un paquete que la
 * máquina ya lista; salen en su tarjeta con «Abrir perfil» esté como esté el borde o el repo.
 */
export default function AgentPackages(props: { state: AgentPackagesState; piezas: PiezasDeAjustes; machine: readonly MachinePackageAgent[]; onAgentProfile?: (name: string) => void }) {
  const [detail, setDetail] = createSignal<PackageRow | null>(null);
  const view = () => props.state.view();
  const ready = () => { const v = view(); return v?.kind === "ready" ? v : null; };
  const gate = () => installGate(props.state.role());
  const reason = () => { const g = gate(); return g.allowed || g.reason === "role_pending" ? null : t(`settings.agent_packages.reason.${g.reason}`); };
  const open = (row: PackageRow) => {
    setDetail(row);
    props.state.describe();
  };

  return <SettingsSection
    aria-labelledby="agent-packages"
    title={<span id="agent-packages">{t("settings.agent_packages.title")}</span>}
    description={t("settings.agent_packages.lead")}
  >
    <Show when={view()?.kind === "forbidden"}>
      <p role="alert" class="text-caption text-error-strong" data-testid="agent-packages-forbidden">{t("settings.agent_packages.load_forbidden")}</p>
    </Show>
    <Show when={view()?.kind === "error"}>
      <p role="alert" class="text-caption text-error-strong">{t("settings.agent_packages.load_error")}</p>
    </Show>
    <div role="list">
      <For each={ready()?.rows ?? null} fallback={<For each={AGENT_PACKAGES}>{pkg =>
        <PendingRow pkg={pkg} machine={props.machine} waiting={view()?.kind === "not_yet"} onDetail={() => open(templateRow(pkg))} />
      }</For>}>{row => {
        const installed = () => row.state.kind === "installed";
        return <SettingsRow role="listitem" data-agent-package={row.pkg.name} data-installed={installed() ? "true" : "false"}
          lead={<PackageLead />}
          label={
            <span class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="truncate">{title(row.pkg)}</span>
              <Show when={installed()}>
                <Badge tone="success" class="shrink-0" data-testid="agent-package-installed">{t("settings.agent_packages.installed")}</Badge>
              </Show>
              <Show when={versionOf(row)}>{v => <Badge forma="dato" class="shrink-0">v{v()}</Badge>}</Show>
            </span>
          }
          description={
            <span class="grid gap-1">
              <span>{description(row.pkg)}</span>
              <span data-testid="agent-package-agents">{includes(packageAgentNames(row, props.machine))}</span>
              <Show when={!installed() && reason()}>{text =>
                <span data-testid="agent-package-install-reason">{text()}</span>
              }</Show>
              <Show when={!installed() && props.state.notice()}>{notice =>
                <span role="status" class="text-neutral-700">{t(NOTICE_KEYS[notice()])}</span>
              }</Show>
            </span>
          }>
          <Button variant="secondary" size="sm" onClick={() => open(row)}>{t("settings.agent_packages.view_detail")}</Button>
          <Show when={!installed()}>
            <Button size="sm" data-testid="agent-package-install"
              disabled={!gate().allowed || props.state.installing()}
              title={reason() ?? undefined}
              onClick={() => props.state.install()}>
              {props.state.installing() ? t("settings.agent_packages.installing") : props.state.notice() === "retry_exhausted" ? t("settings.agent_packages.retry") : t("settings.agent_packages.install")}
            </Button>
          </Show>
        </SettingsRow>;
      }}</For>
    </div>
    <Dialog open={detail() !== null} onOpenChange={open => { if (!open) setDetail(null); }}>
      <Show when={detail()}>{row => <PackageDetail row={row()} state={props.state} piezas={props.piezas} machine={props.machine} onAgentProfile={props.onAgentProfile} onClose={() => setDetail(null)} />}</Show>
    </Dialog>
  </SettingsSection>;
}

function PackageDetail(props: { row: PackageRow; state: AgentPackagesState; piezas: PiezasDeAjustes; machine: readonly MachinePackageAgent[]; onAgentProfile?: (name: string) => void; onClose: () => void }) {
  const accountIcon = (name: string) => accountAgentIcon(props.state.view(), name);
  const installed = () => props.row.state.kind === "installed";
  const listed = (name: string) => props.machine.some((agent) => agent.name === name);
  return <DialogContent class="max-w-[560px]" aria-describedby="agent-package-detail">
    <DialogTitle class="flex flex-wrap items-center gap-2 text-base font-semibold">
      {title(props.row.pkg)}
      <Show when={installed()}>
        <Badge tone="success">{t("settings.agent_packages.installed")}</Badge>
      </Show>
      <Show when={versionOf(props.row)}>{v => <Badge forma="dato">v{v()}</Badge>}</Show>
    </DialogTitle>
    <p id="agent-package-detail" class="mt-1 text-ui text-neutral-500">{description(props.row.pkg)}</p>
    <div class="mt-3 grid max-h-[60vh] gap-0 overflow-y-auto" role="list">
      <For each={packageAgentNames(props.row, props.machine)}>{name => {
        const skills = () => installed() ? installedSkills(props.row.paths, name) : [];
        return <SettingsRow role="listitem" data-package-agent={name}
          lead={<props.piezas.AgentAvatar name={name} icon={declaredIcon(props.machine.find((agent) => agent.name === name)?.icon, accountIcon(name), "workspace")} status="awake" size={32} />}
          label={<span class="flex min-w-0 items-center gap-2"><span class="truncate">{agentName(props.row.pkg, name)}</span><span class="text-caption text-neutral-500">@{name}</span></span>}
          description={
            <span class="grid gap-1">
              <Show when={props.state.descriptions()[name]}>{d => <span class="line-clamp-3">{d()}</span>}</Show>
              <Show when={skills().length}>
                <span>{t("settings.agent_packages.skills", { skills: skills().join(", ") })}</span>
              </Show>
              <Show when={installed() && !listed(name)}>
                <span>{t("settings.agent_packages.pending_sync")}</span>
              </Show>
            </span>
          }>
          <Show when={listed(name) && props.onAgentProfile}>
            <Button variant="secondary" size="sm" onClick={() => { props.onClose(); props.onAgentProfile?.(name); }}>{t("settings.agents.open_profile")}</Button>
          </Show>
        </SettingsRow>;
      }}</For>
    </div>
    <Show when={sharedSkills(props.row).length}>
      <p class="mt-2 text-ui text-neutral-500">{t("settings.agent_packages.shared_skills", { skills: sharedSkills(props.row).join(", ") })}</p>
    </Show>
    <div class="mt-3 flex justify-end">
      <Button variant="secondary" onClick={() => props.onClose()}>{t("settings.agent_packages.close")}</Button>
    </div>
  </DialogContent>;
}

function PackageLead() {
  return <span class="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface-muted text-neutral-700" aria-hidden="true">
    <PackageIcon size={18} />
  </span>;
}

/**
 * Antes de saber si está instalado (o si el borde no contesta), el paquete con lo que trae y los
 * agentes que la máquina ya lista de él; su detalle abre sus perfiles.
 */
function PendingRow(props: { pkg: AgentPackage; machine: readonly MachinePackageAgent[]; waiting: boolean; onDetail: () => void }) {
  return <SettingsRow role="listitem" data-agent-package={props.pkg.name} data-installed="unknown"
    lead={<PackageLead />}
    label={<span class="truncate">{title(props.pkg)}</span>}
    description={
      <span class="grid gap-1">
        <span>{description(props.pkg)}</span>
        <span data-testid="agent-package-agents">{includes(packageAgentNames(templateRow(props.pkg), props.machine))}</span>
        <Show when={props.waiting}><span role="status">{t("settings.agent_packages.checking_later")}</span></Show>
      </span>
    }>
    <Button variant="secondary" size="sm" onClick={() => props.onDetail()}>{t("settings.agent_packages.view_detail")}</Button>
  </SettingsRow>;
}
