import { allowsChannels, type PlanChannelAccess } from "../../../platform-client/src/plan-rules.ts";

/**
 * Las entradas del riel (Inbox, Inventario, Campañas, Canales y Conectores) se muestran en todos los planes.
 * El gate Pro+ actúa al conectar un canal nuevo: si el plan resuelto no cumple
 * `allowsChannels` (Free o suscripción no activa), se muestra el aviso para cambiar de organización o mejorar el plan.
 * Sin dato (`null`/`undefined`) no se bloquea preventivamente en la UI; el servidor autoriza siempre.
 */
export const requiresChannelsUpgrade = (access: PlanChannelAccess | null | undefined): boolean =>
  access != null && !allowsChannels(access);
