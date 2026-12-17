import { type createPanelDeChatState as T_createPanelDeChatState } from "./panel-de-chat-state.ts";
import { carpetaDeTrabajo, type HandlerDefinition } from "../../../ui/src/lib/model";
import { type CatalogosDeModelos } from "../../../ui/src/lib/models.ts";
import { type Superficie } from "../../../ui/src/lib/surfaces.ts";
import { type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { cn } from "../../../ui/src/lib/utils";
import { capabilities } from "../../../host/src/platform";
import { LOCATION_BAR, toggleMaximizeFromHeader } from "../../../host/src/window";
import type { default as TaskLocationScreen } from "../../../features/chat/src/screens/TaskLocation";
import { LazyPart } from "../../../ui/src/LazyPart";
import { t } from "../../../ui/src/lib/i18n";
import { packageMarkKey } from "../../../features/settings/src/agent-packages.ts";
import { workLabel } from "../../../ui/src/lib/workLabel.ts";
import { type createDeskStrip, type createDeskStrip as T_createDeskStrip, type createWorkspaceSession } from "../../../features/projects/src";
import { type default as AgentProfileScreen } from "../../../features/projects/src/screens/AgentProfile";
import { type machines } from "../../../features/machines/src/queries/store";
import type { WorkspaceProject } from "../../../platform-client/src/workspace-projects";
import { type SessionRow } from "../../../ui/src/lib/session-row.ts";
import { Show, Suspense, batch, type Accessor, type Component, type ComponentProps, type lazy } from "solid-js";


/** Lo que el bloque usaba del cuerpo de App. */
export type PanelDeChatPartsDeps = { AgentProfile: Component<ComponentProps<typeof AgentProfileScreen>>; TaskLocation: ReturnType<typeof lazy<typeof TaskLocationScreen>>; createFreeRouterConsent: ComponentProps<typeof AgentProfileScreen>["createFreeRouterConsent"]; folderIcon: ComponentProps<typeof TaskLocationScreen>["folderIcon"]; abrirPantalla: (machine: string) => void; abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>; agent: Accessor<string>; apagadas: ReturnType<typeof createDeskStrip>["apagadas"]; archivosDeTarea: TaskFiles; busy: () => boolean; catalogos: Accessor<CatalogosDeModelos>; composer: ReturnType<typeof T_createDeskStrip>["composer"]; draftMachine: () => string | null; effort: Accessor<string>; estadoDePanelDeChat: ReturnType<typeof T_createPanelDeChatState>["estadoDePanelDeChat"]; filaDe: (id: string) => SessionRow | undefined; machineName: (id: string, local?: boolean) => string; machineWakes: (id: string) => boolean; machines: typeof machines; onEditWorkspaceProject: (project: WorkspaceProject) => void; paginaDeAgente: () => boolean; rememberedRunOn: (workspace: string | null) => string | null; saveDraftConfiguration: (mode?: string, clave?: string) => void; sessionId: ReturnType<typeof createWorkspaceSession>["sessionId"]; superficies: Accessor<Superficie[] | null>; workspaceActivo: ReturnType<typeof createWorkspaceSession>["workspaceActivo"]; workspaceProjectFor: (sesion: string | null) => WorkspaceProject | null };

/** Movido tal cual de packages/shell/src/app/App.tsx (líneas 180–243, tarea 2.5). Lo que usaba del cuerpo de App llega por `deps`. */
export function createPanelDeChatParts(deps: PanelDeChatPartsDeps) {
  const { AgentProfile, TaskLocation, createFreeRouterConsent, folderIcon, abrirPantalla, abrirSesion, agent, apagadas, archivosDeTarea, busy, catalogos, composer, draftMachine, effort, filaDe, machineName, machineWakes, machines, onEditWorkspaceProject, rememberedRunOn, saveDraftConfiguration, sessionId, superficies, workspaceActivo, workspaceProjectFor } = deps;
  const ubicacionDePanelDeChat = (_pp: {
    sesion: string | null;
    /** El proyecto de esa tarea. `null` en la ventana en blanco, que no tiene. */
    proyecto?: string | null;
    soloLectura?: boolean;
    inline?: boolean;
  }, _estado: ReturnType<PanelDeChatPartsDeps["estadoDePanelDeChat"]>) => {
    // Se conserva únicamente la franja vacía de arrastre de ventana para que la
    // barra de acciones fija a la derecha (`Search`, `Subtasks`, `Files`) mantenga su carril.
    const ubicacion = () => (
      <div
        data-task-bar=""
        data-tauri-drag-region=""
        onDblClick={toggleMaximizeFromHeader}
        class={cn("flex min-w-0 shrink-0 flex-col overflow-hidden", LOCATION_BAR)}
      />
    );
    return ubicacion;
  };
  /** Máquina, carpeta y rama mostradas dentro de la bandeja inferior del composer una vez iniciada la tarea. */
  const ubicacionEnCaja = (pp: {
    sesion: string | null;
    proyecto?: string | null;
    soloLectura?: boolean;
    inline?: boolean;
  }, { proyectoDeLaCelda, estadoDelTrabajo }: ReturnType<PanelDeChatPartsDeps["estadoDePanelDeChat"]>) => {
    const wp = () => workspaceProjectFor(pp.sesion);
    const UbicacionSkeleton = () => (
      <div class="flex min-h-8 items-center gap-2 px-2" aria-hidden="true">
        <span class="h-3.5 w-16 rounded-full bg-neutral-200/70 motion-safe:animate-skeleton" />
        <span class="h-3.5 w-24 rounded-full bg-neutral-200/70 motion-safe:animate-skeleton" />
      </div>
    );
    return () => (
      <Show
        when={pp.sesion}
        fallback={
          <Suspense fallback={<UbicacionSkeleton />}>
            <TaskLocation
              compact
              machine={(draftMachine() ?? (capabilities().nativeWindow ? null : rememberedRunOn(workspaceActivo()))) ?? undefined}
              machineName={machineName}
              machineWakes={machineWakes}
              folderIcon={folderIcon}
              on={((m) => m?.on !== false && (capabilities().nativeWindow || (!!m && m.hosts !== false)))(machines().find(m => m.id === (draftMachine() ?? rememberedRunOn(workspaceActivo()))))}
              onScreen={abrirPantalla}
              project={proyectoDeLaCelda()}
              workspaceProject={wp()}
              onEditWorkspaceProject={(() => { const current = wp(); return current ? () => onEditWorkspaceProject(current) : undefined; })()}
              path={carpetaDeTrabajo(proyectoDeLaCelda() ?? {}) || undefined}
            />
          </Suspense>
        }
      >
        {(id) => (
          <Suspense fallback={<UbicacionSkeleton />}>
            <TaskLocation
              compact
              machine={filaDe(id())?.machine}
              machineName={machineName}
              machineWakes={machineWakes}
              folderIcon={folderIcon}
              on={!apagadas()[id()] && filaDe(id())?.machine_on !== false && (capabilities().nativeWindow || machines().find(m => m.id === filaDe(id())?.machine)?.hosts !== false)}
              onScreen={abrirPantalla}
              onFiles={() => {
                const folder = proyectoDeLaCelda()?.id ?? pp.proyecto ?? "";
                void abrirSesion(folder, id()).then(() => archivosDeTarea.setOpen(id(), true));
              }}
              project={proyectoDeLaCelda()}
              workspaceProject={wp()}
              onEditWorkspaceProject={(() => { const current = wp(); return current ? () => onEditWorkspaceProject(current) : undefined; })()}
              /* `.latest` evita que `<Suspense>` oculte máquina y carpeta mientras llega la rama/worktree. */
              path={estadoDelTrabajo.latest?.path || undefined}
              branch={workLabel(estadoDelTrabajo.latest?.branch, estadoDelTrabajo.latest?.alias) || undefined}
              loadingBranch={estadoDelTrabajo.loading}
            />
          </Suspense>
        )}
      </Show>
    );
  };
  /** La marca de su paquete («Danil Business»), solo para un paquete conocido; la dice el selector de ícono. */
  const packageMark = (pkg: string | null | undefined) => {
    const key = packageMarkKey(pkg);
    return key ? t(`settings.${key}`) : null;
  };
  const perfilDePanelDeChat = (pp: {
    sesion: string | null;
    /** El proyecto de esa tarea. `null` en la ventana en blanco, que no tiene. */
    proyecto?: string | null;
    soloLectura?: boolean;
  }, { proyectoDeLaCelda, estadoDelEncargado, maquinaDelAgente, cellProfile, iconoDeLaCelda, chatBackground, closeProfile, handlerPolicy }: ReturnType<PanelDeChatPartsDeps["estadoDePanelDeChat"]>) => (e: Accessor<HandlerDefinition>) => (
        <LazyPart><AgentProfile
          project={proyectoDeLaCelda()?.id ?? ""} createFreeRouterConsent={createFreeRouterConsent}
          agent={e()}
          profile={{ ...cellProfile(), icon: iconoDeLaCelda() }}
          handlerPolicy={handlerPolicy()}
          packageMark={packageMark(e().package)}
          machine={maquinaDelAgente()}
          status={estadoDelEncargado()}
          background={chatBackground() ?? null}
          superficies={superficies() ?? []}
          catalogos={catalogos()}
          currentAgent={filaDe(pp.sesion ?? "")?.provider ?? null}
          onModelChosen={(elegidoAgent, elegidoModel) => {
            if (pp.sesion !== sessionId() || busy()) return;
            batch(() => {
              composer.resumeTask({ provider: elegidoAgent || agent(), model: elegidoModel ?? "", effort: effort() });
              saveDraftConfiguration();
            });
          }}
          onDeleted={() => closeProfile(true)}
          onClose={() => closeProfile(false)}
        /></LazyPart>
  );
  return { perfilDePanelDeChat, ubicacionDePanelDeChat, ubicacionEnCaja };
}
