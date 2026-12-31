import { Linking, Platform } from "react-native";

/** Abre una ruta de `/billing`: en la web del teléfono, en la misma página; en la app, en el navegador. */
export function openBilling(query: Record<string, string>) {
  const path = `/billing?${new URLSearchParams(query)}`;
  if (Platform.OS === "web") window.location.assign(path);
  else void Linking.openURL(`https://app.danil.ai${path}`).catch(() => undefined);
}
