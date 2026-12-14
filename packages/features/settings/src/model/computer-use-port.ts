import type { ComputerUseStore } from "../../../../session/src/computer-use.ts";

/** Puerto de Control de Pantalla inyectado desde el shell hacia Configuración (R3). */
export type ComputerUseDeAjustes = {
  store: () => ComputerUseStore;
};
