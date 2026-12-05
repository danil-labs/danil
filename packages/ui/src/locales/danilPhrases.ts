/** The Danil account phrases, loaded with the lazy chunks that show them. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/danil.json"], { import: "default" }) as FuenteDeFrases);
