import { SignalDot } from "../../../../ui/src/SignalDot";
import GitBranch from "lucide-solid/icons/git-branch";
import Monitor from "lucide-solid/icons/monitor";
import { MachineIcon } from "../../../../ui/src/MachineIcon";
import { ProjectIconBadge } from "../../../../ui/src/ProjectIcon";
import { type JSX, Show } from "solid-js";
import { createCopied } from "../../../../host/src/clipboard";
import { t } from "../../../../ui/src/lib/i18n";
import { abbreviateHomePath } from "../../../../ui/src/lib/remote-path";
import { capabilities, machineScreen } from "../../../../host/src/platform";
import { cn } from "../../../../ui/src/lib/utils";
import { RETARDO_TOOLTIP, TooltipContent, TooltipRoot, TooltipTrigger } from "../../../../ui/src/Tooltip";

export type TaskLocationWorkspaceProject = {
  id: string;
  name: string;
  icon?: string | null;
  color?: string | null;
  iconImage?: string | null;
};

export type TaskLocationProps = {
  /** El `machine` de la fila; sin él, la máquina de la ventana. */
  machine?: string;
  machineName: (id: string, local?: boolean) => string;
  machineWakes: (id: string) => boolean;
  folderIcon: (project: { kind: string; cloud?: string | null }) => JSX.Element;
  on: boolean;
  project?: { name: string; kind: string; cloud?: string | null };
  workspaceProject?: TaskLocationWorkspaceProject | null;
  onEditWorkspaceProject?: () => void;
  /** La carpeta de trabajo de la tarea (su worktree). */
  path?: string;
  branch?: string;
  /** Intenta abrir la pantalla de esa máquina cuando está encendida. */
  onScreen?: (machine: string) => void;
  onFiles?: () => void;
  /** Variante compacta para la bandeja inferior del composer en tareas activas. */
  compact?: boolean;
  /** La rama/worktree todavía se está cargando. */
  loadingBranch?: boolean;
};

const PARTE = "flex h-[30px] min-w-0 items-center gap-1.5 rounded-sm px-2 whitespace-nowrap";
const PARTE_COMPACTA = "flex h-7 min-w-0 items-center gap-1.5 rounded-full px-2 whitespace-nowrap";

function Pista(props: { tip: JSX.Element; children: JSX.Element; class?: string; compact?: boolean; onClick?: () => void; label?: string; dataEditWorkspaceProject?: boolean }) {
  return (
    <TooltipRoot openDelay={RETARDO_TOOLTIP} placement={props.compact ? "top-start" : "bottom-start"} gutter={4}>
      <TooltipTrigger
        as={props.onClick ? "button" : "span"}
        type={props.onClick ? "button" : undefined}
        aria-label={props.label}
        data-edit-workspace-project={props.dataEditWorkspaceProject ? "" : undefined}
        class={cn(
          props.compact ? PARTE_COMPACTA : PARTE,
          props.onClick && (props.compact
            ? "cursor-pointer border-0 bg-transparent font-[inherit] outline-none transition-colors duration-150 hover:bg-neutral-200/70 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-1 focus-visible:outline-border-strong"
            : "cursor-pointer border-0 bg-transparent font-[inherit] outline-none hover:bg-neutral-200 hover:text-neutral-950 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-primary"),
          props.class,
        )}
        onClick={props.onClick}
      >
        {props.children}
      </TooltipTrigger>
      <TooltipContent class="font-medium">{props.tip}</TooltipContent>
    </TooltipRoot>
  );
}

