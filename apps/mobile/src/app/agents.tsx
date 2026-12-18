import { RADIUS, TEXT } from "@danil/design";
import { dockStatusText, orderDockAgents } from "@danil/tasks";
import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { lang, t } from "../lib/i18n";
import { agentDisplayName, agentLevelText, agentListKey, agentPendingText } from "../lib/accountAgents";
import { useWorkspaces } from "../lib/workspaces";
import { AgentAvatar } from "../ui/AgentAvatar";
import { SheetTitle } from "../ui/components";
import { Icon } from "../ui/Icon";
import { matches, NoMatch, SearchField } from "../ui/Search";
import { SidebarCard } from "../ui/SidebarCard";
import { RADIUS_FULL, useTheme } from "../ui/theme";

/** «Ver todos» de Danil Bots: cada bot como `SidebarCard` para abrir su conversación. */
export default function Agents() {
  const theme = useTheme();
  const { current, snapshot } = useWorkspaces();
  const [query, setQuery] = useState("");
  const label = (a: { name: string; displayName?: string | null; package?: string | null }) => agentDisplayName(a);
  const agents = orderDockAgents(
    snapshot?.agents ?? [],
    label,
  ).filter((a) => matches(query, label(a), a.name, a.description));

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
    >
      <SheetTitle>{t("drawer.bots")}</SheetTitle>
      <SearchField testID="agents-search" value={query} onChange={setQuery} placeholder={t("search.bots")} />
      {query.trim() && !agents.length ? <NoMatch /> : null}
      {!query.trim() && !agents.length ? (
        <Text testID="agents-empty" style={[styles.empty, { color: theme.textMuted }]}>{t("drawer.bots_empty")}</Text>
      ) : null}
      <View style={styles.list}>
        {agents.map((agent) => (
          <SidebarCard
            key={agentListKey(agent)}
            testID={`agents-${agent.name}`}
            leading={
              <View style={[styles.avatarBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <AgentAvatar name={agent.name} size={28} />
                {agent.status === "working" ? (
                  <View style={[styles.dot, { backgroundColor: theme.success, borderColor: theme.surface }]} />
                ) : null}
              </View>
            }
            title={label(agent)}
            subtitle={[agentLevelText(agent), agentPendingText(agent) || agent.description?.trim() || dockStatusText(lang, agent)].filter(Boolean).join(" · ")}
            onPress={() => {
              router.back();
              if (current) {
                router.push({ pathname: "/agent/[workspace]/[name]", params: { workspace: current.id, name: agent.name } });
              }
            }}
            trailing={<Icon name="chevron-right" size={16} color={theme.textMuted} />}
          />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  empty: { fontSize: TEXT.lead, textAlign: "center", paddingVertical: 24 },
  content: {
    paddingVertical: 8,
    paddingBottom: 24,
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 6,
    gap: 8,
  },
  avatarBox: {
    position: "relative",
    width: 36,
    height: 36,
    borderRadius: RADIUS.lg,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 9,
    height: 9,
    borderRadius: RADIUS_FULL,
    borderWidth: 1.5,
  },
});
