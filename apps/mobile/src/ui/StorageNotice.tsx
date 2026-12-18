import { type StorageLevel, keepDismissed, storageNotice, worstStorage } from "@danil/design";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useMachines } from "../lib/machines";
import { lang, t } from "../lib/i18n";
import { readStorageLevels, storageAlerts, storageText, watchStorage } from "../lib/storage";
import { NoticeCard } from "./NoticeStack";
import { useTheme } from "./theme";

/** Cada minuto, como el punto del panel «Máquinas» de la ventana. */
const EVERY_MS = 60_000;

/** El nivel de disco de cada máquina, al día con la última lectura. */
export function useStorageAlerts() {
  return useSyncExternalStore(watchStorage, storageAlerts, storageAlerts);
}

/**
 * Lee el nivel de disco (`storage_status`, plan «disco lleno» E4) de las máquinas
 * encendidas y, con `warn`, pinta la tarjeta de la pila con «×»: se cierra y
 * vuelve si la máquina cambia de nivel y regresa a `warn`. `critical` y `full`
 * no van aquí: no se cierran y taparían la pantalla; los dicen el inicio y la
 * tarea en su flujo (`storageNote`). Sin el campo no se pinta nada y nada se enciende.
 * @layer molecule — Aviso de disco casi lleno en la pila de arriba.
 */
export function StorageNotice() {
  const { hosts, hostOf, tick } = useMachines();
  const alerts = useStorageAlerts();
  const theme = useTheme();
  const [closed, setClosed] = useState<Readonly<Record<string, StorageLevel>>>({});
  useEffect(() => {
    const read = () => void readStorageLevels(hosts);
    read();
    const activity = AppState.addEventListener("change", (state) => { if (state === "active") read(); });
    const timer = setInterval(() => { if (AppState.currentState === "active") read(); }, EVERY_MS);
    return () => { activity.remove(); clearInterval(timer); };
  }, [hosts, tick]);
  useEffect(() => setClosed((c) => keepDismissed(c, alerts)), [alerts]);

  const worst = worstStorage(hosts.filter((h) => h.power() === "on").map((h) => ({ id: h.id, alert: alerts[h.id] })));
  const notice = worst && storageNotice(worst.alert);
  if (!worst || notice?.level !== "warn" || closed[worst.id] === "warn") return null;
  return <NoticeCard testID="storage-notice">
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text style={{ flex: 1, color: theme.text, fontWeight: "600" }}>{storageText(notice, lang)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={t("activity.dismiss")} onPress={() => setClosed((c) => ({ ...c, [worst.id]: "warn" }))} hitSlop={10}><Text style={{ color: theme.textMuted, fontSize: 20 }}>×</Text></Pressable>
    </View>
    <Text style={{ color: theme.textMuted }}>{hostOf(worst.id)?.label ?? worst.id}</Text>
  </NoticeCard>;
}
