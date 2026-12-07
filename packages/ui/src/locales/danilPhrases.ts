/** The Danil account phrases, loaded with the lazy chunks that show them. */
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/danil.json"], { eager: true, import: "default" }));
