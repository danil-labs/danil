/**
 * Ajustes (`settings.json`, `settings.<sección>.json`, `onboarding.ai.*`, `workspaces.consent.free_models.json`).
 * Sus frases viajan por lengua en `locale-app-<código>` (`APP` en `catalogs.ts`) y entran con `loadAppPhrases`,
 * que espera quien monta la app o una entrada que las pinta (`scripts/guards/locales.mjs` lo comprueba).
 * Este módulo solo deja los catálogos dentro antes de que su importador se evalúe.
 */
import "./catalogs";
