/** El alta y la preparación de la máquina (`onboarding.json`, `setup.json`): solo las pantallas que las enseñan. */
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/onboarding.json", "../../../../apps/desktop/src/locales/*/setup.json"], { eager: true, import: "default" }));
