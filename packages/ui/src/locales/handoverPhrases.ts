/** La confirmación del traspaso (`chat.handover.confirm.*`): solo la pide `HandoverDialog`, que es perezoso. */
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/chat.handover.confirm.json"], { eager: true, import: "default" }));
