/**
 * Lo que envuelve a la app solo en el escritorio: el lanzador (motor conectado), la preparación
 * de la máquina y la puerta de sesión de la persona. En el navegador los tres dejan pasar sin
 * más, así que viajan en su propio trozo y `app/main` solo lo pide con `nativeWindow` o
 * `localSetup` (ver `deskShell`).
 */
// La preparación y la puerta de sesión pintan `setup.*` y `onboarding.*`.
import "../../../ui/src/locales/onboardingPhrases";
import type { JSX } from "solid-js";
import { Setup } from "../../../features/onboarding/src";
import { checkEnvironment, installTool, prepareRuntime, restartApp, servicePoll, setupRequired } from "../../../features/settings/src/queries/engine-environment";
import { listWorkspaces } from "../../../features/settings/src/queries/engine-workspaces";
import Lanzador from "../shell/Launcher";
import { sealFirstFreeWorkspace } from "../shell/first-free-workspace";
import { SessionGate } from "../shell/SessionGate";
import ControlesDeVentana from "../shell/WindowControls";
import { enchufarAlta } from "./onboardingPorts";

enchufarAlta();

export default function DeskShell(props: { children: JSX.Element }) {
  return (
    // El lanzador va antes que todo: sin motor conectado no hay a quién preguntar.
    // La preparación va por fuera de la app: si falta git no hay nada útil detrás.
    <Lanzador>
      <Setup
        checkEnvironment={checkEnvironment}
        installTool={installTool}
        prepareRuntime={prepareRuntime}
        restartApp={restartApp}
        servicePoll={servicePoll}
        setupRequired={setupRequired}
        listWorkspaces={listWorkspaces}
        sealFirstFreeWorkspace={sealFirstFreeWorkspace}
        ControlesDeVentana={ControlesDeVentana}
      >
        <SessionGate>{props.children}</SessionGate>
      </Setup>
    </Lanzador>
  );
}
