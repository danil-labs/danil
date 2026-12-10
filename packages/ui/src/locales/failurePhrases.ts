/** Frases de modelo de sesión (`chat.session_model.*`): fuera de la carga inicial, precargadas al arrancar. */
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/chat.session_model.json"], { eager: true, import: "default" }));
