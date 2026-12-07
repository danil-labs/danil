/**
 * The phrases the browser entry shows (`web.json`). They travel in the active language's chunk
 * (`locale-<código>`, `locales/catalogs.ts`), so only the painted language downloads; importing this
 * module leaves the catalogs loaded before the importer evaluates.
 */
import "./locales/catalogs";
