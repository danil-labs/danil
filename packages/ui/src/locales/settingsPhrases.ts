// Ajustes: `settings.json` y las secciones que solo piden vistas perezosas. Fuera de la carga inicial;
// las importa cada módulo que pide una de sus claves, y su `await` espera la lengua activa.
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/settings.json", "../../../../apps/desktop/src/locales/*/settings.*.json", "../../../../apps/desktop/src/locales/*/onboarding.ai.*.json", "../../../../apps/desktop/src/locales/*/workspaces.consent.free_models.json", "!../../../../apps/desktop/src/locales/*/settings.handler.json"], { import: "default" }) as FuenteDeFrases);
