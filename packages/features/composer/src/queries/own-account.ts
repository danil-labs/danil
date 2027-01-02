import type { Superficie } from "../../../../ui/src/lib/surfaces.ts";
import { isDanilCreditsSurface } from "../../../../ui/src/lib/tasks/danil-services.ts";

/**
 * Si la cuenta propia recién utilizable reemplaza a Danil Credits en una tarea nueva. Solo cuando Danil Credits lo
 * puso Danil: lo que la persona eligió a mano se respeta. El motor lista las cuentas antes que Danil Credits, así
 * que es la misma elección que haría la ventana al abrirse. El Router IA gratis no es una cuenta de la persona.
 */
export function ownAccountOver(surfaces: readonly Superficie[], current: string, chosenByDanil: boolean): boolean {
  const first = surfaces.find((s) => s.usable);
  return chosenByDanil && isDanilCreditsSurface(current) && first !== undefined && !isDanilCreditsSurface(first.id) && first.catalogo !== "gratuitos";
}
