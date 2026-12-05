/* @refresh reload */
// Antes que nada: sin los catálogos dentro, `t()` devuelve la clave. Cada módulo espera con `await`
// las frases de la lengua activa, así que nada de abajo se evalúa sin ellas.
import "../../../ui/src/locales/catalogs";
// Lo que la ventana pinta al montar también pide claves de ajustes (`settings.*`: herramientas,
// permisos, aviso de versión) y del alta (`onboarding.*`: añadir workspace, bienvenida del plan).
// `scripts/guards/locales.mjs` comprueba que toda clave perezosa llegue con su módulo.
import "../../../ui/src/locales/settingsPhrases";
import "../../../ui/src/locales/onboardingPhrases";
import { render } from "solid-js/web";
import App from "./App";
import { enchufarProyectos } from "./projectsPorts";
import { enchufarAlta } from "./onboardingPorts";
import { markConnected } from "../../../session/src/engineConnection.ts";
import { callShellViewEngine } from "../../../session/src/shell-view-queries.ts";
import { seguirElTema } from "../../../ui/src/lib/theme";
import { aplicarEscala, atajoDeEscala, restablecerEscala } from "../../../ui/src/lib/window-zoom.ts";
import { trimNativeMenu } from "../../../host/src/contextMenu";
import { acotarSeleccionarTodo } from "../../../host/src/selectAll";
import { activarBarrasAlDesplazar } from "../../../host/src/scrollbars";
import { aplicarVeloDePestanas } from "../../../ui/src/lib/chat-background-store";
import { aplicarLengua, refreshLanguage, lenguasDisponibles, semillaDelAlta } from "../../../ui/src/lib/i18n";
import { cargarPaquetes } from "../../../session/src/packs";
import { mountAfterLanguagePacks } from "../../../ui/src/locales/startup";
import { capabilities, setCapabilities } from "../../../host/src/platform";
import { askGuestChannels } from "../../../features/machines/src/queries/guestChannels";
import "../../../ui/src/lib/sharedClock";
// La ventana web avisa de cambios de encendido al store de máquinas de la app ya montada (`web/window.tsx`).
export { machineNamesChanged, refetchMachines } from "../../../features/machines/src/queries/store";
/**
 * Lanzador, preparación y puerta de sesión solo existen en el escritorio; en el navegador dejan pasar
 * sin más. Se piden ya, en paralelo con el resto del arranque, y solo donde hacen algo.
 */
const deskShell = capabilities().nativeWindow || capabilities().localSetup ? import("./desk-shell") : null;

// Antes de montar nada: las pantallas de projects leen machines, code y chat por aquí.
enchufarProyectos();
enchufarAlta();
// Errores y avisos de encargado se leen al fallar algo, ya con la ventana montada: entran por detrás.
// Si el trozo no carga, caen a la prosa del motor; el panel de encargados lo vuelve a pedir.
void import("../../../ui/src/locales/failurePhrases").catch((e) => console.warn("[lenguas] failurePhrases", e));

// Los canales de máquinas locales los dice la ventana (`guest_channels`), no el userAgent.
// La web también carga este archivo: ahí `invoke` va por el relay y despertaría la máquina.
if (capabilities().nativeWindow) {
  // El selector de organización de Desk, por el borde; oculto hasta que la ruta exista.
  // Fuera de la carga inicial: el módulo llega con el primer pintado del menú de la cuenta.
  let organizations: ReturnType<NonNullable<ReturnType<typeof capabilities>["organizations"]>> | undefined;
  setCapabilities({
    ...capabilities(),
    organizations: () => (organizations ??= import("../shell/organization-desktop").then((m) => m.desktopOrganizations())),
  });
  void askGuestChannels().then((channels) => setCapabilities({ ...capabilities(), wsl: channels.includes("wsl") }));
  // El Free router de plataforma con la sesión de Desk; fuera de la carga inicial.
  void import("../../../features/settings/src/queries/free-router-desk").then((m) => m.installDeskFreeRouter());
}

