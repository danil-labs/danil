import { Show, Suspense, createEffect, createSignal, type Accessor, type JSX, type Setter } from "solid-js";
import { t } from "../../../ui/src/lib/i18n";
import { type ActiveViewStore } from "../../../ui/src/lib/activeView.ts";
import { type Agent, type Project, type Source } from "../../../ui/src/lib/model.ts";
import { type CatalogosDeModelos } from "../../../ui/src/lib/models.ts";
import { type Superficie } from "../../../ui/src/lib/surfaces.ts";
import { panelAddressSuggestions } from "../../../ui/src/lib/taskLinks.ts";
import { filesTabActive, taskSideLayout, taskSideUsesSplitWidth, type TaskFiles } from "../../../ui/src/lib/taskFiles.ts";
import { invokeExtensionTool, pluginFrameBaseKey } from "../../../platform-client/src/extensions.ts";
import { DeclaredPluginView } from "../../../ui/src/DeclaredPluginView";
import { manifiesto } from "../../../ui/src/lib/i18n";
import { type PermissionRequest } from "../../../features/chat/src/screens/Chat.tsx";
import { taskSideWidth } from "../../../features/code/src/screens/TaskFilesRow";
import { createDockMotion, isCompactDock, TaskSideDrawer, TaskSideShell } from "../../../features/code/src/screens/TaskSide";
import { type createSessionMutations as T_createSessionMutations } from "../../../features/projects/src";
import { type SessionRow } from "../../../features/projects/src/screens/Sessions.tsx";
import { activeWorkspaceContext, displayWorkspaceContext } from "../../../session/src/workspace-context";
import { materialDeProyecto, visoresDeCodigo } from "../featureSlots";
import type { ChannelsPlanState } from "../shell/business-channels";
import { resolveActiveBridgeOrgContext } from "../shell/organization-label";
import { resolveActivePlatformContext } from "../shell/session-groups";
import type { createUsage } from "../shell/usage";
import { createFreeRouterConsent } from "./chatSlots";
import { BrowserScreen, PluginFrame, TaskFilesCard, TaskToolPanel, TerminalScreen, UsagePanel, VistaDeProyecto } from "./lazy-screens";


export type CeldasDeContenidoDeps = {
  PanelDeChat: (pp: { sesion: string | null; proyecto?: string | null; soloLectura?: boolean; inline?: boolean }) => JSX.Element;
  abrirSesion: (proyecto: string, id: string, propagateError?: boolean) => Promise<void>;
  activeView: ActiveViewStore;
  /** «Pregúntale al agente» from the Browser: the text goes to the open composer, unsent. */
  askAgent: (text: string) => void;
  adjuntarAlProyecto: (id: string, source: string) => Promise<void>;
  agent: Accessor<string>;
  agents: Accessor<Agent[]>;
  anchoDeArchivos: Accessor<number>;
  anchoDelArbol: Accessor<number>;
  archivosDeTarea: TaskFiles;
  carpetaDelProyecto: () => string | null;
  carpetaEditable: (id: string, dir: string | null) => Promise<void>;
  channelsPlan: ChannelsPlanState;
  claveAbierta: () => string;
  compacta: Accessor<boolean>;
  consumo: ReturnType<typeof createUsage>;
  deleteTask: (project: string, id: string, members?: number) => void;
  draftBases: Accessor<Record<string, string>>;
  etaparSesion: ReturnType<typeof T_createSessionMutations>["etaparSesion"];
  fijarSesion: (proyecto: string, id: string, pinned: boolean) => Promise<void>;
  hablarConEncargado: (enProyecto: string, name: string) => void;
  inventoryInstalled?: Accessor<boolean>;
  onPluginBadge?: (update: { key: string; extensionId?: string; url?: string; count: number }) => void;
  llaveDeBorrador: (proyecto: string | undefined) => string;
  materialPedido: Accessor<string | null>;
  modelosParaAgentes: Accessor<{ superficies: Superficie[]; catalogos: CatalogosDeModelos }>;
  moverSesion: (de: string, id: string, a: string) => Promise<void>;
  nuevaSesion: (enProyecto?: string) => void;
  permissions: Accessor<PermissionRequest[]>;
  project: Accessor<string>;
  projectList: Accessor<Project[]>;
  proyectoDeLaVista: () => Project | null;
  quitarDelProyecto: (id: string, source: string) => Promise<void>;
  renombrarSesion: (proyecto: string, id: string, title: string) => Promise<boolean>;
  sesionesConEstado: () => { [k: string]: SessionRow[] };
  sessionId: Accessor<string | null>;
  setMaterialPedido: Setter<string | null>;
  setSettings: Setter<string | null>;
  sources: Accessor<Source[]>;
  vivas: Accessor<string[]>;
  workspaceActivo: Accessor<string | null>;
};

