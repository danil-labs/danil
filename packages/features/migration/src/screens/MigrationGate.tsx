import { type Accessor, type JSX, Show } from "solid-js";
import { escribirPref, leerPref } from "../../../../session/src/prefs.ts";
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

/**
 * Compuerta de migración en startup para Danil Desk.
 * Solo bloquea mientras el motor reporta trabajo o aviso de migración; en `nada-que-migrar` deja pasar.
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
  });

  return (
    <MigrationProvider store={store}>
      <Show
        when={store.blocksStartup()}
        fallback={props.children}
      >
        <MigrationPanel
          state={store.state()}
          retrying={store.retrying()}
          onRetry={store.retry}
          onContinueWithoutMigrating={store.continueWithoutMigrating}
          onAcknowledge={store.acknowledge}
          header={props.header}
        />
      </Show>
    </MigrationProvider>
  );
}
