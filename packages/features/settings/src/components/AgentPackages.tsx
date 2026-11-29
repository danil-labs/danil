import PackageIcon from "lucide-solid/icons/package";
import { createSignal, For, Show } from "solid-js";
import { Badge } from "../../../../ui/src/Badge";
import { Button } from "../../../../ui/src/Button";
import { Dialog, DialogContent, DialogTitle } from "../../../../ui/src/Dialog";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsRow, SettingsSection } from "../../../../ui/src/SettingsLayout";
import { agentLabel, BUSINESS_AGENT_PACKAGE, installedSkills, installGate, type AgentPackage } from "../model/agent-packages";
import type { PiezasDeAjustes } from "../model/features-port";
import type { PackageRow } from "../queries/agent-packages";
import type { AgentPackagesState } from "./AgentPackagesState";

const NOTICE_KEYS = {
  not_yet: "settings.agent_packages.notice.not_yet",
  template_empty: "settings.agent_packages.notice.template_empty",
  repo_not_empty: "settings.agent_packages.notice.repo_not_empty",
  forbidden: "settings.agent_packages.notice.forbidden",
  error: "settings.agent_packages.notice.error",
} as const;

/** Los agentes del paquete: los que están en el repo si está instalado; si no, los de su plantilla. */
const agentsOf = (row: PackageRow) =>
  row.state.kind === "installed" && row.state.agents.length ? row.state.agents : row.pkg.agents.map((a) => a.name);

