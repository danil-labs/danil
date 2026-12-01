import { readTreeFile, type TreePart } from "../../../engine-client/src/index.ts";
import { machineOf } from "../../../host/src/machine";
import { arbolesDe, ubicar } from "../../../features/code/src/queries/treeKind";
import { readTreePart } from "../../../features/code/src/queries/tree-ops";
import type { FileBytesReader } from "../../../ui/src/fileMachine";

/**
 * El lector de bytes de los archivos que nombra el chat de una tarea: si la
 * ruta cae en uno de sus árboles, se lee entera por partes (`tree_read_part`)
 * en la máquina de la tarea. Así se baja también un Office o un binario, que
 * `preview_file` no trae. Fuera de los árboles da `null`.
 */
export function chatFileBytes(project: () => string | null | undefined, session: () => string | null | undefined): FileBytesReader {
  return async (path) => {
    const p = project();
    const s = session();
    if (!p || !s) return null;
    const dentro = ubicar(await arbolesDe(p, s), path);
    if (!dentro) return null;
    const machine = machineOf(s);
    return readTreeFile((offset, size, revision) =>
      readTreePart<TreePart>({ project: p, session: s, tree: dentro.arbol.key, path: dentro.rel, offset, size, revision: revision ?? null }, machine));
  };
}
