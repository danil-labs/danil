/** Lo que decide la página de un código de Enterprise (`EnterpriseCode`), sin pantalla ni red. */
import type { AgreementCode, AgreementTerms } from "../../platform-client/src/treasury.ts";

/** El código como lo escribe una persona (espacios, minúsculas) o `null` si no tiene su forma. */
export function agreementCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toUpperCase();
  return /^DANIL-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) ? code : null;
}

export type AgreementPrice = { months: number; amount: AgreementTerms["price"] | null };

/** Lo que cuesta cada mes, por tramos y en orden: el de la oferta y el del precio completo. `amount: null` es gratis. */
export function agreementPrices(terms: Pick<AgreementTerms, "price" | "discount" | "duration_months">): AgreementPrice[] {
  const full = BigInt(terms.price.amount_micro);
  const percent = terms.discount?.percent ?? 0;
  const reduced = percent > 0 ? Math.min(terms.discount?.months ?? 0, terms.duration_months) : 0;
  const at = (months: number, micro: bigint): AgreementPrice => ({ months, amount: micro > 0n ? { ...terms.price, amount_micro: String(micro) } : null });
  const steps = [at(reduced, (full * BigInt(100 - percent)) / 100n), at(terms.duration_months - reduced, full)].filter(step => step.months > 0);
  return steps.every(step => step.amount === null) ? [{ months: terms.duration_months, amount: null }] : steps;
}

export const agreementIsFree = (terms: Parameters<typeof agreementPrices>[0]) => agreementPrices(terms).every(step => step.amount === null);

/** El mismo día, tantos meses después; si ese mes no lo tiene, su último día (31 de agosto + 6 meses = 28 de febrero). */
export function agreementEnd(from: Date, months: number): Date {
  const end = new Date(from);
  end.setDate(1);
  end.setMonth(end.getMonth() + months);
  end.setDate(Math.min(from.getDate(), new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate()));
  return end;
}

/** El código ya no se puede aceptar y nadie de esta sesión lo canjeó. */
export const agreementClosed = (value: Pick<AgreementCode, "state" | "organization_id">) =>
  value.state === "expired" || value.state === "revoked" || (value.state === "redeemed" && !value.organization_id);

const KEY = "danil.billing.agreement";
type Attempt = { code: string; name: string; key: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function agreementAttempt(code: string, store: Store = sessionStorage): Attempt | null {
  try {
    const value = JSON.parse(store.getItem(KEY) ?? "null") as Partial<Attempt> | null;
    return value?.code === code && typeof value.name === "string" && typeof value.key === "string" ? value as Attempt : null;
  } catch { return null; }
}

/** La misma empresa con el mismo código repite su llave: si la respuesta se perdió, aceptar otra vez no crea otra. */
export function agreementKey(code: string, name: string, store: Store = sessionStorage): string {
  const before = agreementAttempt(code, store);
  if (before?.name === name) return before.key;
  const key = crypto.randomUUID();
  store.setItem(KEY, JSON.stringify({ code, name, key }));
  return key;
}

export const settleAgreement = (store: Store = sessionStorage) => store.removeItem(KEY);
