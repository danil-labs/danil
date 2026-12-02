import { callEngine } from "../../../../engine-client/src/client.ts";
import { semillaDelAlta } from "../../../../ui/src/lib/i18n";
import type { SellarWorkspaceFree } from "../model/shell-port";
/** Activa el workspace con la lengua del alta. La ventana entra al Free (F1.2). */
async function activar(w: { id: string; name: string }) {
  const semilla = semillaDelAlta(); // "sistema" no se guarda: sin lengua sigue al sistema.
  if (semilla !== "sistema") await callEngine("set_workspace_language", { id: w.id, lengua: semilla });
  await callEngine("set_active_workspace", { id: w.id });
  window.dispatchEvent(new CustomEvent("harness:workspace"));
  return { ...w, nombre: w.name };
}
export async function entrarAlWorkspaceFree(sealFirstFreeWorkspace: SellarWorkspaceFree) {
  const workspace = await sealFirstFreeWorkspace(callEngine);
  return workspace ? activar(workspace) : null;
}
export const renombrarWorkspace = (id: string, name: string) =>
  callEngine("rename_workspace", { id, name });
