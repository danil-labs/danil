// Pantallas en lazy del shell: movidas tal cual del nivel de módulo de App.tsx (tarea 2.5).
import { type Component, createMemo, lazy } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import { LazyPart, retryableLazy } from "../../../ui/src/LazyPart";

export const VisorDeArchivo = lazy(() => import("../../../features/code/src/screens/FileViewer"));
export const DeleteTaskDialog = lazy(() => import("../../../features/projects/src/screens/DeleteTaskDialog"));
export const HandoverDialog = lazy(() => import("../../../features/chat/src/screens/HandoverDialog"));
export const TaskFilesCard = lazy(() => import("../../../features/code/src/screens/TaskFiles"));
// Chunk aparte: el perfil completo de un agente solo se carga al abrirlo.
export const AgentProfile = retryableLazy(() => import("../../../features/projects/src/screens/AgentProfile"));
// El alta solo se abre sin workspace o al agregar otro: no entra en la carga inicial.
export const Onboarding = lazy(() => import("../../../features/onboarding/src/screens/Onboarding")), Integraciones = lazy(() => import("../../../features/onboarding/src/components/ToolCards").then((m) => ({ default: m.Integraciones })));
export const TaskLocation = lazy(() => import("../../../features/chat/src/screens/TaskLocation"));
export const Screen = lazy(() => import("../../../features/screen/src/screens/Screen"));
// El aviso de licencia solo se baja si la flota lo pide (trae los textos de Danil).
export const MachinesLicense = lazy(() =>
  import("../../../features/settings/src/screens/TerminusLicense").then((m) => ({
    default: (props: { onRetry: () => void }) => (
      // En el escritorio, el correo del sistema; en la web, el del navegador.
      <m.TerminusLicense compact onRequest={capabilities().nativeWindow ? m.requestAccessInBrowser : m.requestAccessInPage} onRetry={props.onRetry} />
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
export const WelcomeTour = lazy(() => import("../../../features/onboarding/src/screens/WelcomeTour"));
// La web de una cuenta solo Free sin suscripción: los planes encima de la app real (F3).
export const FreePlansDialog = lazy(() => import("../../../features/onboarding/src/screens/FreePlansDialog"));
// Un alta pagada que quedó a medias, al volver a `/` (F7).
export const PlanWelcomeResume = lazy(() => import("../../../features/onboarding/src/screens/PlanWelcomeResume"));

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
