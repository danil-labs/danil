/**
 * Fachada pública del menú de Conexiones del riel. Vive aparte de `index.ts`
 * a propósito: `index.ts` lo importan superficies sin riel (p. ej. `/billing`
 * vía `NewOrganizationCheckout`), y reexportar aquí el menú arrastraría a ese
 * chunk el almacén de credenciales y el cliente del motor.
 */
export { ConexionesMenu } from "./screens/ToolsMenu";
