import { TEXT } from "@danil/design";
import * as Clipboard from "expo-clipboard";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useMemo, useReducer, useState } from "react";
import { Linking, Platform, StyleSheet, Text, View } from "react-native";
import { useAccountMaybe } from "../../lib/account";
import { t } from "../../lib/i18n";
import { prepareTab, tunnelsOf } from "../../lib/portTunnels";
import { Sheet, SheetOption } from "../Sheet";
import { useTheme } from "../theme";
import type { ChatScope } from "./scope";

/**
 * El `localhost` de un mensaje: la tarea corre en su máquina, no en el teléfono, así que
 * abrirlo tal cual no lleva a nada. La hoja dice dónde corre y abre, copia o detiene el
 * túnel privado de esa máquina (`port_tunnel_v1`), como el menú del enlace en la ventana.
 * «Abrir aquí» es el navegador dentro de la app; en la web no existe y no se ofrece.
 * @layer organism — Hoja de un `localhost` de una tarea que corre en su máquina.
 */
export function TunnelSheet({ scope, port, onClose }: { scope: ChatScope; port: number | null; onClose: () => void }) {
  const theme = useTheme();
  const plane = useAccountMaybe()?.plane ?? null;
  const tunnels = useMemo(() => tunnelsOf(scope.host, scope.workspace, plane), [scope.host, scope.workspace, plane]);
  const [, repaint] = useReducer((n: number) => n + 1, 0);
  const [copied, setCopied] = useState(false);
  useEffect(() => tunnels?.subscribe(repaint), [tunnels]);
  useEffect(() => scope.host.onChange(repaint), [scope.host]);
  useEffect(() => setCopied(false), [port]);

  const machine = scope.host.label;
  const state = port && tunnels ? tunnels.state(scope.host.id, port) : null;
  const act = scope.host.canAct();
  const target = port ? { machine: scope.host.id, port, session: scope.session } : null;
  const busy = state?.kind === "connecting";
  const vars = { machine, port: port ?? "" };

  const open = (here: boolean) => {
    if (!tunnels || !target) return;
    if (here && Platform.OS !== "web") {
      void tunnels.openUrl(target).then((url) => WebBrowser.openBrowserAsync(url), () => {});
      return;
    }
    const go = prepareTab((url) => void Linking.openURL(url));
    tunnels.openUrl(target).then(go, () => go(null));
  };
  const copy = () => {
    if (!tunnels || !target) return;
    void tunnels.copyUrl(target).then(async (url) => {
      await Clipboard.setStringAsync(url);
      setCopied(true);
    }, () => {});
  };

  let line: { tone: string; text: string } | null = null;
  if (!tunnels) line = { tone: theme.error, text: t("chat.link.failed.unsupported") };
  else if (act === "asleep" || act === "wakes") line = { tone: theme.textMuted, text: t("chat.link.asleep", vars) };
  else if (act === "outdated") line = { tone: theme.error, text: t("chat.link.failed.unsupported") };
  else if (busy) line = { tone: theme.textMuted, text: t("chat.link.connecting") };
  else if (state?.kind === "source_closed") line = { tone: theme.textMuted, text: t("chat.link.source_closed", vars) };
  else if (state?.kind === "failed") line = { tone: theme.error, text: t(`chat.link.failed.${state.reason}`, vars) };

  const ready = tunnels && act === "now";
  return (
    <Sheet visible={port !== null} onClose={onClose}>
      <Text style={[styles.context, { color: theme.textMuted }]}>{t("chat.link.runs_on", vars)}</Text>
      {line ? (
        <Text accessibilityRole={state?.kind === "failed" ? "alert" : undefined} style={[styles.line, { color: line.tone }]}>
          {line.text}
        </Text>
      ) : null}
      {ready ? (
        <View>
          {Platform.OS !== "web" ? <SheetOption label={t("chat.link.here")} icon="globe" disabled={busy} onPress={() => open(true)} /> : null}
          <SheetOption label={t("chat.link.outside")} icon="external-link" disabled={busy} onPress={() => open(false)} />
          <SheetOption label={copied ? t("chat.link.copied") : t("chat.link.copy")} icon="copy" disabled={busy} onPress={copy} />
          {state?.kind === "active" && port ? <SheetOption label={t("chat.link.stop")} icon="x" onPress={() => void tunnels.stop(scope.host.id, port)} /> : null}
          {state?.kind === "failed" && state.reason !== "unsupported" && target ? (
            <SheetOption label={t("chat.link.retry")} icon="refresh-cw" onPress={() => void tunnels.ensure(target).catch(() => {})} />
          ) : null}
        </View>
      ) : tunnels && (act === "asleep" || act === "wakes") ? (
        <SheetOption label={t("chat.link.wake", vars)} icon="sun" onPress={() => void scope.host.wake().catch(() => {})} />
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  context: { fontSize: TEXT.ui, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 6 },
  line: { fontSize: TEXT.body, lineHeight: 20, paddingHorizontal: 16, paddingBottom: 8 },
});
