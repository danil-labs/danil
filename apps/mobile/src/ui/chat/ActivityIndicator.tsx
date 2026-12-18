import "@danil/chat/activity-indicator.css";
import {
  ACTIVITY_MOTIONS,
  THINKING_VERBS,
  createActivityMotionCycle,
  reasoningHeadline as sharedReasoningHeadline,
  type ActivityMotion,
} from "@danil/chat";
import { TEXT } from "@danil/design";
import { type CSSProperties, useEffect, useId, useMemo, useState } from "react";
import { type StyleProp, StyleSheet, type TextStyle } from "react-native";
import { t } from "../../lib/i18n";
import { useTheme } from "../theme";

const PARTICLES = Array.from({ length: 13 }, (_, index) => index);
const THINKING_CYCLE_MS = 6000;
type CssVarsStyle = CSSProperties & { [key: `--${string}`]: string };

/**
 * Extracts a short single-line headline from live reasoning text (matching desktop's
 * live reasoning summary header, e.g. stripping markdown heading/bold markers).
 */
export function reasoningHeadline(text: string): string | null {
  return sharedReasoningHeadline([{ text }], { latest: true, allowSentence: true });
}

function useMotionPreference(enabled: boolean): boolean {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (!enabled || typeof document === "undefined" || typeof window === "undefined") {
      setAllowed(false);
      return;
    }
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const refresh = () => setAllowed(!document.hidden && !media.matches);
    document.addEventListener("visibilitychange", refresh);
    media.addEventListener("change", refresh);
    refresh();
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      media.removeEventListener("change", refresh);
    };
  }, [enabled]);

  return allowed;
}

/**
 * Web implementation using the exact same LDRS v1.1.9 CSS loaders (`quantum`,
 * `trio`, `leapfrog`, `jellyTriangle`) and shuffle cycle as Solid desktop.
 * @layer atom — Puntos animados de actividad del agente.
 */
export function ActivityDots({
  active = true,
  paused = false,
  size = 14,
  color,
}: {
  active?: boolean;
  paused?: boolean;
  size?: number;
  color?: string;
}) {
  const theme = useTheme();
  const cycle = useMemo(() => createActivityMotionCycle(), []);
  const [motion, setMotion] = useState<ActivityMotion>(cycle.initial);
  const [mounted, setMounted] = useState(active);
  const jellyId = `activity-jelly-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const preference = useMotionPreference(mounted);

  const mode = !active ? "finished" : paused ? "paused" : "running";
  const isPaused = mode !== "running" || !preference;

  useEffect(() => {
    if (mode !== "finished") {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const exit = setTimeout(() => setMounted(false), 250);
    return () => clearTimeout(exit);
  }, [mode, mounted]);

  useEffect(() => {
    if (!mounted || isPaused) return;
    const change = setTimeout(() => setMotion(cycle.next()), 6000 + Math.random() * 2000);
    return () => clearTimeout(change);
  }, [mounted, isPaused, motion, cycle]);

  if (!mounted && !active) return null;

  const scale = size !== 14 ? size / 14 : 1;
  const themeVars: CssVarsStyle = {
    "--color-neutral-500": theme.textMuted,
    "--color-neutral-900": theme.text,
    "--color-neutral-950": color ?? theme.text,
    "--color-surface": theme.surface,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  };

  return (
    <span data-theme={theme.dark ? "dark" : "light"} style={themeVars}>
      <span
        className={`activity-dots-slot${mode !== "running" ? " activity-dots-exited" : ""}`}
        aria-hidden="true"
        data-activity-slot=""
        style={scale !== 1 ? { width: Math.round(24 * scale) } : undefined}
      >
        {mounted ? (
          <span
            className={`activity-motion${isPaused ? " activity-motion-paused" : ""}`}
            data-activity-dots=""
            style={{
              height: Math.max(20, Math.round(22 * scale)),
              ...(color ? { color } : null),
              ...(scale !== 1 ? { transform: `scale(${scale})`, transformOrigin: "center" } : null),
            }}
          >
            {ACTIVITY_MOTIONS.map((name) => (
              <span
                key={name}
                className={`activity-motion-layer${motion === name ? " activity-motion-selected" : ""}`}
                data-activity-variant={name}
              >
                <span className={`activity-loader-${name}`}>
                  {name === "quantum" ? (
                    <span className="container">
                      {PARTICLES.map((particle) => (
                        <span key={particle} className="particle" />
                      ))}
                    </span>
                  ) : name === "jellyTriangle" ? (
                    <span className="container">
                      <svg
                        className="svg"
                        viewBox="0 0 12.25 12.25"
                        width="12.25"
                        height="12.25"
                        style={{ filter: `url(#${jellyId})` }}
                      >
                        <circle className="dot" />
                        <circle className="dot" />
                        <circle className="dot" />
                        <circle className="traveler" />
                        <defs>
                          <filter id={jellyId}>
                            <feGaussianBlur in="SourceGraphic" stdDeviation="1.361111" result="blur" />
                            <feColorMatrix
                              in="blur"
                              type="matrix"
                              values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 18 -7"
                              result="ooze"
                            />
                            <feBlend in="SourceGraphic" in2="ooze" />
                          </filter>
                        </defs>
                      </svg>
                    </span>
                  ) : (
                    <span className="container">
                      <span className="dot" />
                      <span className="dot" />
                      <span className="dot" />
                    </span>
                  )}
                </span>
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </span>
  );
}

