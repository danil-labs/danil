/**
 * Ajustes (`settings.json`, `settings.<sección>.json`, `onboarding.ai.*`, `workspaces.consent.free_models.json`).
 * Sus frases viajan en el trozo de la lengua activa (`locale-<código>`, `catalogs.ts`), que llega con el `await`
 * de `catalogs.ts`: de cada lengua baja solo la que se pinta. Quien pide una de sus claves importa este módulo,
 * que deja los catálogos dentro antes de evaluarse.
 */
import "./catalogs";