/** Configuración › Agentes y skills › Agentes: los paquetes de agentes del workspace. */
export default function AgentPackages(props: { state: AgentPackagesState; piezas: PiezasDeAjustes }) {
  const { AstroAvatar } = props.piezas;
  const [detail, setDetail] = createSignal<PackageRow | null>(null);
  const view = () => props.state.view();
  const ready = () => { const v = view(); return v?.kind === "ready" ? v : null; };
  const role = () => ready()?.role ?? null;
  const gate = () => installGate(role());
  const reason = () => { const g = gate(); return g.allowed ? null : t(`settings.agent_packages.reason.${g.reason}`); };

  return <SettingsSection
    aria-labelledby="agent-packages"
    title={<span id="agent-packages">{t("settings.agent_packages.title")}</span>}
    description={t("settings.agent_packages.lead")}
  >
    <Show when={view()?.kind === "error" || view()?.kind === "forbidden"}>
      <p role="alert" class="text-caption text-error-strong">{t("settings.agent_packages.load_error")}</p>
    </Show>
    <div role="list">
      <For each={ready()?.rows ?? null} fallback={<PendingRow pkg={BUSINESS_AGENT_PACKAGE} waiting={view()?.kind === "not_yet"} />}>{row => {
        const installed = () => row.state.kind === "installed";
        const version = () => versionOf(row);
        return <SettingsRow role="listitem" data-agent-package={row.pkg.name} data-installed={installed() ? "true" : "false"}
          lead={<PackageLead />}
          label={
            <span class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="truncate">{row.pkg.title}</span>
              <Show when={installed()}>
                <Badge tone="success" class="shrink-0" data-testid="agent-package-installed">{t("settings.agent_packages.installed")}</Badge>
              </Show>
              <Show when={version()}>{v => <Badge forma="dato" class="shrink-0">v{v()}</Badge>}</Show>
            </span>
          }
          description={
            <span class="grid gap-1">
              <span>{row.pkg.description}</span>
              <span>{t("settings.agent_packages.includes", { agents: agentsOf(row).map((a) => `@${a}`).join(", ") })}</span>
              <Show when={!installed() && reason()}>{text =>
                <span data-testid="agent-package-install-reason">{text()}</span>
              }</Show>
              <Show when={!installed() && props.state.notice()}>{notice =>
                <span role="status" class="text-neutral-700">{t(NOTICE_KEYS[notice()])}</span>
              }</Show>
            </span>
          }>
          <Button variant="secondary" size="sm" onClick={() => setDetail(row)}>{t("settings.agent_packages.view_detail")}</Button>
          <Show when={!installed()}>
            <Button size="sm" data-testid="agent-package-install"
              disabled={!gate().allowed || props.state.installing()}
              title={reason() ?? undefined}
              onClick={() => props.state.install()}>
              {props.state.installing() ? t("settings.agent_packages.installing") : t("settings.agent_packages.install")}
            </Button>
          </Show>
        </SettingsRow>;
      }}</For>
    </div>
    <Dialog open={detail() !== null} onOpenChange={open => { if (!open) setDetail(null); }}>
      <Show when={detail()}>{row => <DialogContent class="max-w-[560px]" aria-describedby="agent-package-detail">
        <DialogTitle class="flex flex-wrap items-center gap-2 text-base font-semibold">
          {row().pkg.title}
          <Show when={row().state.kind === "installed"}>
            <Badge tone="success">{t("settings.agent_packages.installed")}</Badge>
          </Show>
          <Show when={versionOf(row())}>{v => <Badge forma="dato">v{v()}</Badge>}</Show>
        </DialogTitle>
        <p id="agent-package-detail" class="mt-1 text-ui text-neutral-500">{row().pkg.description}</p>
        <div class="mt-3 grid max-h-[60vh] gap-0 overflow-y-auto" role="list">
          <For each={agentsOf(row())}>{name => {
            const skills = () => row().state.kind === "installed" ? installedSkills(row().paths, name) : row().pkg.agents.find((a) => a.name === name)?.skills ?? [];
            return <SettingsRow role="listitem"
              lead={<AstroAvatar name={name} body={`${row().pkg.name}-${name}`} status="awake" size={32} />}
              label={<span class="flex min-w-0 items-center gap-2"><span class="truncate">{agentLabel(row().pkg, name)}</span><span class="text-caption text-neutral-500">@{name}</span></span>}
              description={
                <span class="grid gap-1">
                  <Show when={ready()?.descriptions[name]}>{d => <span class="line-clamp-3">{d()}</span>}</Show>
                  <Show when={skills().length}>
                    <span>{t("settings.agent_packages.skills", { skills: skills().join(", ") })}</span>
                  </Show>
                </span>
              } />;
          }}</For>
        </div>
        <Show when={sharedSkills(row()).length}>
          <p class="mt-2 text-ui text-neutral-500">{t("settings.agent_packages.shared_skills", { skills: sharedSkills(row()).join(", ") })}</p>
        </Show>
        <div class="mt-3 flex justify-end">
          <Button variant="secondary" onClick={() => setDetail(null)}>{t("settings.agent_packages.close")}</Button>
        </div>
      </DialogContent>}</Show>
    </Dialog>
  </SettingsSection>;
}

const versionOf = (row: PackageRow) => (row.state.kind === "installed" ? row.state.version : null);
const sharedSkills = (row: PackageRow) => row.state.kind === "installed" ? installedSkills(row.paths) : [...row.pkg.skills];

function PackageLead() {
  return <span class="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface-muted text-neutral-700" aria-hidden="true">
    <PackageIcon size={18} />
  </span>;
}

/** Antes de saber si está instalado (o mientras el borde no contesta), el paquete con lo que trae. */
function PendingRow(props: { pkg: AgentPackage; waiting: boolean }) {
  return <SettingsRow role="listitem" data-agent-package={props.pkg.name} data-installed="unknown"
    lead={<PackageLead />}
    label={<span class="truncate">{props.pkg.title}</span>}
    description={
      <span class="grid gap-1">
        <span>{props.pkg.description}</span>
        <span>{t("settings.agent_packages.includes", { agents: props.pkg.agents.map((a) => `@${a.name}`).join(", ") })}</span>
        <Show when={props.waiting}><span role="status">{t("settings.agent_packages.checking_later")}</span></Show>
      </span>
    } />;
}