/** Máquina / proyecto / rama de la tarea. */
export default function TaskLocation(props: TaskLocationProps) {
  const here = () => capabilities().windowMachine?.();
  const nombre = () => (props.machine ? props.machineName(props.machine) : (here()?.name ?? props.machineName("local")));
  const id = () => props.machine ?? here()?.id ?? "local";
  const wakes = () => props.machineWakes(id());
  const { copied: copiada, copy: copiar } = createCopied();
  const pantalla = () => {
    const m = props.machine ?? here()?.id;
    const open = machineScreen(m ?? "");
    return m && props.on && props.onScreen && open ? m : null;
  };
  const Sep = () => (
    <Show when={!props.compact}>
      <span aria-hidden="true" class="shrink-0 px-px text-neutral-500/60">/</span>
    </Show>
  );

  return (
    <nav
      data-task-location=""
      data-task-location-on={props.on ? "true" : "false"}
      aria-label={t("chat.location.label")}
      class={cn(
        "relative z-10 flex min-w-0 shrink-0 items-center text-neutral-500",
        props.compact ? "min-h-8 flex-wrap gap-1 px-1.5 py-0.5 text-xs" : "gap-px px-3.5 pt-2 text-ui",
      )}
    >
      <Pista
        compact={props.compact}
        class={cn("max-w-[40%] shrink", !props.on && "opacity-65", !nombre() && "hidden")}
        tip={props.on ? t("shell.machines.task_on", { name: nombre() }) : t(capabilities().nativeWindow ? "shell.machines.task_off" : "shell.machines.disconnected", { name: nombre() })}
      >
        <MachineIcon wakes={wakes()} size={14} class="shrink-0" />
        <span data-task-location-machine="" class="min-w-0 truncate">{nombre()}</span>
        <SignalDot tone={props.on ? "success" : "off"} />
      </Pista>
      <Show
        when={props.workspaceProject}
        fallback={
          <Show
            when={props.project}
            fallback={
              <Show when={props.compact}>
                <span class="mx-1 h-3.5 w-24 rounded-full bg-neutral-200/70 motion-safe:animate-skeleton" aria-hidden="true" />
              </Show>
            }
          >
            {(proyecto) => (
              <>
                <Sep />
                <Pista
                  compact={props.compact}
                  class={cn("max-w-[35%] shrink font-medium", props.compact ? "text-neutral-700" : "text-neutral-700")}
                  onClick={props.onFiles}
                  label={props.onFiles ? t("shell.folder.view_on", { name: nombre() }) : undefined}
                  tip={<>{props.onFiles ? t("shell.folder.view_on", { name: nombre() }) : t("chat.location.project")}<Show when={props.path}>{(ruta) => <span class="block font-mono text-caption font-normal opacity-80">{abbreviateHomePath(ruta())}</span>}</Show></>}
                >
                  <span aria-hidden="true" class="inline-flex shrink-0">{props.folderIcon(proyecto())}</span>
                  <span data-task-location-project="" class="min-w-0 truncate">{proyecto().name}</span>
                </Pista>
              </>
            )}
          </Show>
        }
      >
        {(wp) => (
          <>
            <Sep />
            <Pista
              compact={props.compact}
              class="max-w-[35%] shrink font-medium text-neutral-700"
              onClick={props.onEditWorkspaceProject}
              dataEditWorkspaceProject={Boolean(props.onEditWorkspaceProject)}
              label={props.onEditWorkspaceProject ? t("shell.sidebar.projects_edit") : undefined}
              tip={props.onEditWorkspaceProject ? t("shell.sidebar.projects_edit") : t("chat.location.project")}
            >
              <ProjectIconBadge icon={wp().icon} color={wp().color} iconImage={wp().iconImage} size={props.compact ? 15 : 18} />
              <span data-task-location-project="" data-task-location-workspace-project={wp().id} data-project-chat-title="" class="min-w-0 truncate">{wp().name}</span>
            </Pista>
          </>
        )}
      </Show>
      <Show
        when={!props.workspaceProject && props.branch}
        fallback={
          <Show when={props.compact && !props.workspaceProject && props.loadingBranch}>
            <span class="mx-1 h-3.5 w-20 rounded-full bg-neutral-200/70 motion-safe:animate-skeleton" aria-hidden="true" />
          </Show>
        }
      >
        {(rama) => (
          <>
            <Sep />
            <Pista
              compact={props.compact}
              class="min-w-0 shrink text-neutral-500"
              label={t("chat.location.copy_branch", { branch: rama() })}
              tip={copiada() ? t("chat.location.copied") : t("chat.location.copy_branch", { branch: rama() })}
              onClick={() => copiar(rama())}
            >
              <GitBranch size={13} aria-hidden="true" class="shrink-0" />
              <span data-task-location-branch="" class="min-w-0 truncate font-mono text-[0.71875rem]">{rama()}</span>
            </Pista>
          </>
        )}
      </Show>
      <Show when={pantalla()}>
        {(m) => (
          <Pista
            compact={props.compact}
            class="ml-auto shrink-0 text-neutral-500"
            label={t("screen.open_tip", { name: nombre() })}
            tip={t("screen.open_tip", { name: nombre() })}
            onClick={() => props.onScreen?.(m())}
          >
            <Monitor size={13} aria-hidden="true" class="shrink-0" />
            <span data-task-location-screen="">{t("screen.open")}</span>
          </Pista>
        )}
      </Show>
    </nav>
  );
}
