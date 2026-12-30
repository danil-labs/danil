import { TEXT } from "@danil/design";
import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { t } from "../lib/i18n";
import { Icon } from "./Icon";
import { ListRow } from "./list";
import { useTheme } from "./theme";

/** @layer molecule — Las organizaciones de GitHub que ya dieron acceso a una cuenta, plegadas y con su propio scroll al abrir. */
export function GithubOrganizations({ login, organizations }: { login: string; organizations: string[] }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  if (organizations.length === 0) return <ListRow muted testID={`github-organizations-${login}`} title={t("github.organizations_empty")} />;
  return <>
    <ListRow
      muted
      testID={`github-organizations-${login}`}
      title={t("github.organizations", { count: organizations.length })}
      right={<Icon name={open ? "chevron-down" : "chevron-right"} size={16} color={theme.textMuted} />}
      expanded={open}
      onPress={() => setOpen(!open)}
    />
    {open ? <ScrollView testID={`github-organizations-list-${login}`} nestedScrollEnabled style={{ maxHeight: 180 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 6 }}>
      {organizations.map((name) => <Text key={name} numberOfLines={1} style={{ color: theme.text, fontSize: TEXT.ui }}>{name}</Text>)}
    </ScrollView> : null}
  </>;
}
