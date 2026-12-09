/**
 * Quitar de la cuenta una máquina que no es esta y está apagada (otra instalación, una
 * identidad vieja que quedó registrada). La registra `screens/account.tsx` al montar la flota
 * con la sesión de Danil; sin ella no se ofrece.
 */
let remover: ((id: string) => Promise<boolean>) | null = null;

export function setMachineRemover(next: ((id: string) => Promise<boolean>) | null) {
  remover = next;
}

/** `false` si no hay sesión, si es esta máquina, si está encendida o si el borde la rechaza. */
export function removeMachine(id: string): Promise<boolean> {
  return remover ? remover(id) : Promise.resolve(false);
}

export function canRemoveMachines(): boolean {
  return remover !== null;
}
