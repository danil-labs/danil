import { asFailure, type Failure } from "../../../../ui/src/Failure";
import { t } from "../../../../ui/src/lib/i18n";
import type { ArchivoDelArbol, LeerParte } from "../../../../host/src/tree-download";

/**
 * Bajar un archivo del árbol desde el visor (la barra y el cuerpo usan esto).
 * Lo grande lo sube la máquina a S3 y se baja de la URL; `avance` es el
 * porcentaje que ya subió. `null` si salió, o el fallo para pintarlo.
 */
export async function bajarDelArbol(ruta: string, leer: LeerParte, archivo: ArchivoDelArbol | undefined, avance: (porcentaje: number | null) => void): Promise<Failure | null> {
  try {
    const { descargar } = await import("../../../../host/src/tree-download");
    await descargar(ruta, leer, archivo, (hecho, total) => avance(Math.floor((hecho / Math.max(1, total)) * 100)));
    return null;
  } catch (e) {
    const detail = (e as { detail?: unknown } | null)?.detail;
    if (detail === "download_machine_updating" || detail === "uploads_unavailable" || detail === "file_changed") return { what: t(`code.file.download.${detail}`), detail: ruta };
    return asFailure(e);
  } finally {
    avance(null);
  }
}

/** «Descargando…», o cuánto lleva la máquina subiendo un archivo grande. */
export const etiquetaDeDescarga = (porcentaje: number | null) =>
  porcentaje === null ? t("code.file.download.busy") : t("code.file.download.preparing", { percent: porcentaje });
