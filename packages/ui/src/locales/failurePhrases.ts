/** Errores del motor (`cli.error.*`, `chat.session_model.*`) y avisos de encargado (`chat.notice.*`): fuera de la carga inicial, precargados al arrancar. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/cli.json", "../../../../apps/desktop/src/locales/*/chat.notice.json", "../../../../apps/desktop/src/locales/*/chat.failure.json", "../../../../apps/desktop/src/locales/*/chat.session_model.json"], { import: "default" }) as FuenteDeFrases);
