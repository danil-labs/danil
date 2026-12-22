import { For } from "solid-js";
import { t } from "../../../../ui/src/lib/i18n";
import { createPref } from "../../../../session/src/prefs";
import { Select } from "../../../../ui/src/Select";
import { SettingsRow } from "../../../../ui/src/SettingsLayout";
import { isSearchEngine, SEARCH_ENGINE_PREF, SEARCH_ENGINES, type SearchEngine } from "../../../../ui/src/lib/browserAddress";
import "../../../../ui/src/locales/settingsPhrases";

/** Which search engine the Browser's address bar uses for what isn't an address (Google by default). */
export function SearchEngineSetting() {
  const [saved, setSaved] = createPref<string>(SEARCH_ENGINE_PREF, "google");
  const engine = (): SearchEngine => (isSearchEngine(saved()) ? (saved() as SearchEngine) : "google");
  return (
    <SettingsRow
      data-setting="search-engine"
      label={t("settings.general.search_engine.title")}
      description={t("settings.general.search_engine.hint")}
    >
      <Select
        variant="ghost"
        class="min-h-8 w-auto px-1.5 text-sm"
        aria-label={t("settings.general.search_engine.title")}
        value={engine()}
        onChange={(e) => setSaved(e.currentTarget.value)}
      >
        <For each={SEARCH_ENGINES}>{(id) => <option value={id}>{t(`settings.general.search_engine.${id}`)}</option>}</For>
      </Select>
    </SettingsRow>
  );
}
