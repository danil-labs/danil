import { listen } from "../../../../host/src/serviceEvents.ts";
import { createEffect, onCleanup, onMount } from "solid-js";
import type { McpLoginEnded } from "../../../../engine-client/src/mcpLoginWaits.ts";
import { noteMcpLoginEnded, noteMcpLoginUrl, setMcpSignInSession } from "../queries/mcp-sign-in";

/**
 * Sin interfaz: ya no hay aviso flotante. Fija la tarea a la vista y escucha
 * el login; la señal y el botón viven en el menú de Conexiones del riel.
 */
export default function McpSignInNotice(props: { session: string | null }) {
  onMount(() => {
    // Nombres literales: `scripts/guards/bridge.mjs` solo lee esos.
    const url = listen<string>("mcp-login", (e) => void noteMcpLoginUrl(e.payload));
    const end = listen<McpLoginEnded>("mcp", (e) => noteMcpLoginEnded(e.payload));
    onCleanup(() => {
      void url.then((f) => f());
      void end.then((f) => f());
    });
  });
  createEffect(() => setMcpSignInSession(props.session));
  return null;
}
