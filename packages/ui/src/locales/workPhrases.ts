/** Las frases de llevar y traer trabajo entre máquinas, con los trozos perezosos que las enseñan. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/work.json"], { import: "default" }) as FuenteDeFrases);