export function createCeldasDeContenido(deps: CeldasDeContenidoDeps) {
  const { PanelDeChat, abrirSesion, activeView, askAgent, adjuntarAlProyecto, agent, agents, anchoDeArchivos, anchoDelArbol, archivosDeTarea, carpetaDelProyecto, carpetaEditable, channelsPlan, claveAbierta, compacta, consumo, deleteTask, draftBases, etaparSesion, fijarSesion, hablarConEncargado, llaveDeBorrador, materialPedido, modelosParaAgentes, moverSesion, nuevaSesion, permissions, project, projectList, proyectoDeLaVista, quitarDelProyecto, renombrarSesion, sesionesConEstado, sessionId, setMaterialPedido, setSettings, sources, vivas, workspaceActivo } = deps;

  const CeldasDeContenido = () => {
    const showingDraft = () => {
      const kind = activeView.view().kind;
      return kind === "draft" || kind === "bot_profile";
    };
    const llave = () => (carpetaDelProyecto() ? llaveDeBorrador(project()) : "");
    const panel = () => archivosDeTarea.panel(llave());
    const [usado, setUsado] = createSignal(false);
    createEffect(() => { if (llave() && panel().dock !== "none") setUsado(true); });
    const narrow = () => compacta();
    const layout = () => (llave() ? taskSideLayout(panel(), narrow()) : "closed");
    // El chat con un agente es un borrador más: su barra abre el mismo panel de archivos.
    const tabVisible = () => activeView.view().kind === "draft";
    const visible = () => layout() !== "closed" && tabVisible();
    const renderedDock = createDockMotion(() => panel().dock, visible);
    const isCompact = () => isCompactDock(renderedDock());
    const isFullWidth = () => layout() === "files-expanded" || layout() === "panel-full";
    const ancho = () => {
      if (!visible()) return "0px";
      if (isFullWidth()) return "100%";
      return taskSideWidth(layout(), taskSideUsesSplitWidth(panel()), anchoDeArchivos(), anchoDelArbol());
    };
    const plugin = () => {
      const current = activeView.view();
      return current.kind === "plugin" ? current : null;
    };
    const platformCtx = () =>
      resolveActivePlatformContext(
        workspaceActivo(),
        activeWorkspaceContext() ?? displayWorkspaceContext(),
      );
    const bridgeOrgCtx = () =>
      resolveActiveBridgeOrgContext(
        workspaceActivo(),
        activeWorkspaceContext() ?? displayWorkspaceContext(),
        channelsPlan.access(),
      );

    return (
      <>
        <Show when={proyectoDeLaVista()}>
          {(p) => (
            <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col" data-active-view="folder">
              <Suspense fallback={<div class="flex flex-1 items-center justify-center text-sm text-neutral-500" role="status">{t("projects.view.opening")}</div>}>
                <VistaDeProyecto
                  material={materialDeProyecto}
                  proyecto={p()}
                  materialPedido={materialPedido() === p().id}
                  onMaterialVisto={() => setMaterialPedido(null)}
                  workspace={workspaceActivo()}
                  modelos={modelosParaAgentes()}
                  createFreeRouterConsent={createFreeRouterConsent}
                  sources={sources()}
                  agents={agents()}
                  sessions={sesionesConEstado()[p().id] ?? []}
                  current={sessionId()}
                  vivas={vivas()}
                  aprobando={permissions().map((x) => x.session)}
                  destinos={projectList()
                    .filter((x) => x.id !== p().id)
                    .map((x) => ({ id: x.id, name: x.name }))}
                  onNueva={() => nuevaSesion(p().id)}
                  onAbrir={(id) => void abrirSesion(p().id, id)}
                  onHablarCon={(name) => hablarConEncargado(p().id, name)}
                  onDelete={(id, members) => void deleteTask(p().id, id, members)}
                  onMove={(id, a) => void moverSesion(p().id, id, a)}
                  onEtapa={(id, etapa) => void etaparSesion(p().id, id, etapa)}
                  onPin={(id, pinned) => fijarSesion(p().id, id, pinned)}
                  onRenombrar={(id, title) => void renombrarSesion(p().id, id, title)}
                  onAdjuntar={(source) => adjuntarAlProyecto(p().id, source)}
                  onQuitar={(source) => quitarDelProyecto(p().id, source)}
                  onCarpetaEditable={(dir) => carpetaEditable(p().id, dir)}
                />
              </Suspense>
            </div>
          )}
        </Show>

        <Show when={showingDraft()}>
          <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col" data-active-view={activeView.view().kind}>
            <PanelDeChat sesion={null} />
          </div>
        </Show>

        <Show when={activeView.view().kind === "terminal"}>
          <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col overflow-hidden" data-active-view="terminal">
            <Suspense fallback={<div class="flex flex-1 items-center justify-center text-xs text-neutral-500" role="status">{t("shell.plugin.loading_view")}</div>}>
              <TerminalScreen workspace={workspaceActivo()} />
            </Suspense>
          </div>
        </Show>

        <Show when={activeView.view().kind === "browser"}>
          <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col overflow-hidden" data-active-view="browser">
            <Suspense fallback={<div class="flex flex-1 items-center justify-center text-xs text-neutral-500" role="status">{t("shell.plugin.loading_view")}</div>}>
              <BrowserScreen workspace={workspaceActivo()} />
            </Suspense>
          </div>
        </Show>

        {/* Pantallas de plugins (declaradas o iframe revisado con puente único). */}
        <Show
          when={
            plugin()
              ? plugin()!.render === "declared"
                ? `declared:${plugin()!.railEntryKey ?? plugin()!.pluginId}`
                : pluginFrameBaseKey(plugin()!.url, plugin()!.pluginId)
              : null
          }
          keyed
        >
          {(_frameKey) => {
            const currentPlugin = () => plugin()!;
            return (
              <div class="col-start-1 row-start-1 flex min-h-0 min-w-0 flex-col overflow-hidden" data-active-view="plugin">
                <Show
                  when={currentPlugin().render === "declared" && currentPlugin().view}
                  fallback={
                    <PluginFrame
                      pluginId={currentPlugin().pluginId}
                      extensionId={currentPlugin().extensionId}
                      title={currentPlugin().title}
                      url={currentPlugin().url}
                      navigation={currentPlugin().navigation}
                      contextId={platformCtx().contextId}
                      workspaceId={platformCtx().workspaceId}
                      orgId={platformCtx().orgId}
                      inventoryInstalled={deps.inventoryInstalled?.() ?? true}
                      orgName={bridgeOrgCtx().orgName}
                      orgKind={bridgeOrgCtx().orgKind}
                      planKey={bridgeOrgCtx().planKey}
                      planLabel={bridgeOrgCtx().planLabel}
                      capabilities={bridgeOrgCtx().capabilities}
                      onBadge={(count) => {
                        const cur = currentPlugin();
                        const key = cur.railEntryKey ?? cur.extensionId ?? cur.pluginId;
                        deps.onPluginBadge?.({ key, extensionId: cur.extensionId, url: cur.url, count });
                      }}
                      onModuleChanged={(module, agentId) =>
                        activeView.updatePluginNavigation({ module, agentId, hideAgentList: true })}
                    />
                  }
                >
                  {(declaredView) => (
                    <DeclaredPluginView
                      view={declaredView()}
                      title={currentPlugin().title}
                      locale={manifiesto().codigo}
                      onInvokeTool={
                        currentPlugin().extensionId
                          ? (tool, args) =>
                              invokeExtensionTool(currentPlugin().extensionId!, tool, args, {
                                context: platformCtx().contextId,
                                workspaceId: platformCtx().workspaceId,
                                orgId: platformCtx().orgId,
                              })
                          : undefined
                      }
                    />
                  )}
                </Show>
              </div>
            );
          }}
        </Show>

        {/* Los archivos base de la carpeta, antes de que exista la tarea: el mismo panel acoplado con animación fluida. */}
        <TaskSideDrawer visible={visible()} layout={layout()} tabVisible={tabVisible()} compact={isCompact()} width={ancho()}>
          <Show when={usado() && project()}>
            {(proyecto) => (
              <TaskSideShell
                dock={renderedDock()}
                layout={layout()}
                onDismiss={() => { if (llave()) archivosDeTarea.closeDock(llave()); }}
                usageSlot={
                  <UsagePanel
                    usage={consumo}
                    agent={agent()}
                    onManage={() => { if (llave()) archivosDeTarea.closeDock(llave()); setSettings("proveedores-ia"); }}
                    onClose={() => { if (llave()) archivosDeTarea.closeDock(llave()); }}
                  />
                }
              >
                <Suspense fallback={null}>
                  <TaskToolPanel
                    files={archivosDeTarea}
                    panelKey={llave()}
                    project={proyecto()}
                    session=""
                    visible={visible() && panel().dock === "files"}
                    narrow={narrow()}
                    working={0}
                    links={() => []}
                    filesCard={
                      <Suspense fallback={null}>
                        <TaskFilesCard
                          visores={visoresDeCodigo}
                          project={proyecto()}
                          session=""
                          panelKey={llave()}
                          preview={{ baseRef: draftBases()[claveAbierta()] }}
                          files={archivosDeTarea}
                          visible={visible() && panel().dock === "files" && filesTabActive(panel())}
                          onSaved={() => {}}
                          onExportChat={async () => {}}
                          onMoved={() => {}}
                          onRemoved={() => {}}
                        />
                      </Suspense>
                    }
                    subtasks={<p class="m-0 px-4 py-4 text-xs text-neutral-500">{t("code.tools.no_subtasks")}</p>}
                    terminal={() => <TerminalScreen workspace={workspaceActivo()} />}
                    browser={() => (
                      <BrowserScreen
                        workspace={workspaceActivo()}
                        suggestions={(typed) => panelAddressSuggestions(typed, panel(), [])}
                        onAskAgent={askAgent}
                        onVisit={(url) => { if (llave()) archivosDeTarea.rememberPage(llave(), url); }}
                      />
                    )}
                  />
                </Suspense>
              </TaskSideShell>
            )}
          </Show>
        </TaskSideDrawer>
      </>
    );
  };
  return { CeldasDeContenido };
}
