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

/** Texto e íconos sobre un color saturado fijo (cuadro de ícono, contador sobre `merged`, avatar) o sobre una foto o un video: blanco en los dos temas. */
export const ON_COLOR = THEMES.light.onPrimary;

/** El color de las sombras nativas (`shadowColor`); la opacidad va en cada sombra. */
export const SHADOW_COLOR = "#000";

/** Los visores de imagen, video y archivo: no cambian con el tema porque el contenido manda. */
export const MEDIA = {
  /** El fondo detrás de una foto o un video abiertos. */
  backdrop: "rgba(0,0,0,0.94)",
  /** El fondo de un video o de un archivo oscuro. */
  black: "#000",
  /** Un botón translúcido sobre `backdrop`. */
  control: "rgba(255,255,255,0.18)",
  /** La pista de una barra de progreso sobre cualquier fondo. */
  track: "rgba(128,128,128,.3)",
  /** El indicador de carga sobre `black`. */
  spinner: "#ddd",
} as const;

/**
 * Los colores de los cuadros de ícono (`IconTile`) de las filas de Ajustes y Personalizar: una paleta
 * cerrada, como los íconos de Ajustes del sistema. Los que coinciden con un token salen del tema.
 */
export const ICON_TILE = {
  violet: THEMES.light.merged,
  amber: THEMES.light.approving,
  pink: "#ec4899",
  green: "#10b981",
  sky: "#0ea5e9",
  blue: "#2563eb",
  purple: "#7c3aed",
  lavender: "#8b5cf6",
  slate: "#94a3b8",
  steel: "#64748b",
  ink: "#334155",
  github: "#24292f",
} as const;

/** El fondo de una tarjeta de lista (tarea, proyecto) en reposo, elegida y pulsada: un velo del texto sobre el fondo. */
export function cardFill(theme: Theme, state: "base" | "active" | "pressed"): string {
  const alpha = { base: [0.055, 0.038], active: [0.11, 0.075], pressed: [0.09, 0.065] }[state];
  return theme.dark ? `rgba(255,255,255,${alpha[0]})` : `rgba(15,23,42,${alpha[1]})`;
}

/** The desktop's default themes, Violeta and Grafito: the one chosen in the profile, or the system's. */
export function useTheme(): Theme {
  const system = useColorScheme();
  const choice = useThemeChoice();
  return (choice === "system" ? system === "dark" : choice === "dark") ? DARK : LIGHT;
}
