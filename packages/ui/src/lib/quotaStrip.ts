/** Cómo se pinta la cuota de las cuentas en el pie del sidebar, según el ancho que les queda. */
import { t } from "./i18n.ts";

/** `full`: línea, porcentaje y reset · `line`: línea y reset · `ring`: la dona sobre el icono. */
export type QuotaMode = "full" | "line" | "ring";

/** Icono, línea y «45 min» sin recortar. */
const LINE_MIN = 72;
/** Lo mismo con «100%» al lado. */
const FULL_MIN = 96;
/** Lo que ocupa un icono sin lectura (`size-8`) y la separación entre cuentas (`gap-0.5`). */
const ICON = 32;
const GAP = 2;

/**
 * Un solo modo para todas las cuentas: mezclar líneas y donas haría parecer distintas
 * dos cuentas iguales. `width` es el hueco de las cuentas, sin Danil Credits; `measured`,
 * las que tienen lectura; `plain`, las que solo pintan su icono.
 */
export function quotaMode(width: number, measured: number, plain = 0): QuotaMode {
  if (measured <= 0) return "ring";
  const each = (width - GAP * (measured + plain - 1) - ICON * plain) / measured;
  if (each >= FULL_MIN) return "full";
  return each >= LINE_MIN ? "line" : "ring";
}

/** Cuánto falta para el reset, corto: «45 min», «3 h», «6 días». `null` sin fecha o si ya pasó. */
export function resetShort(resetsAt: number | null | undefined, now = Date.now()): string | null {
  if (resetsAt === null || resetsAt === undefined || resetsAt <= now) return null;
  const min = Math.max(1, Math.round((resetsAt - now) / 60_000));
  if (min < 60) return t("usage.bar.reset_min", { count: min });
  const h = Math.round(min / 60);
  if (h < 48) return t("usage.bar.reset_hours", { count: h });
  return t("usage.bar.reset_days", { count: Math.round(h / 24) });
}
