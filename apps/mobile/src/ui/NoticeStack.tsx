import { RADIUS } from "@danil/design";
import type { ReactNode } from "react";
import { View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "./theme";

/**
 * Los avisos de arriba (actividad, disco y versión), uno debajo del otro y nunca
 * encimados. Lo que no es suyo sigue recibiendo los toques (`box-none`).
 * @layer molecule — Pila de avisos de arriba, uno debajo del otro.
 */
export function NoticeStack({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + 56, left: 16, right: 16, gap: 8 }}>{children}</View>;
}

/**
 * La tarjeta de un aviso: los de la pila y el de Danil Credits encima del cuadro de escribir; `alert` lleva el borde de error.
 * @layer molecule — Tarjeta de un aviso, en la pila de arriba o encima del cuadro de escribir.
 */
export function NoticeCard({ alert, style, ...rest }: ViewProps & { alert?: boolean }) {
  const theme = useTheme();
  return <View accessibilityLiveRegion="polite" {...rest} style={[{ backgroundColor: theme.surface, borderColor: alert ? theme.error : theme.border, borderWidth: 1, borderRadius: RADIUS.lg, padding: 14, gap: 8 }, style]} />;
}
