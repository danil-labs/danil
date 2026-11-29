import { type ReactNode, type ReactPortal, useEffect } from "react";
import { Image, Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../lib/i18n";
import { Icon } from "./Icon";

/**
 * Fullscreen image lightbox shared by chat embeds (`ChatImage`) and composer
 * attachment previews: tap anywhere on the backdrop, press Escape on web, or
 * tap the close button to dismiss.
 */
export function ImageLightbox({
  uri,
  alt,
  visible,
  onClose,
}: {
  uri: string | null;
  alt?: string;
  visible: boolean;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!visible || Platform.OS !== "web" || typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible, onClose]);

  if (!visible || !uri) return null;

  const content = (
    <View
      testID="image-lightbox"
      style={[
        styles.viewer,
        Platform.OS === "web"
          ? ({ position: "fixed", top: 0, right: 0, bottom: 0, left: 0, zIndex: 9999 } as object)
          : null,
      ]}
    >
      <Pressable
        testID="image-lightbox-backdrop"
        accessibilityRole="button"
        accessibilityLabel={t("drawer.close")}
        style={styles.backdrop}
        onPress={onClose}
      >
        <Image
          testID="image-lightbox-img"
          source={{ uri }}
          accessibilityLabel={alt}
          style={styles.full}
          resizeMode="contain"
        />
      </Pressable>
      <Pressable
        testID="image-lightbox-close"
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={t("drawer.close")}
        onPress={onClose}
        style={[styles.close, { top: Math.max(insets.top, 12) + 8 }]}
      >
        <Icon name="x" size={20} color="#ffffff" />
      </Pressable>
    </View>
  );

  if (Platform.OS === "web" && typeof document !== "undefined") {
    const { createPortal } = require("react-dom") as {
      createPortal: (children: ReactNode, container: Element) => ReactPortal;
    };
    return createPortal(content, document.body);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  viewer: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.94)",
    justifyContent: "center",
    alignItems: "center",
  },
  backdrop: {
    width: "100%",
    height: "100%",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  full: {
    width: "100%",
    height: "100%",
  },
  close: {
    position: "absolute",
    right: 16,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
});
