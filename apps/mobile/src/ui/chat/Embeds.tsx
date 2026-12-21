import { RADIUS, TEXT } from "@danil/design";
import { envolver } from "@danil/chat";
import type { FilePreview } from "@danil/protocol";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { previewFile, readVisual } from "../../lib/engine";
import { routeTaskFolder } from "../../lib/files";
import { t } from "../../lib/i18n";
import { Icon } from "../Icon";
import { ImageLightbox } from "../ImageLightbox";
import { MEDIA, useTheme } from "../theme";
import { router } from "expo-router";
import { useChatScope } from "./scope";
import { visualThemeOf } from "./visualTheme";
import { WebFrame } from "./WebFrame";

/** Lo que se lee de la máquina una vez por mensaje montado; `null` mientras llega. */
function useLoad<T>(key: string | null, load: () => Promise<T>): { value: T | null; failed: boolean } {
  const [state, setState] = useState<{ key: string | null; value: T | null; failed: boolean }>({ key: null, value: null, failed: false });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    load().then(
      (value) => alive && setState({ key, value, failed: false }),
      () => alive && setState({ key, value: null, failed: true }),
    );
    return () => {
      alive = false;
    };
  }, [key]);
  return state.key === key ? state : { value: null, failed: false };
}

function Muted({ children }: { children: string }) {
  const theme = useTheme();
  return <Text style={{ color: theme.textMuted, fontSize: TEXT.ui }}>{children}</Text>;
}

/**
 * `::terminus-visual{…}`: el HTML del agente, aislado y a su alto, con el tema
 * del teléfono. Mientras carga es una tarjeta (título y loader) que no se mueve
 * hasta que el marco, pintado detrás, ya midió su alto; entonces aparece con
 * sus botones. Cerrarlo vuelve a la tarjeta, y tocarla lo carga otra vez.
 * @layer organism — Visualización HTML del agente, aislada y a su alto.
 */
export function ChatVisual({ file, title }: { file: string; title: string }) {
  const scope = useChatScope();
  const theme = useTheme();
  const dark = useTheme().dark;
  const [opened, setOpened] = useState(true);
  const [painted, setPainted] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const key = scope && opened ? `${scope.hostId}/${scope.session}/${file}` : null;
  const { value, failed } = useLoad(key, () => readVisual(scope!.host, scope!.workspace, scope!.folder, scope!.session, file));
  const html = useMemo(() => (value ? envolver(value, { inline: { font: "", theme: visualThemeOf(theme, dark) } }) : null), [value, theme, dark]);
  const name = title || t("chat.visual.title");
  const close = () => {
    setExpanded(false);
    setPainted(false);
    setOpened(false);
  };
  if (failed) {
    return (
      <View style={styles.block}>
        <Text style={[styles.caption, { color: theme.textMuted }]}>{name}</Text>
        <Muted>{t("chat.visual.failed")}</Muted>
      </View>
    );
  }
  const card = !opened || !painted;
  return (
    <View style={styles.block}>
      {card ? (
        <Pressable
          onPress={() => setOpened(true)}
          disabled={opened}
          accessibilityRole="button"
          accessibilityState={{ busy: opened }}
          accessibilityLabel={opened ? t("chat.visual.loading") : t("chat.visual.load")}
          style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ color: theme.text, fontWeight: "600" }}>
              {name}
            </Text>
            {opened ? null : <Text style={{ color: theme.textMuted, fontSize: TEXT.label }}>{t("chat.visual.load")}</Text>}
          </View>
          {opened ? <ActivityIndicator size="small" color={theme.textMuted} /> : <Icon name="maximize-2" size={16} color={theme.textMuted} />}
        </Pressable>
      ) : (
        <View style={styles.visualTop}>
          <Text numberOfLines={1} style={[styles.caption, { color: theme.textMuted, flex: 1 }]}>
            {name}
          </Text>
          <Pressable hitSlop={8} onPress={() => setExpanded(true)} accessibilityRole="button" accessibilityLabel={t("chat.visual.expand")} style={styles.tool}>
            <Icon name="maximize-2" size={16} color={theme.textMuted} />
          </Pressable>
          <Pressable hitSlop={8} onPress={close} accessibilityRole="button" accessibilityLabel={t("chat.visual.unload")} style={styles.tool}>
            <Icon name="x" size={16} color={theme.textMuted} />
          </Pressable>
        </View>
      )}
      {opened && html ? (
        // Se pinta detrás de la tarjeta y se destapa ya a su alto.
        <View style={painted ? null : styles.hidden} pointerEvents={painted ? "auto" : "none"}>
          <WebFrame html={html} minHeight={120} inset={8} onReady={() => setPainted(true)} />
        </View>
      ) : null}
      <Modal visible={expanded && !!html} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => setExpanded(false)}>
        <View style={[styles.sheet, { backgroundColor: theme.bg }]}>
          <View style={styles.sheetTop}>
            <Text numberOfLines={1} style={{ color: theme.text, fontWeight: "700", flex: 1 }}>
              {name}
            </Text>
            <Pressable hitSlop={10} onPress={() => setExpanded(false)} accessibilityRole="button" accessibilityLabel={t("chat.visual.collapse")}>
              <Icon name="minimize-2" size={20} color={theme.text} />
            </Pressable>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 24 }}>
            {html ? <WebFrame html={html} minHeight={120} inset={8} /> : null}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

