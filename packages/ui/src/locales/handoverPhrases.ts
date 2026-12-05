/** La confirmación del traspaso (`chat.handover.confirm.*`): solo la pide `HandoverDialog`, que es perezoso. */
import { sumarFrases } from "../lib/i18n.ts";
import "./catalogs";

// Síncrono y con todas las lenguas, a propósito: un `await` de nivel superior aquí volvía asíncrono cada trozo que
// lo importa y, con ciclos entre módulos, dejaba alguno sin terminar de evaluarse. Solo `catalogs.ts` espera.
const FRASES = import.meta.glob(["../../../../apps/desktop/src/locales/*/chat.handover.confirm.json"], { eager: true, import: "default" }) as Record<string, Record<string, string>>;
for (const [path, phrases] of Object.entries(FRASES)) {
  const code = /\/locales\/([^/]+)\/[^/]+\.json$/.exec(path)?.[1];
  if (code) sumarFrases(code, phrases);
}
