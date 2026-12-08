import { Show } from "solid-js";
import { isNoMachines } from "../../../../host/src/platform";
import { t } from "../../../../ui/src/lib/i18n";
import { SettingsPanel, SettingsSection } from "../../../../ui/src/SettingsLayout";
import type { MaquinasDeAjustes } from "../model/machines-port";
import { MachineOfflineBanner } from "./MachineOfflineBanner";
import { MachineRequiredState } from "./MachineRequiredNotice";
import { FuentesDeSkills } from "./SkillSources";
import { SkillsDeFuentes } from "./SourceSkills";

export default function Skills(props: { maquinas?: MaquinasDeAjustes }) {
  return (
    <SettingsPanel>
      <Show
        when={!isNoMachines()}
        fallback={
          <SettingsSection title={t("settings.nav.skills")}>
            <MachineRequiredState />
          </SettingsSection>
        }
      >
        <MachineOfflineBanner maquinas={props.maquinas} />
        <FuentesDeSkills maquinas={props.maquinas} />
        <SkillsDeFuentes maquinas={props.maquinas} />
      </Show>
    </SettingsPanel>
  );
}
