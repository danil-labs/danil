/** The phrases only the browser entry shows, kept out of the desktop bundle (`web.json`, active language only). */
import { sumarFuente, type FuenteDeFrases } from "./locales/catalogs";

await sumarFuente(import.meta.glob(["../../../apps/desktop/src/locales/*/web.json"], { import: "default" }) as FuenteDeFrases);
