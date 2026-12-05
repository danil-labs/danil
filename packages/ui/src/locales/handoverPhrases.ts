/** La confirmación del traspaso (`chat.handover.confirm.*`): solo la pide `HandoverDialog`, que es perezoso. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/chat.handover.confirm.json"], { import: "default" }) as FuenteDeFrases);