/**
 * Web `ActivityCaption` using desktop's exact CSS gradient shimmer (`activity-caption-running`)
 * and shared localized thinking verbs (`THINKING_VERBS` from `@danil/chat`).
 * @layer atom — Rótulo animado de lo que el agente está haciendo.
 */
export function ActivityCaption({
  active,
  text,
  thinking = false,
  numberOfLines = 1,
  style,
}: {
  active: boolean;
  text?: string;
  thinking?: boolean;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}) {
  const theme = useTheme();
  const preference = useMotionPreference(active);
  const [slot, setSlot] = useState(() => Math.floor(Date.now() / THINKING_CYCLE_MS) % THINKING_VERBS.length);

  useEffect(() => {
    if (!active || !thinking) return;
    const sync = () => setSlot(Math.floor(Date.now() / THINKING_CYCLE_MS) % THINKING_VERBS.length);
    sync();
    const timer = setInterval(sync, 1000);
    return () => clearInterval(timer);
  }, [active, thinking]);

  const label = active && thinking ? `${t(`chat.turn.verb.${THINKING_VERBS[slot]}`)}…` : (text ?? "");
  const flat = StyleSheet.flatten(style) ?? {};
  const runningShimmer = active && preference;

  const captionStyle: CssVarsStyle = {
    "--color-neutral-500": theme.textMuted,
    "--color-neutral-900": theme.text,
    "--color-neutral-950": theme.text,
    fontSize: typeof flat.fontSize === "number" ? `${flat.fontSize}px` : `${TEXT.ui}px`,
    lineHeight: typeof flat.lineHeight === "number" ? `${flat.lineHeight}px` : "19px",
    fontWeight: flat.fontWeight ?? "500",
    fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    textAlign: flat.textAlign && flat.textAlign !== "auto" ? flat.textAlign : "left",
    direction: "ltr",
    minWidth: 0,
    flexShrink: 1,
    ...(numberOfLines === 1
      ? { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }
      : {
          display: "-webkit-box",
          WebkitLineClamp: numberOfLines,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
        }),
    ...(runningShimmer ? null : { color: typeof flat.color === "string" ? flat.color : theme.textMuted }),
  };

  return (
    <span
      data-theme={theme.dark ? "dark" : "light"}
      data-activity-label=""
      className={`activity-caption${runningShimmer ? " activity-caption-running" : ""}`}
      style={captionStyle}
    >
      {label}
    </span>
  );
}
