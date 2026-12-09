import { createSignal } from "solid-js";

/**
 * El `localhost` de un mensaje cuando la tarea corre en otra máquina.
 *
 * `ui` no conoce las máquinas ni los túneles (eso vive en `features/machines`), así que
 * el shell instala aquí quién contesta: para un puerto, la máquina de la tarea abierta
 * y cómo abrir, copiar y detener su túnel. Sin instalar, o con una tarea de esta
 * computadora, contesta `null` y el enlace se queda como siempre.
 */

/** Lo que el menú del enlace pinta bajo la línea de contexto. */
export type RemoteLinkState =
  | { kind: "connecting" }
  | { kind: "active" }
  | { kind: "source_closed" }
  | { kind: "failed"; reason: "unsupported" | "unavailable" | "not_listening" | "forbidden" | "unknown" };

export type RemoteLoopback = {
  port: number;
  machine: string;
  /** `asleep`: la VM está apagada; `offline`: encendida pero sin hablar con Danil. */
  status: "awake" | "asleep" | "offline";
  state: () => RemoteLinkState | null;
  /** Abre por el túnel. **Se llama dentro del clic**: en la web prepara la pestaña antes del `await`. */
  open: (where: "here" | "outside", path?: string) => void;
  /** La URL para copiar (la del túnel, nunca `localhost`). */
  copyUrl: (path?: string) => Promise<string>;
  stop: () => Promise<void>;
  retry: () => void;
  wake: () => Promise<void>;
};

const [resolver, setResolver] = createSignal<((port: number) => RemoteLoopback | null) | null>(null);

/** El shell lo instala al montar y lo quita al desmontar. */
export function setRemoteLoopback(next: ((port: number) => RemoteLoopback | null) | null) {
  setResolver(() => next);
}

export const remoteLoopback = (port: number | null): RemoteLoopback | null => {
  const current = resolver();
  return port && current ? current(port) : null;
};
