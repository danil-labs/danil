// Pantallas en lazy del shell: movidas tal cual del nivel de módulo de App.tsx (tarea 2.5).
import Plug from "lucide-solid/icons/plug";
import { type Component, createMemo, lazy } from "solid-js";
import TaskLocation from "../../../features/chat/src/screens/TaskLocation";
import { capabilities } from "../../../host/src/platform";
import { LazyPart, retryableLazy } from "../../../ui/src/LazyPart";
import { sharedLazy } from "../../../ui/src/lib/sharedLazy";
import { cn } from "../../../ui/src/lib/utils";

let onboardingWired: Promise<void> | undefined;
/** Enchufa los puertos del alta solo cuando entra alguna pantalla de onboarding. */
const ensureOnboardingPorts = () =>
  (onboardingWired ??= import("./onboardingPorts")
    .then((m) => m.enchufarAlta())
    .catch((e) => {
      onboardingWired = undefined;
      throw e;
    }));

const withOnboardingPorts = <T,>(load: () => Promise<T>): Promise<T> =>
  ensureOnboardingPorts().then(load);

export const AvisoDeComputadora = retryableLazy(() => import("../shell/ComputerUseNotice"));
export const VisorDeArchivo = lazy(() => import("../../../features/code/src/screens/FileViewer"));
export const DeleteTaskDialog = lazy(() => import("../../../features/projects/src/screens/DeleteTaskDialog"));
export const HandoverDialog = lazy(() => import("../../../features/chat/src/screens/HandoverDialog"));
export const TaskFilesCard = lazy(() => import("../../../features/code/src/screens/TaskFiles"));
// El panel con pestañas de la tarea (Subtareas, Cambios, Archivos, Terminal, Navegador) y su lanzador.
export const TaskToolDock = lazy(() => import("../../../features/code/src/screens/TaskToolDock"));
// Chunk aparte: el perfil completo de un agente solo se carga al abrirlo.
export const AgentProfile = retryableLazy(() => import("../../../features/projects/src/screens/AgentProfile"));
// El alta solo se abre sin workspace o al agregar otro: no entra en la carga inicial.
export const Onboarding = lazy(() => withOnboardingPorts(() => import("../../../features/onboarding/src/screens/Onboarding"))), Integraciones = lazy(() => withOnboardingPorts(() => import("../../../features/onboarding/src/components/ToolCards").then((m) => ({ default: m.Integraciones }))));
// Eager: vive siempre en la bandeja inferior del composer y evita un segundo skeleton al montar el chat.
export { TaskLocation };
export const Screen = lazy(() => import("../../../features/screen/src/screens/Screen"));
export const TerminalScreen = retryableLazy(() => import("../../../features/terminal/src/screens/TerminalScreen"));
export const BrowserScreen = retryableLazy(() => import("../../../features/browser/src/screens/BrowserScreen"));
// El aviso de licencia solo se baja si la flota lo pide (trae los textos de Danil).
export const MachinesLicense = lazy(() =>
  import("../../../features/settings/src/screens/DanilLicense").then((m) => ({
    default: (props: { onRetry: () => void }) => (
      // En el escritorio, el correo del sistema; en la web, el del navegador.
      <m.DanilLicense compact onRequest={capabilities().nativeWindow ? m.requestAccessInBrowser : m.requestAccessInPage} onRetry={props.onRetry} />
    ),
  })),
);
// Chunk aparte: solo lo carga quien crea una tarea, no la carga inicial.
export const MachinePicker = lazy(() =>
  import("../../../features/machines/src/screens/MachinePicker").then((m) => ({ default: m.MachinePicker })),
);
// Llevar el trabajo a otra máquina: solo al enviar a una que no es la de la carpeta.
export const CarrySheet = lazy(() => import("../../../features/machines/src/screens/CarrySheet"));
export const CarryProgress = lazy(() => import("../../../features/machines/src/screens/CarryProgress"));
export const CarryOriginLabel = lazy(() =>
  import("../../../features/machines/src/screens/CarryProgress").then((m) => ({ default: m.CarryOriginLabel })),
);
export const VistaDeProyecto = lazy(() => import("../../../features/projects/src/screens/ProjectView"));
// Configuración solo se abre a pedido: no entra en la carga inicial.
export const Settings = lazy(() => import("./settingsSlots"));
// La bienvenida de la primera vez: chunk aparte, solo se baja con un workspace abierto.
export const WelcomeTour = lazy(() => withOnboardingPorts(() => import("../../../features/onboarding/src/screens/WelcomeTour")));
// La web de una cuenta solo Free sin suscripción: los planes encima de la app real (F3).
export const FreePlansDialog = lazy(() => withOnboardingPorts(() => import("../../../features/onboarding/src/screens/FreePlansDialog")));
// Un alta pagada que quedó a medias, al volver a `/` (F7).
export const PlanWelcomeResume = lazy(() => withOnboardingPorts(() => import("../../../features/onboarding/src/screens/PlanWelcomeResume")));
// Solo en escritorio (`nativeWindow` / `updater`): la web nunca los carga.
export const CloseGuard = lazy(() => import("../shell/CloseGuard"));
export const AvisoDeVersion = lazy(() => import("../shell/VersionNotice"));
export const ControlesDeVentana = sharedLazy(() => import("../shell/WindowControls"));
export const SidebarUsageBar = sharedLazy(() => import("../shell/SidebarUsageBar"));
// El menú de Conexiones baja en segundo plano tras montar el riel, sin bloquear `main`.
export const ConexionesMenu = sharedLazy(
  async () => ({ default: (await import("../../../features/settings/src/connections")).ConexionesMenu }),
  (props: { triggerClass?: string }) => (
    <span aria-hidden="true" class={cn("grid shrink-0 place-items-center text-neutral-500", props.triggerClass ?? "size-7 rounded-sm")}>
      <Plug size={16} aria-hidden="true" />
    </span>
  ),
);
// Vistas secundarias de la página de agente o de tareas archivadas: fuera del arranque.
export const AgentPageTasks = sharedLazy(() => import("../../../features/projects/src/screens/AgentPageTasks"));
export const RecentAgentChats = sharedLazy(() => import("../../../features/projects/src/screens/RecentAgentChats"));
export const PreviousAgentChat = sharedLazy(() => import("../../../features/chat/src/screens/PreviousAgentChat"));
export const TranscriptSource = sharedLazy(() => import("../../../features/chat/src/screens/TranscriptSource"));
export const ResumeTask = sharedLazy(async () => ({ default: (await import("../../../features/projects/src/screens/ResumeTask")).ResumeTask }));
export const DelegatedPanel = sharedLazy(async () => ({ default: (await import("../../../features/projects/src/screens/DelegatedTasks")).DelegatedPanel }));
export const DelegatedLaunch = sharedLazy(async () => ({ default: (await import("../../../features/projects/src/screens/DelegatedTasks")).DelegatedLaunch }));
export const ApprovalsView = sharedLazy(() => import("../../../features/chat/src/screens/ApprovalsView"));
export const TaskApprovals = sharedLazy(() => import("../../../features/chat/src/screens/TaskApprovals"));
export const EmptyContext = sharedLazy(async () => ({ default: (await import("../../../features/projects/src/screens/Projects")).EmptyContext }));
export const ProjectPicker = sharedLazy(
  async () => ({ default: (await import("../../../features/projects/src/screens/Projects")).ProjectPicker }),
  () => <div class="h-7" aria-hidden="true" />,
);

