import { useEffect } from "react";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { Icon } from "../Icon";

const TIMING = { duration: 160, easing: Easing.out(Easing.cubic) };

/**
 * Chevron que gira con suavidad al abrir o plegar, equivalente al `transition-transform rotate-90` web.
 * @layer atom — Chevron que gira al abrir o plegar.
 */
export function AnimatedChevron({ open, size = 12, color }: { open: boolean; size?: number; color: string }) {
  const rotation = useSharedValue(open ? 90 : 0);

  useEffect(() => {
    rotation.value = withTiming(open ? 90 : 0, TIMING);
  }, [open, rotation]);

  const style = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  return (
    <Animated.View style={style}>
      <Icon name="chevron-right" size={size} color={color} />
    </Animated.View>
  );
}
