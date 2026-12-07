import { createDanilQueryClient } from "../../../platform-client/src/queries.ts";

/**
 * El único `QueryClient` de la app (Danil Web y Desk): `window-session` lo pasa a la sesión, al riel, a las máquinas
 * y al saldo; las features lo reciben de quien las compone. Ver `platform-client/src/queries.ts`.
 */
export const queryClient = createDanilQueryClient();
