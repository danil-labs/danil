/** Errores del motor (`cli.error.*`, `chat.session_model.*`) y avisos de encargado (`chat.notice.*`): fuera de la carga inicial, precargados al arrancar. */
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/cli.json", "../../../../apps/desktop/src/locales/*/chat.notice.json", "../../../../apps/desktop/src/locales/*/chat.failure.json", "../../../../apps/desktop/src/locales/*/chat.session_model.json"], { eager: true, import: "default" }));
