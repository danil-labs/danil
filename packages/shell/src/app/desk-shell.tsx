/**
 * Lo que envuelve a la app solo en el escritorio: el lanzador (motor conectado), la preparación
 * de la máquina y la puerta de sesión de la persona. En el navegador los tres dejan pasar sin
 * más, así que viajan en su propio trozo y `app/main` solo lo pide con `nativeWindow` o
 * `localSetup` (ver `deskShell`).
 */
// La preparación y la puerta de sesión pintan `setup.*` y `onboarding.*`.
import "../../../ui/src/locales/onboardingPhrases";
import { type JSX, Show } from "solid-js";
import { capabilities } from "../../../host/src/platform";
import {
  createFullscreen,
  HEADER_HEIGHT,
  isWindows,
  needsTrafficLightPadding,
  TRAFFIC_LIGHT_PADDING,
  toggleMaximizeFromHeader,
} from "../../../host/src/window";
import { MigrationGate } from "../../../features/migration/src/ui";
import { Setup } from "../../../features/onboarding/src";
import { checkEnvironment, installTool, prepareRuntime, restartApp, servicePoll, setupRequired } from "../../../features/settings/src/queries/engine-environment";
import { listWorkspaces } from "../../../features/settings/src/queries/engine-workspaces";
import { callShellViewEngine } from "../../../session/src/shell-view-queries.ts";
import { cn } from "../../../ui/src/lib/utils";
import Lanzador from "../shell/Launcher";
import { sealFirstFreeWorkspace } from "../shell/first-free-workspace";
import { SessionGate } from "../shell/SessionGate";
import ControlesDeVentana from "../shell/WindowControls";
import { enchufarAlta } from "./onboardingPorts";

enchufarAlta();

function CabeceraDeMigracion() {
  const pantallaCompleta = createFullscreen();
  const apartarSemaforo = needsTrafficLightPadding(() => true, pantallaCompleta);
  return (
    <header
      class={cn("flex shrink-0 items-center border-b border-border px-7 text-xs", HEADER_HEIGHT, apartarSemaforo() && TRAFFIC_LIGHT_PADDING)}
      data-tauri-drag-region=""
      onDblClick={toggleMaximizeFromHeader}
    >
      <span class="flex-1 self-stretch" data-tauri-drag-region="" />
      <Show when={isWindows()}>
        <ControlesDeVentana />
      </Show>
    </header>
  );
}

export default function DeskShell(props: { children: JSX.Element }) {
  return (
    // El lanzador va antes que todo: sin motor conectado no hay a quién preguntar.
    // La preparación va por fuera de la app: si falta git no hay nada útil detrás.
    <Lanzador>
      <MigrationGate
        invoke={callShellViewEngine}
        enabled={() => capabilities().nativeWindow}
        header={<CabeceraDeMigracion />}
      >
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
      </MigrationGate>
    </Lanzador>
  );
}
