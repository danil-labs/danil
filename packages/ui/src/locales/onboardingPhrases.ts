/** El alta y la preparación de la máquina (`onboarding.json`, `setup.json`): solo las pantallas que las enseñan. */
import { sumarFuente, type FuenteDeFrases } from "./catalogs";

await sumarFuente(import.meta.glob(["../../../../apps/desktop/src/locales/*/onboarding.json", "../../../../apps/desktop/src/locales/*/setup.json"], { import: "default" }) as FuenteDeFrases);
