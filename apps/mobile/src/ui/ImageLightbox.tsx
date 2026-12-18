import { type ComponentRef, type ReactNode, type ReactPortal, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { TEXT } from "@danil/design";
import { bytesOfDataUrl, imageFileName } from "../lib/files";
import { CAN_SAVE, saveFile } from "./files/share";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../lib/i18n";
import { Icon } from "./Icon";
import { RADIUS_FULL } from "./theme";

/**
 * Fullscreen image lightbox shared by chat embeds (`ChatImage`) and composer
 * attachment previews:
 * - With `download`, a Download button saves a `data:` image (share sheet on
 *   native, share or blob download on web); a failure is said under it.
 * - On web, portals directly into `document.body` above all headers/composers,
 *   marks background siblings `inert` + `aria-hidden`, traps keyboard focus inside
 *   the dialog, closes on Escape / backdrop tap / close button, and restores prior focus.
 * @layer organism — Visor de imagen a pantalla completa con descarga opcional.
 */
export function ImageLightbox({
  uri,
  alt,
  visible,
  onClose,
  download,
}: {
  uri: string | null;
  alt?: string;
  visible: boolean;
  onClose: () => void;
  /** Ofrece «Descargar»; `name` es el nombre del archivo si se sabe. */
  download?: { name?: string };
}) {
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    if (!visible) setSaveFailed(false);
  }, [visible]);
  // La imagen ya está entera en su `data:`; se decodifica al pulsar, no en cada pintura.
  const canSave = !!download && CAN_SAVE && !!uri && /^data:/i.test(uri);
  async function save() {
    if (!canSave || saving || !uri) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      const file = bytesOfDataUrl(uri);
      if (!file) throw new Error("not_data_url");
      await saveFile(download?.name || imageFileName(alt, file.mime, t("chat.image.title")), file.bytes, file.mime);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }
  const dialogRef = useRef<ComponentRef<typeof View>>(null);
  const closeRef = useRef<ComponentRef<typeof Pressable>>(null);

  useEffect(() => {
    if (!visible || !uri || Platform.OS !== "web" || typeof document === "undefined" || typeof window === "undefined") {
      return;
    }

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialogNode = dialogRef.current as unknown as HTMLElement | null;
    const savedSiblings: { el: HTMLElement; inert: boolean; ariaHidden: string | null }[] = [];

    for (const child of Array.from(document.body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (dialogNode && (child === dialogNode || child.contains(dialogNode))) continue;
      savedSiblings.push({
        el: child,
        inert: child.inert,
        ariaHidden: child.getAttribute("aria-hidden"),
      });
      child.inert = true;
      child.setAttribute("aria-hidden", "true");
    }

    const closeNode = closeRef.current as unknown as HTMLElement | null;
    if (closeNode?.focus) closeNode.focus();
    else if (dialogNode?.focus) dialogNode.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        const container = dialogRef.current as unknown as HTMLElement | null;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]',
          ),
        ).filter((el) => !el.hasAttribute("disabled") && el.tabIndex >= 0);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const current = document.activeElement as HTMLElement | null;
        const idx = current ? focusables.indexOf(current) : -1;
        const nextIdx = event.shiftKey
          ? idx <= 0
            ? focusables.length - 1
            : idx - 1
          : idx < 0 || idx >= focusables.length - 1
            ? 0
            : idx + 1;
        event.preventDefault();
        focusables[nextIdx]?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      for (const saved of savedSiblings) {
        saved.el.inert = saved.inert;
        if (saved.ariaHidden === null) saved.el.removeAttribute("aria-hidden");
        else saved.el.setAttribute("aria-hidden", saved.ariaHidden);
      }
      if (previousFocus && document.contains(previousFocus)) {
        previousFocus.focus();
      }
    };
  }, [visible, uri, onClose]);

  if (!visible || !uri) return null;

  const content = (
    <View
      ref={dialogRef}
      testID="image-lightbox"
      {...(Platform.OS === "web" ? ({ role: "dialog", "aria-modal": true, tabIndex: -1 } as object) : {})}
      style={[
        styles.viewer,
        Platform.OS === "web"
          ? ({ position: "fixed", top: 0, right: 0, bottom: 0, left: 0, zIndex: 9999, outlineStyle: "none" } as object)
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
      {canSave ? (
        <Pressable
          testID="image-lightbox-download"
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t("chat.image.save_label")}
          accessibilityState={{ busy: saving, disabled: saving }}
          disabled={saving}
          onPress={() => void save()}
          style={[styles.download, { top: Math.max(insets.top, 12) + 8 }]}
        >
          {saving ? <ActivityIndicator size="small" color="#ffffff" /> : <Icon name="download" size={17} color="#ffffff" />}
          <Text style={styles.downloadLabel}>{t("chat.image.save")}</Text>
        </Pressable>
      ) : null}
      {saveFailed ? (
        <Text style={[styles.error, { bottom: Math.max(insets.bottom, 12) + 16 }]} accessibilityLiveRegion="polite">
          {t("chat.image.save_failed")}
        </Text>
      ) : null}
      <Pressable
        ref={closeRef}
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
  // Blanco sobre el velo negro del visor, igual en los dos temas (más de 15:1).
  download: {
    position: "absolute",
    right: 64,
    height: 38,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: RADIUS_FULL,
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  downloadLabel: { color: "#ffffff", fontSize: TEXT.label, fontWeight: "600" },
  error: { position: "absolute", left: 16, right: 16, textAlign: "center", color: "#ffffff", fontSize: TEXT.label },
  close: {
    position: "absolute",
    right: 16,
    width: 38,
    height: 38,
    borderRadius: RADIUS_FULL,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
});
