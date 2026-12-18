import { THEMES, type ThemeTokens } from "@danil/design";
import { useColorScheme } from "react-native";
import { useThemeChoice } from "../lib/appearance";

export type Theme = ThemeTokens & { dark: boolean };

const LIGHT: Theme = { ...THEMES.light, dark: false };
const DARK: Theme = { ...THEMES.dark, dark: true };

/** El velo bajo todo lo que se pone delante de la pantalla (hojas, menús, avisos): uno solo para que se vean igual. */
export const SCRIM = "rgba(0,0,0,0.35)";

/**
 * Radio completo: píldoras y círculos. `RADIUS` (compartido con el escritorio, `--radius-*`) solo tiene
 * `sm`/`md`/`lg`; el escritorio dibuja lo redondo con `rounded-full`. Fuera de esto, todo radio es `RADIUS.*`.
 */
export const RADIUS_FULL = 999;

/**
 * El tamaño de letra de un campo de texto. iOS Safari amplía la página al enfocar un campo de menos de
 * 16 px, y la escala `TEXT` llega a 15: los campos usan esto y el resto del texto, `TEXT.*`.
 */
export const TEXT_INPUT = 16;

/** The desktop's default themes, Violeta and Grafito: the one chosen in the profile, or the system's. */
export function useTheme(): Theme {
  const system = useColorScheme();
  const choice = useThemeChoice();
  return (choice === "system" ? system === "dark" : choice === "dark") ? DARK : LIGHT;
}
