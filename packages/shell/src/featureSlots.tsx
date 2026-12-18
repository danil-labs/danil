import { createSignal, lazy, Suspense, type JSX } from "solid-js";
import type { Visores } from "../../features/code/src/screens/FileViewer";
import {
  getActiveExtensionUiSnapshot,
  matchPluginViewersForFile,
  resolveLocalizedRailLabel,
  subscribeActiveExtensionUiSnapshot,
} from "../../platform-client/src/extensions.ts";
import { retryableLazy } from "../../ui/src/LazyPart";
import { manifiesto } from "../../ui/src/lib/i18n";

const PdfDocument = lazy(() => import("../../features/viewers/src/screens/Pdf"));
const ZoomableImage = lazy(() => import("../../features/viewers/src/screens/ImageViewer"));
const DelimitedTable = lazy(() => import("../../features/viewers/src/screens/CsvTable"));
const Reproductor = lazy(() => import("../../features/viewers/src/screens/Media"));
const Sitio = lazy(() => import("../../features/sites/src/screens/Site"));
const PluginFileViewer = retryableLazy(() => import("./shell/PluginFileViewer"));
// El selector de fuente solo se abre al añadir material a un proyecto.
const MaterialPicker = lazy(() => import("../../features/settings/src/components/MaterialPicker"));

const [extensionUiTick, setExtensionUiTick] = createSignal(0);
subscribeActiveExtensionUiSnapshot(() => setExtensionUiTick((n) => n + 1));

/** Los visores que el árbol de código ya no importa: los monta el shell. */
export const visoresDeCodigo: Visores = {
  pdf: (props) => <PdfDocument base64={props.base64} name={props.name} />,
  imagen: (props) => <ZoomableImage src={props.src} alt={props.alt} />,
  tabla: (props) => <DelimitedTable text={props.text} delim={props.delim} />,
  medio: (props) => <Reproductor ruta={props.ruta} tipo={props.tipo} leer={props.leer} />,
  sitio: (props) => <Sitio url={props.url} visible={props.visible} />,
  pluginViewers: (ruta) => {
    void extensionUiTick();
    const matched = matchPluginViewersForFile(getActiveExtensionUiSnapshot().viewers, ruta);
    const locale = manifiesto().codigo;
    return matched.map((v) => ({
      key: v.key,
      label: resolveLocalizedRailLabel(v.title, locale),
      icon: v.icon,
    }));
  },
  renderPluginViewer: (props) => (
    <PluginFileViewer
      viewerKey={props.viewerKey}
      ruta={props.ruta}
      text={props.text}
      leerParte={props.leerParte}
    />
  ),
};

/** El selector de fuente de un proyecto. Lo monta el shell, no la vista. */
export function materialDeProyecto(props: {
  onCancelar: () => void;
  onListo: (source: string) => Promise<void> | void;
}): JSX.Element {
  return (
    <Suspense fallback={null}>
      <MaterialPicker onCancelar={props.onCancelar} onListo={props.onListo} />
    </Suspense>
  );
}
