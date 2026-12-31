/**
 * Cómo se ve un adjunto de Office dentro del chat: el PDF que convierte la
 * máquina que lo guarda (`office_preview`) y, si no hay con qué convertirlo, la
 * tabla de un `.xlsx`. `null` es que no hay vista previa, no que falte el archivo.
 */
import { readHostOfficePreview } from "../../../../host/src/file-preview.ts";
import { windowMachineOptions } from "../../../../host/src/machine.ts";
import type { FileBytesReader, FileMachineOptions } from "../../../../ui/src/fileMachine";
import type { XlsxTable } from "../../../../ui/src/lib/xlsx";

export type OfficeView = { pdf: string } | { table: XlsxTable };

export async function loadOfficeView(
  path: string,
  source: { machine?: FileMachineOptions; bytes?: FileBytesReader },
): Promise<OfficeView | null> {
  // Lo que todavía no salió hacia la máquina de la tarea sigue en la de la ventana.
  const here = windowMachineOptions();
  for (const machine of source.machine && here ? [source.machine, here] : [source.machine ?? here]) {
    const pdf = await readHostOfficePreview(path, machine).then((p) => p.pdf, () => null);
    if (pdf) return { pdf };
  }
  if (!/\.xlsx$/i.test(path)) return null;
  const file = await source.bytes?.(path).catch(() => null);
  if (!file) return null;
  const { parseXlsxTable } = await import("../../../../ui/src/lib/xlsx");
  const table = await parseXlsxTable(file.bytes).catch(() => null);
  return table?.rows.length ? { table } : null;
}
