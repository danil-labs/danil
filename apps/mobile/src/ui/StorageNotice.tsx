import { type WordKey, storageNotice, worstStorage } from "@terminus/design";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMachines } from "../lib/machines";
import { lang, t, w } from "../lib/i18n";
import { byteSize, readStorageLevels, storageAlerts, watchStorage } from "../lib/storage";
import { useTheme } from "./theme";

/** Cada minuto, como el punto del panel «Máquinas» de la ventana. */
const EVERY_MS = 60_000;

/** El nivel de disco de cada máquina, al día con la última lectura. */
export function useStorageAlerts() {
  return useSyncExternalStore(watchStorage, storageAlerts, storageAlerts);
}

/**
 * «Tu máquina se está quedando sin espacio» (`storage.level`, plan «disco lleno»
 * E4): el peor nivel entre las máquinas encendidas, con la forma de los otros
 * avisos. `warn` se cierra hasta que cambie el nivel; `critical` y `full` se
 * quedan. Sin el campo (un motor anterior) no se pinta nada y nada se enciende.
 */
export function StorageNotice() {
  const { hosts, hostOf, tick } = useMachines();
  const alerts = useStorageAlerts();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [closed, setClosed] = useState<readonly string[]>([]);
  useEffect(() => {
    const read = () => void readStorageLevels(hosts);
    read();
    const activity = AppState.addEventListener("change", (state) => { if (state === "active") read(); });
    const timer = setInterval(() => { if (AppState.currentState === "active") read(); }, EVERY_MS);
    return () => { activity.remove(); clearInterval(timer); };
  }, [hosts, tick]);

  const worst = worstStorage(hosts.filter((h) => h.power() === "on").map((h) => ({ id: h.id, alert: alerts[h.id] })));
  const notice = worst && storageNotice(worst.alert);
  if (!worst || !notice || closed.includes(`${worst.id}:${notice.level}`)) return null;
  const text = w(notice.key as WordKey, notice.usage ? { used: byteSize(notice.usage.used, lang), quota: byteSize(notice.usage.quota, lang) } : {});
  return <View testID="storage-notice" accessibilityLiveRegion="polite" accessibilityRole={notice.level === "warn" ? undefined : "alert"} style={{ position: "absolute", top: insets.top + 56, left: 16, right: 16, backgroundColor: theme.surface, borderColor: notice.level === "warn" ? theme.border : theme.error, borderWidth: 1, borderRadius: 10, padding: 14, gap: 8 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text style={{ flex: 1, color: theme.text, fontWeight: "600" }}>{text}</Text>
      {notice.dismissible ? <Pressable accessibilityRole="button" accessibilityLabel={t("activity.dismiss")} onPress={() => setClosed((c) => [...c, `${worst.id}:${notice.level}`])} hitSlop={10}><Text style={{ color: theme.textMuted, fontSize: 20 }}>×</Text></Pressable> : null}
    </View>
    <Text style={{ color: theme.textMuted }}>{hostOf(worst.id)?.label ?? worst.id}</Text>
  </View>;
}
