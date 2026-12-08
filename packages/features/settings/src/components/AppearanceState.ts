import { createEffect, createResource, createSignal, on, onCleanup, onMount } from "solid-js";
import { previewFile } from "../queries/engine-workspaces";
import { t } from "../../../../ui/src/lib/i18n";
import { elegirArchivoDeImagen } from "../../../../host/src/pick-image";
import { isNoMachines, machineAvailability } from "../../../../host/src/platform";
import { type FondoDeChat } from "../../../../ui/src/lib/chat-background";
import {
  elegirFondoDeChat,
  fondoDeChat,
  fondoPropio,
  imagenDelWorkspace,
  veloDeFondo,
  veloDePaneles,
  veloDePestanas,
  workspaceAbierto,
} from "../../../../ui/src/lib/chat-background-store";
import type { Preview } from "../../../../ui/src/lib/preview";
import { apariencia, darkStyle, lightStyle } from "../../../../ui/src/lib/theme";
import { prosaDe } from "../../../../ui/src/Failure";
import { ensureMachineReady, onMachineReady } from "../queries/machine-ready";
import { IMAGES, motor } from "./AppearanceOptions";
import type Appearance from "./AppearanceView";

export function createApariencia(props: Parameters<typeof Appearance>[0]) {
  const { machineOf } = props.maquinas;
  const tema = apariencia;
  const estilo = darkStyle;
  const estiloClaro = lightStyle;
  const fondo = fondoDeChat;
  const propia = fondoPropio;
  /** El workspace tiene imagen propia: la copia subida aquí o la que devolvió su motor. */
  const hayPropia = () => !!propia() || !!imagenDelWorkspace();
  const velo = veloDeFondo;
  const visibilidad = () => Math.round((1 - velo()) * 100);
  const veloPestanas = veloDePestanas;
  const veloPaneles = veloDePaneles;
  const [backgroundFailure, setBackgroundFailure] = createSignal<string | null>(null);

  function cargarFondo(forzar = false) {
    if (isNoMachines()) return;
    const workspace = props.workspace ?? null;
    if (!workspace) return;
    if (!forzar && workspaceAbierto() === workspace) return;
    void motor().then((m) => m.cargarFondoDelWorkspace(workspace));
  }

  onMount(() => {
    cargarFondo();
    const alDespertar = () => cargarFondo(true);
    window.addEventListener("harness:machine-slices", alDespertar);
    onCleanup(() => window.removeEventListener("harness:machine-slices", alDespertar));
  });
  onMachineReady(() => props.maquinas, () => cargarFondo(true));

  let lastAvailability = machineAvailability().kind;
  createEffect(on(() => machineAvailability().kind, (kind) => {
    const prev = lastAvailability;
    lastAvailability = kind;
    if (kind === prev) return;
    if (prev === "no_machines" && (kind === "ready" || kind === "offline")) cargarFondo(true);
  }, { defer: true }));

  /* La miniatura lee el archivo por el servicio: la ventana no pinta
     `file://` (`AGENTS.md` § el guarda `csp`). */
  const [vistaPropia] = createResource(propia, async (ruta) => {
    if (!ruta) return null;
    try {
      return (await previewFile<Preview>({ path: ruta, rel: ruta }, machineOf(ruta))).data_url;
    } catch {
      return null;
    }
  });

  async function elegirImagenPropia() {
    const file = await elegirArchivoDeImagen(IMAGES);
    if (!file) return;
    setBackgroundFailure(null);
    try {
      await ensureMachineReady(props.maquinas);
      await (await motor()).elegirFondoPropio(file);
    } catch (error) {
      // `ShrinkError` de `shrink-image.ts`, que llega en el módulo diferido.
      const code = error instanceof Error && error.name === "ShrinkError" ? (error as Error & { code?: string }).code : null;
      setBackgroundFailure(
        code === "too_big"
          ? t("settings.appearance.background.too_big")
          : code === "unreadable"
            ? t("settings.appearance.background.bad_type")
            : prosaDe(error),
      );
    }
  }

  function pulsarFondo(id: FondoDeChat) {
    if (id === "propia" && isNoMachines()) return;
    if (id === "propia" && !hayPropia()) {
      void elegirImagenPropia();
      return;
    }
    elegirFondoDeChat(id);
    if (!isNoMachines()) {
      setBackgroundFailure(null);
      void ensureMachineReady(props.maquinas)
        .then(() => motor())
        .then((m) => m.guardarFondo())
        .catch((error) => setBackgroundFailure(prosaDe(error)));
    }
  }
  const sincronizarVelos = () => {
    if (!isNoMachines()) {
      setBackgroundFailure(null);
      void ensureMachineReady(props.maquinas)
        .then(() => motor())
        .then((m) => m.guardarVelos())
        .catch((error) => setBackgroundFailure(prosaDe(error)));
    }
  };
  const quitarImagenPropia = () => {
    if (!isNoMachines()) {
      setBackgroundFailure(null);
      void ensureMachineReady(props.maquinas)
        .then(() => motor())
        .then((m) => m.quitarFondoPropio())
        .catch((error) => setBackgroundFailure(prosaDe(error)));
    }
  };
  return {
    tema, estilo, estiloClaro, hayPropia, elegirImagenPropia, fondo, pulsarFondo, vistaPropia, velo,
    visibilidad, veloPestanas, veloPaneles, backgroundFailure, sincronizarVelos, quitarImagenPropia,
  };
}
