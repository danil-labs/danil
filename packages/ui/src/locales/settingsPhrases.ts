// Ajustes: `settings.json` y las secciones que solo piden vistas perezosas. Fuera de la carga base; las importa
// cada entrada de trozo cuyas pantallas piden una de sus claves (`scripts/guards/locales.mjs` lo comprueba).
import { sumarPorLengua } from "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
sumarPorLengua(import.meta.glob(["../../../../apps/desktop/src/locales/*/settings.json", "../../../../apps/desktop/src/locales/*/settings.*.json", "../../../../apps/desktop/src/locales/*/onboarding.ai.*.json", "../../../../apps/desktop/src/locales/*/workspaces.consent.free_models.json", "!../../../../apps/desktop/src/locales/*/settings.handler.json"], { eager: true, import: "default" }));
