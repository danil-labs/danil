/**
 * El alta y la preparación de la máquina (`onboarding.json`, `setup.json`). Sus frases viajan en el trozo de
 * la lengua activa (`locale-<código>`, `catalogs.ts`): de cada lengua baja solo la que se pinta. Quien pide una
 * de sus claves importa este módulo, que deja los catálogos dentro antes de evaluarse.
 */
import "./catalogs";
