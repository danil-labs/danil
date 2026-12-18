import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { t } from "../lib/i18n";
import { reloadApp, watchWebBuild } from "../lib/update";
import { NoticeCard } from "./NoticeStack";
import { useTheme } from "./theme";

/**
 * Un deploy nuevo de la web del teléfono cuando recargar sola borraría algo
 * (`update.ts`). «Para después» solo lo cierra: vuelve con el siguiente
 * deploy o con la siguiente pantalla que ya no exista.
 * @layer molecule — Aviso de una versión nueva de la web del teléfono.
 */
export function UpdateNotice() {
  const theme = useTheme();
  const [shown, setShown] = useState(false);
  useEffect(() => watchWebBuild(() => setShown(true)), []);
  if (!shown) return null;
  return <NoticeCard>
    <Text style={{ color: theme.text, fontWeight: "600" }}>{t("update.title")}</Text>
    <View style={{ flexDirection: "row", gap: 16 }}>
      <Pressable accessibilityRole="button" onPress={reloadApp} style={{ paddingVertical: 8 }}><Text style={{ color: theme.primary, fontWeight: "600" }}>{t("update.reload")}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => setShown(false)} style={{ paddingVertical: 8 }}><Text style={{ color: theme.textMuted }}>{t("update.later")}</Text></Pressable>
    </View>
  </NoticeCard>;
}
