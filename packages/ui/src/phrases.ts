/** The phrases only the browser entry shows, kept out of the desktop bundle. */
import { sumarPorLengua } from "./locales/catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../apps/desktop/src/locales/*/web.json"], { eager: true, import: "default" }));