/**
 * El arranque fija tema y lengua antes del primer pintado. Los efectos declaran
 * qué observan con `on(...)` y limpian, mediante `onCleanup`, junto a lo que
 * abren.
 */
seguirElTema();
// Rust crea la próxima ventana de este color (`appearance.rs`): sin él abre en blanco.
const reportarFondo = () =>
  void callShellViewEngine("window_background", {
    color: getComputedStyle(document.documentElement).getPropertyValue("--color-bg").trim(),
  }).catch(() => {});
reportarFondo();
new MutationObserver(reportarFondo).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme", "data-dark-style", "data-light-style"],
});
if (capabilities().nativeWindow) {
  aplicarEscala();
  window.addEventListener("keydown", atajoDeEscala);
} else {
  restablecerEscala();
}
aplicarVeloDePestanas();
trimNativeMenu(window, import.meta.env.DEV);
acotarSeleccionarTodo(window);
activarBarrasAlDesplazar();
// Igual que el tema, y por el mismo motivo: leída después de montar, la ventana
// abriría en español y cambiaría de lengua delante de quien mira.
aplicarLengua();

/**
 * Las lenguas instaladas en el app data no viajan en el binario, y leerlas es
 * un `invoke` asíncrono. **Se espera solo cuando hay algo que esperar**: si la
 * lengua que toca ya está registrada —`es`, `en`, o «sistema» resolviendo a una
 * de las dos— se monta sin pagar nada y los paquetes entran por detrás; si no,
 * se lee el disco antes del primer pintado — montar antes enseñaría la ventana
 * un instante en español antes de que cambiara sola.
 *
 * `refreshLanguage` después de cargar **vuelve a resolver**: la lengua se fijó al
 * evaluarse el motor, cuando el paquete todavía no estaba, y sin esto quedaría
 * en el respaldo aunque el catálogo ya esté dentro. Con la preferencia tal
 * cual, es idempotente.
 */
function laQueTocaYaEstaDentro(): boolean {
  const pref = semillaDelAlta();
  const pedido = pref === "sistema" ? navigator.language : pref;
  const registrada = (c: string) => lenguasDisponibles().some((m) => m.codigo === c);
  return registrada(pedido) || registrada(pedido.split("-")[0]);
}

let disposeApp: (() => void) | undefined;
let stopped = false;
let markMounted!: () => void;
export const whenMounted = new Promise<void>((resolve) => {
  markMounted = resolve;
});
export function disposeWindow() {
  stopped = true;
  markMounted();
  disposeApp?.();
}

const montar = async () => {
  const Desk = deskShell ? (await deskShell).default : null;
  if (stopped) {
    markMounted();
    return;
  }
  const root = document.getElementById("root")!;
  // En la web el marco ya es hijo de `#root`. `render` de Solid, si hay un hijo,
  // inserta al final y lo deja: la ventana se vería dos veces.
  root.replaceChildren();
  disposeApp = render(() => (Desk ? <Desk><App /></Desk> : <App />), root);
  // Sin lanzador (navegador) el motor ya está conectado: lo que el lanzador marcaba en su `onMount`.
  if (!Desk) markConnected();
  markMounted();
};

const lenguasDeDisco = cargarPaquetes().then(refreshLanguage);
if (laQueTocaYaEstaDentro()) void montar();
else void mountAfterLanguagePacks(lenguasDeDisco, () => void montar());

// Las otras computadoras de la cuenta de Danil, en un trozo aparte: sin sesión no instala nada.
// La web trae su propio transporte (`web/main.tsx`).
// Tras montar: la puerta de sesión (`desk-shell`, su propio trozo) lee el motor primero, como cuando venía en este.
if (capabilities().nativeWindow) void whenMounted.then(() => Promise.all([import("../../../features/machines/src/screens/account"), import("../../../features/settings/src/queries/danil-sessions")])).then(([m, s]) => { if (!stopped) m.startAccountMachines(s.railSession); });
