import { router } from "expo-router";
import { Linking, Platform } from "react-native";
import { messagingUrl } from "./messagingFrame";

// Expo solo inyecta `process.env.EXPO_PUBLIC_*` escritos literalmente.
const MESSAGING_URL = messagingUrl({ EXPO_PUBLIC_DANIL_MESSAGING_URL: process.env.EXPO_PUBLIC_DANIL_MESSAGING_URL });

/**
 * Mensajería, Agentes de atención, Campañas, Canales, Inventario y Conectores viven en Mensajería:
 * en la web del teléfono se abre dentro de la app (`/chats`); en iOS y Android, en el navegador.
 */
export function openMessaging(): void {
  if (Platform.OS === "web") {
    router.push("/chats" as never);
    return;
  }
  void Linking.openURL(MESSAGING_URL);
}
