const UPLOAD_PATH = /^\/v1\/workspaces\/([1-9][0-9]{0,18})\/uploads(?:\/[A-Za-z0-9_-]{1,8192}(?:\/(?:parts|complete))?)?$/;

/** El workspace de una ruta de subidas, para el encabezado `X-Danil-Workspace`; `null` si no es una. */
export function uploadWorkspaceOf(path: string): string | null {
  return UPLOAD_PATH.exec(path.split("?")[0])?.[1] ?? null;
}
