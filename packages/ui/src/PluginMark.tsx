import Blocks from "lucide-solid/icons/blocks";
import { Match, Switch } from "solid-js";
import { IconTile } from "./IconTile";
import { MarcaServicio } from "./marcas";
import { PLUGIN_ICONS, PluginIcon } from "./PluginIcon";
import { pluginMarkOf, type PluginMarkSource } from "./pluginMark.ts";

const SIZE = 22;

/**
 * La marca de un plugin en su recuadro: el logo del servicio, el icono que declara o, si no trae ninguno,
 * el de plugins. La regla vive en `pluginMark.ts`; `data-plugin-mark` dice cuál tocó.
 * @layer atom — Marca de un plugin en su tarjeta, su fila o la cabecera de su diálogo.
 */
export function PluginMark(props: { source: PluginMarkSource }) {
  const mark = () => pluginMarkOf(props.source, (name) => name in PLUGIN_ICONS);
  const brand = () => {
    const m = mark();
    return m.kind === "brand" ? m.id : null;
  };
  const icon = () => {
    const m = mark();
    return m.kind === "icon" ? m.name : null;
  };
  return (
    <IconTile data-plugin-mark={brand() ? `brand:${brand()}` : icon() ? `icon:${icon()}` : "fallback"}>
      <Switch fallback={<Blocks size={SIZE} />}>
        <Match when={brand()} keyed>{(id) => <MarcaServicio id={id} size={SIZE} />}</Match>
        <Match when={icon()}>{(name) => <PluginIcon name={name()} size={SIZE} />}</Match>
      </Switch>
    </IconTile>
  );
}
