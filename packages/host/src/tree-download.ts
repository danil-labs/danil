import { readTreeFile, TreeFileError, type TreePart } from "../../engine-client/src/index.ts";
import type { InvokeOptions } from "../../engine-client/src/client.ts";
import { downloadThroughMachine } from "./large-download.ts";

/** Lo que se lee del árbol de la tarea, una parte cada vez (`tree_read_part`). */
export type LeerParte = (offset: number, size: number, revision?: string) => Promise<TreePart>;

/**
 * El archivo del árbol para `tree_upload_part` (los mismos argumentos que
 * `tree_read_part`, sin el rango): con esto, lo que no cabe en memoria baja por S3.
 */
export type ArchivoDelArbol = { args: { project: string; session: string; tree: string; path: string }; machine?: InvokeOptions };

/**
 * Lo baja al equipo de quien mira: en la web, «Abrir afuera» abriría el archivo en la otra máquina.
 * Hasta `MAX_TREE_FILE_BYTES` se arma en memoria; arriba, con `archivo`, la máquina lo sube a S3
 * y se baja de la URL (`onProgress` cuenta lo que ya subió).
 */
export async function descargar(nombre: string, leer: LeerParte, archivo?: ArchivoDelArbol, onProgress?: (hecho: number, total: number) => void) {
  const base = nombre.slice(nombre.lastIndexOf("/") + 1);
  let leido;
  try {
    leido = await readTreeFile(leer);
  } catch (error) {
    if (!(error instanceof TreeFileError) || error.detail !== "tree_file_too_large" || !error.file || !archivo) throw error;
    const { total, revision, mime } = error.file;
    await downloadThroughMachine({ name: base, size: total, mime }, "tree_upload_part", { ...archivo.args, revision }, archivo.machine, { onProgress });
    return;
  }
  const url = URL.createObjectURL(new Blob([leido.bytes as BlobPart], { type: leido.mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = base;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
