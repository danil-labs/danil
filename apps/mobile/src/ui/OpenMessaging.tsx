import { RADIUS, TEXT } from "@danil/design";
import { Text, View } from "react-native";
import { t } from "../lib/i18n";
import { openMessaging } from "../lib/openMessaging";
import { Tap } from "./list";
import { useTheme } from "./theme";

/**
 * El paso siguiente de una sección que vive en Mensajería: una frase y el botón que la abre.
 * @layer molecule — Frase y botón que abren una sección de Mensajería.
 */
export function OpenMessaging({ hint, testID }: { hint: string; testID?: string }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: theme.textMuted, fontSize: TEXT.ui, lineHeight: 20 }}>{hint}</Text>
      <Tap
        testID={testID ?? "open-messaging"}
        accessibilityRole="button"
        onPress={openMessaging}
        style={{ alignSelf: "flex-start", paddingHorizontal: 16, paddingVertical: 12, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
      >
        <Text style={{ color: theme.primary, fontSize: TEXT.ui, fontWeight: "600" }}>{t("chats.open")}</Text>
      </Tap>
    </View>
  );
}
