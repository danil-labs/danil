/**
 * Qué dibujo le toca a un plugin, **y solo aquí**: la marca del servicio, el icono que declara o el respaldo.
 * Dos reglas distintas dejan al mismo plugin con su logo en la tarjeta y con una letra en el diálogo.
 */
import { toolMarkId, type ToolMarkId } from "./toolMarkNames.ts";

export type PluginMarkSource = {
  slug: string;
  /** `display.icon` del manifiesto o, si no lo trae, el de su entrada en el riel. */
  icon?: string | null;
  /** Los proveedores de sus conexiones (`connections[].providers`). */
  providers?: readonly string[];
  /** Plugin privado de una organización: solo lleva la marca que declara en `icon`, nunca una por parecido. */
  isPrivate?: boolean;
  /** El plugin que no se quita: es Danil. */
  isCore?: boolean;
};

export type PluginMarkChoice = { kind: "brand"; id: ToolMarkId } | { kind: "icon"; name: string } | { kind: "fallback" };

/** `isIcon` dice si la app tiene ese icono (`PLUGIN_ICONS`); fuera de los argumentos para probarlo sin pintar. */
export function pluginMarkOf(source: PluginMarkSource, isIcon: (name: string) => boolean): PluginMarkChoice {
  if (source.isCore) return { kind: "brand", id: "danil" };
  // El `slug` antes que `icon`: Google Calendar declara `calendar`, que es un dibujo genérico.
  const names = source.isPrivate ? [source.icon] : [source.slug, source.icon, ...(source.providers ?? [])];
  for (const name of names) {
    const id = toolMarkId(name);
    if (id) return { kind: "brand", id };
  }
  return source.icon && isIcon(source.icon) ? { kind: "icon", name: source.icon } : { kind: "fallback" };
}
