import type { Setter } from "solid-js";
import { ponerProgreso, quitarFija, reservarFija, type CajaEnCamino, type FormaDeCaja, type ProgresoDeCaja } from "../model/attachmentSlots";

/**
 * Las cajas de los archivos grandes del compositor: van al final de la fila,
 * llevan su progreso y su «×» corta la subida (contrato «Archivos de tareas
 * sin límite», 2026-11-29).
 */
export function cajasGrandes(
  setCajas: Setter<CajaEnCamino[]>,
  setPreparando: Setter<number>,
  siguienteId: () => number,
  marcarCancelada: (cajas: CajaEnCamino[], id: number) => CajaEnCamino[],
) {
  /** Quien cancela la subida de un archivo grande cuando la persona pulsa su «×». */
  const alCancelar = new Map<number, () => void>();

  function reservarGrande(forma: FormaDeCaja, nombre: string, total: number, cancelar: () => void) {
    const id = siguienteId();
    setCajas((cs) => reservarFija(cs, forma, nombre, total, id));
    alCancelar.set(id, cancelar);
    setPreparando((n) => n + 1);
    let cerrado = false;
    return {
      progreso: (p: Omit<ProgresoDeCaja, "nombre">) => {
        if (!cerrado) setCajas((cs) => ponerProgreso(cs, id, { ...p, nombre }));
      },
      cerrar() {
        if (cerrado) return;
        cerrado = true;
        alCancelar.delete(id);
        setCajas((cs) => quitarFija(cs, id));
        setPreparando((n) => Math.max(0, n - 1));
      },
    };
  }

  const cancelarCaja = (id: number) => {
    setCajas((cs) => marcarCancelada(cs, id));
    alCancelar.get(id)?.();
  };

  return { reservarGrande, cancelarCaja };
}
