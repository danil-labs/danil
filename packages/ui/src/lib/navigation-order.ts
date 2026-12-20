import { type Accessor, createMemo, createSignal, onCleanup } from "solid-js";
import { escribirPref, leerPref } from "../../../session/src/prefs.ts";

export function createNavigationOrder(key: Accessor<string>) {
  const [revision, setRevision] = createSignal(0);
  const saved = createMemo(() => {
    revision();
    const value = leerPref<unknown>(key(), []);
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  });
  const refresh = (event: Event) => {
    if ((event as CustomEvent<string>).detail === key()) setRevision(n => n + 1);
  };
  const storage = () => setRevision(n => n + 1);
  window.addEventListener("harness:navigation-order", refresh);
  window.addEventListener("storage", storage);
  onCleanup(() => {
    window.removeEventListener("harness:navigation-order", refresh);
    window.removeEventListener("storage", storage);
  });

  return {
    arrange<T extends { id: string }>(items: readonly T[]): T[] {
      const remaining = new Map(items.map(item => [item.id, item]));
      const ordered: T[] = [];
      for (const id of saved()) {
        const item = remaining.get(id);
        if (!item) continue;
        ordered.push(item);
        remaining.delete(id);
      }
      return [...ordered, ...remaining.values()];
    },
    save(ids: string[]) {
      escribirPref(key(), ids);
      window.dispatchEvent(new CustomEvent("harness:navigation-order", { detail: key() }));
    },
  };
}
