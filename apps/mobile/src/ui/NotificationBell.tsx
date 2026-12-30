import { router } from "expo-router";
import { View } from "react-native";
import { t } from "../lib/i18n";
import { useNotices } from "../lib/notices";
import { Dot } from "./components";
import { Icon } from "./Icon";
import { Tap } from "./list";
import { useTheme } from "./theme";

/** @layer molecule — La campana de Inicio: abre lo que espera a la persona, con un punto si hay algo. */
export function NotificationBell() {
  const theme = useTheme();
  const { list } = useNotices();
  if (!list) return null;
  return (
    <Tap testID="notification-bell" accessibilityRole="button" accessibilityLabel={list.total ? t("notices.label", { count: String(list.total) }) : t("tabs.notifications")} onPress={() => router.push("/notifications")} hitSlop={6} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
      <Icon name="bell" size={22} color={theme.text} />
      {list.total ? <View style={{ position: "absolute", top: 9, right: 9 }}><Dot color={theme.error} /></View> : null}
    </Tap>
  );
}
