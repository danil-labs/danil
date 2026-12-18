import {
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  projectColorTint,
  RADIUS,
} from "@danil/design";
import { Image, StyleSheet, View } from "react-native";
import { Icon } from "./Icon";

/**
 * Renders a Workspace Project's icon badge on mobile web: either its uploaded
 * 96x96 square image or its chosen Lucide icon tinted with its hex color.
 * @layer atom — Insignia de un proyecto: su imagen o su icono teñido.
 */
export function ProjectBadge({
  icon,
  color,
  iconImage,
  size = 24,
  radius,
  bare = false,
  testID,
}: {
  icon?: string | null;
  color?: string | null;
  iconImage?: string | null;
  size?: number;
  radius?: number;
  bare?: boolean;
  testID?: string;
}) {
  const resolvedColor = normalizeProjectColor(color);
  const resolvedIcon = normalizeProjectIcon(icon);
  const resolvedImage = normalizeProjectIconImage(iconImage);

  if (bare) {
    const imageRadius = radius ?? RADIUS.sm;
    return (
      <View testID={testID} style={[styles.bare, { width: size, height: size }]}>
        {resolvedImage ? (
          <Image
            source={{ uri: resolvedImage }}
            style={{ width: size, height: size, borderRadius: imageRadius }}
            resizeMode="cover"
          />
        ) : (
          <Icon name={resolvedIcon} size={size} color={resolvedColor} />
        )}
      </View>
    );
  }

  const borderRadius = radius ?? Math.max(6, Math.round(size * 0.28));
  const glyphSize = Math.max(12, Math.round(size * 0.56));

  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        {
          width: size,
          height: size,
          borderRadius,
          backgroundColor: resolvedImage ? "transparent" : projectColorTint(resolvedColor, "24"),
        },
      ]}
    >
      {resolvedImage ? (
        <Image
          source={{ uri: resolvedImage }}
          style={{ width: size, height: size, borderRadius }}
          resizeMode="cover"
        />
      ) : (
        <Icon name={resolvedIcon} size={glyphSize} color={resolvedColor} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bare: {
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
});
