/** Avisa a la ventana, que arranca con esto la caja en blanco de este workspace. */
export const DEFAULT_PERMISSION_MODE_EVENT = "harness:default-permission-mode";

export type DefaultPermissionModeChange = { workspace: string; mode: string | null };
