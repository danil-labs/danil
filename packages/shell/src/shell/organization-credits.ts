import { type GroupAccount, type GroupSend, readGroupBalance } from "../../../session/src/group-account.ts";

/**
 * El tooltip nunca reutiliza un saldo de otro contexto u organización. La lectura de red es la compartida de la
 * ventana (`send` → `creditsBalanceReads` en la web); aquí solo se recuerda un saldo bueno: un `null` (fallo, sin eco
 * u otra organización) se suelta al llegar, y el siguiente que lo pida vuelve a leer.
 */
export function organizationCredits() {
  const pending = new Map<string, { org: string; amount: Promise<number | null> }>();
  return {
    clear: () => pending.clear(),
    read(group: GroupAccount, send: GroupSend) {
      const old = pending.get(group.context);
      if (old?.org === group.org) return old.amount;
      const amount = readGroupBalance(send, group);
      const entry = { org: group.org, amount };
      pending.set(group.context, entry);
      void amount.then((value) => { if (value === null && pending.get(group.context) === entry) pending.delete(group.context); });
      return amount;
    },
  };
}
