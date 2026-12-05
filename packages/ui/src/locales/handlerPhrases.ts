/** La política de encargados (`settings.handler.json`): solo la pide su panel. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/settings.handler.json"], { import: "default" }) as FuenteDeFrases);