// Paneles que se abren a pedido. Con `retryableLazy`: un trozo de otro despliegue que no llega se
// vuelve a pedir al remontar, y el aviso de versión (`noticeStaleChunk`) lo cuenta. Cada uno lleva su
// `LazyPart` (espera propia y reintento en su sitio): quien lo pinta no cambia.
function onDemand<P extends object>(load: () => Promise<{ default: Component<P> }>): Component<P> {
  const Part = retryableLazy(load);
  return (props: P) => (
    <LazyPart>
      <Part {...props} />
    </LazyPart>
  );
}

/**
 * Verdadero desde la primera vez que `when` lo fue. Un panel que se monta cerrado (y guarda su
 * estado al cerrarse) se pide al abrirlo por primera vez y luego sigue montado como antes.
 */
export function onceTrue(when: () => boolean): () => boolean {
  let seen = false;
  const latched = createMemo(() => (seen ||= when()));
  return latched;
}

// El panel de artefactos trae los iconos de archivo (`material-icon-theme`): ~100–150 KB fuera del arranque.
export const ArtifactDrawer = onDemand(() => import("../shell/ArtifactDrawer"));
export const ViewerDrawer = onDemand(() => import("../shell/ViewerDrawer"));
export const GlobalSearch = onDemand(() => import("../shell/GlobalSearch"));
export const AnadirCarpeta = onDemand(() => import("../../../features/projects/src/screens/add-workdir-view"));
export const SearchPanel = onDemand(() => import("../../../features/chat/src/components/SearchPanel"));
export const UsagePanel = onDemand(() => import("../shell/UsagePanel"));
export const SubtaskSidePanel = onDemand(() => import("./SubtaskSidePanel"));
export const PantallaDeBloqueo = onDemand(() => import("../shell/LockScreen"));
export const BaseBranchPicker = onDemand(() => import("../../../features/projects/src/screens/BaseBranchPicker"));
export const PluginFrame = onDemand(() => import("../shell/PluginFrame"));
export const DeclaredPluginView = onDemand(async () => ({
  default: (await import("../../../ui/src/DeclaredPluginView")).DeclaredPluginView,
}));