/**
 * Una imagen que ya viene en el mensaje (`data:image/…`) o que se leyó de la máquina; tocarla la agranda con «Descargar».
 * @layer molecule — Imagen de un mensaje que se agranda al tocarla.
 */
export function ChatImage({ uri, alt, name }: { uri: string; alt?: string; name?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={alt} style={styles.thumbnail}>
        <Image source={{ uri }} style={styles.image} resizeMode="cover" />
      </Pressable>
      <ImageLightbox uri={uri} alt={alt} visible={open} onClose={() => setOpen(false)} download={{ name }} />
    </>
  );
}

// Las que `Image` dibuja; un SVG va como archivo.
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|avif|heic)$/i;

/**
 * `![x](/ruta/en/la/máquina)`: una imagen se pinta; un PDF, HTML u otro archivo
 * es una tarjeta que abre el visor (`/file`), y «‹» vuelve al chat.
 * @layer molecule — Archivo de la máquina nombrado en un mensaje: imagen o tarjeta que abre el visor.
 */
export function LocalFile({ path, alt }: { path: string; alt?: string }) {
  const scope = useChatScope();
  const theme = useTheme();
  const isImage = IMAGE_EXT.test(path);
  const key = scope && isImage ? `${scope.hostId}/${path}` : null;
  const { value, failed } = useLoad<FilePreview>(key, () => previewFile(scope!.host, scope!.workspace, path, scope!));
  if (isImage) {
    if (value?.data_url) return <ChatImage uri={value.data_url} alt={alt} name={path.split("/").pop()} />;
    if (failed || !scope) return <Muted>{alt || path}</Muted>;
    return <ActivityIndicator style={styles.loading} />;
  }
  const name = path.split("/").pop() ?? path;
  const open = () =>
    scope && router.push({ pathname: "/file", params: { host: scope.hostId, workspace: scope.workspace, folder: routeTaskFolder(scope.folder), id: scope.session, path, from: "chat" } });
  return (
    <Pressable onPress={open} disabled={!scope} style={[styles.card, { borderColor: theme.border, backgroundColor: theme.surface }]} accessibilityRole="button">
      <Icon name="file" size={18} color={theme.textMuted} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ color: theme.text, fontWeight: "600" }}>
          {alt && alt !== name ? alt : name}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: TEXT.label }}>
          {path}
        </Text>
      </View>
      <Icon name="chevron-right" size={16} color={theme.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { alignSelf: "stretch", marginVertical: 4, gap: 4 },
  caption: { fontSize: TEXT.label, fontWeight: "600" },
  loading: { alignSelf: "flex-start", marginVertical: 8 },
  thumbnail: { width: 140, height: 140, alignSelf: "flex-start", marginVertical: 4 },
  image: { width: "100%", height: "100%", borderRadius: RADIUS.lg },
  viewer: { flex: 1, backgroundColor: MEDIA.backdrop, justifyContent: "center" },
  full: { width: "100%", height: "100%" },
  card: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: RADIUS.lg, padding: 10, marginVertical: 4 },
  visualTop: { flexDirection: "row", alignItems: "center", gap: 4 },
  tool: { padding: 6 },
  hidden: { position: "absolute", left: 0, right: 0, top: 0, opacity: 0 },
  sheet: { flex: 1, padding: 16, gap: 12 },
  sheetTop: { flexDirection: "row", alignItems: "center", gap: 12 },
});
