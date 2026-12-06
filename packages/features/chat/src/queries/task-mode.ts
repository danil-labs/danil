/**
 * El modo de una tarea abierta es de la tarea y vive en su motor, en la máquina
 * que la corre: se guarda ahí corra o no, para que cualquier ventana —esta u
 * otra máquina— lea el mismo, y después se relee el que aplica, con su límite.
 * `destino` es el ruteo de la tarea (`deLaTarea`), nunca el motor local por omisión.
 */
export type TaskModeState = { permission_mode?: string | null; effective_permission_mode?: string | null; permission_mode_limit?: { source: string; mode: string } | null };
type Route = { headers: { "x-terminus-machine": string } } | undefined;
type Call = <T>(command: string, args: Record<string, unknown>, routed?: Route) => Promise<T>;

export async function saveTaskMode(input: {
  call: Call;
  project: string;
  session: string;
  mode: string;
  destino: Route;
  /** Tras guardarlo (p. ej. aprobar lo pendiente al pasar a automático). */
  saved?: () => void;
  failed?: (error: unknown) => void;
  /** El modo que aplica según el motor, si la tarea sigue abierta. */
  applied: (state: TaskModeState) => void;
}): Promise<void> {
  const { call, project, session, mode, destino } = input;
  try {
    await call("set_permission_mode", { project, session, mode }, destino);
    input.saved?.();
  } catch (error) {
    input.failed?.(error);
  }
  try {
    const state = await call<TaskModeState>("load_session", { project, id: session, history_request: { version: 1, kind: "state" } }, destino);
    input.applied(state);
  } catch {
    // Sin releer se queda lo elegido; la próxima apertura lo corrige.
  }
}
