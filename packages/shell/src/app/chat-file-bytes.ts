import { readChatFile, readTreeFile, type TreePart } from "../../../engine-client/src/index.ts";
import { callEngine } from "../../../engine-client/src/client.ts";
import { machineOf } from "../../../host/src/machine";
import { arbolesDe, ubicar } from "../../../features/code/src/queries/treeKind";
import { readTreePart } from "../../../features/code/src/queries/tree-ops";
import type { FileBytesReader } from "../../../ui/src/fileMachine";

/**
 * El lector de bytes de los archivos que nombra el chat de una tarea, entero y
 * por partes en la máquina de la tarea. Así se baja también un Office o un
 * binario, que `preview_file` no trae:
 * - si la ruta cae en uno de sus árboles, con `tree_read_part`;
 * - si no (una ruta suelta o un adjunto `entradas/…`), con `file_read_part` o
 *   `attachment_read_part` (`chat_file_parts_v1`). El motor decide si el archivo
 *   es de la tarea; uno anterior no conoce la orden y rechaza, y quien llama
 *   cae a `preview_file` como antes.
 */
export function chatFileBytes(project: () => string | null | undefined, session: () => string | null | undefined): FileBytesReader {
  return async (path) => {
    const p = project();
    const s = session();
    if (!p || !s) return null;
    const machine = machineOf(s);
    const dentro = ubicar(await arbolesDe(p, s).catch(() => []), path);
    if (dentro) {
      return readTreeFile((offset, size, revision) =>
        readTreePart<TreePart>({ project: p, session: s, tree: dentro.arbol.key, path: dentro.rel, offset, size, revision: revision ?? null }, machine));
    }
    return readChatFile({ project: p, session: s }, path, (command, args) => callEngine<TreePart>(command, args, machine));
  };
}
