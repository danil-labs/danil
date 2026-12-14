import { type Accessor, type JSX, Show } from "solid-js";
import { borrarPref, escribirPref, leerPref } from "../../../../session/src/prefs.ts";
import { MigrationPanel } from "../components/MigrationPanel.tsx";
import {
  createMigrationStore,
  type MigrationInvoke,
  MigrationProvider,
  type MigrationStore,
} from "../store.ts";

export type MigrationGateProps = {
  invoke: MigrationInvoke;
  enabled?: Accessor<boolean>;
  store?: MigrationStore;
  header?: JSX.Element;
  children: JSX.Element;
};

/** Mudanzas de identidad ya confirmadas en esta máquina (`migrationFingerprint`). */
const SEEN_KEY = "migration.acknowledged";
/** Esta máquina ya arrancó sin nada que migrar: el siguiente arranque no espera al motor. */
const CLEAR_KEY = "migration.clear";

/**
 * Compuerta de migración en startup para Danil Desk.
 * Solo bloquea mientras el motor reporta trabajo o aviso de migración; en `nada-que-migrar` deja pasar.
 * Una máquina que ya arrancó sin nada que migrar entra sin esperar al motor.
 *
 * Retiro: se va con el migrador de identificador del motor (hacia `ai.danil.desktop`). El plan
 * danil-workspace 2026-12-07 (C-1) lo deja fuera de los 90 días de D-5 y lo evalúa en un corte
 * aparte, no antes de `T0 + 90 días` (`T0`: primer release estable de Ola B).
 */
export function MigrationGate(props: MigrationGateProps) {
  const store = props.store ?? createMigrationStore({
    invoke: (command, args) => {
      const call = props.invoke;
      return call(command, args);
    },
    enabled: () => (props.enabled ? props.enabled() : true),
    seen: {
      has: (fingerprint) => leerPref<string[]>(SEEN_KEY, []).includes(fingerprint),
      add: (fingerprint) => {
        const seen = leerPref<string[]>(SEEN_KEY, []);
        if (!seen.includes(fingerprint)) escribirPref(SEEN_KEY, [...seen, fingerprint]);
      },
    },
    clear: {
      get: () => leerPref<boolean>(CLEAR_KEY, false) === true,
      set: (value) => {
        if (value) escribirPref(CLEAR_KEY, true);
        else borrarPref(CLEAR_KEY);
      },
    },
  });

  return (
    <MigrationProvider store={store}>
      <Show
        when={store.blocksStartup()}
        fallback={props.children}
      >
        {/* Mientras la detección es breve queda la pantalla de carga del lanzador, sin panel. */}
        <Show when={store.showsPanel()} fallback={<div class="h-full bg-bg" data-migration-pending="" />}>
          <MigrationPanel
            state={store.state()}
            retrying={store.retrying()}
            onRetry={store.retry}
            onContinueWithoutMigrating={store.continueWithoutMigrating}
            onAcknowledge={store.acknowledge}
            header={props.header}
          />
        </Show>
      </Show>
    </MigrationProvider>
  );
}
