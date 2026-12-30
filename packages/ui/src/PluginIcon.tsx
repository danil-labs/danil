import BookOpen from "lucide-solid/icons/book-open";
import Bot from "lucide-solid/icons/bot";
import Briefcase from "lucide-solid/icons/briefcase";
import Calendar from "lucide-solid/icons/calendar";
import Clock from "lucide-solid/icons/clock";
import Cloud from "lucide-solid/icons/cloud";
import Compass from "lucide-solid/icons/compass";
import Database from "lucide-solid/icons/database";
import FileText from "lucide-solid/icons/file-text";
import Globe from "lucide-solid/icons/globe";
import Inbox from "lucide-solid/icons/inbox";
import Layers from "lucide-solid/icons/layers";
import LayoutGrid from "lucide-solid/icons/layout-grid";
import Megaphone from "lucide-solid/icons/megaphone";
import MessageSquare from "lucide-solid/icons/message-square";
import Package from "lucide-solid/icons/package";
import Plug from "lucide-solid/icons/plug";
import Rocket from "lucide-solid/icons/rocket";
import Shield from "lucide-solid/icons/shield";
import Sparkles from "lucide-solid/icons/sparkles";
import Star from "lucide-solid/icons/star";
import Terminal from "lucide-solid/icons/terminal";
import UserRound from "lucide-solid/icons/user-round";
import Users from "lucide-solid/icons/users";
import Wrench from "lucide-solid/icons/wrench";
import Zap from "lucide-solid/icons/zap";
import type { Component } from "solid-js";
import { Dynamic } from "solid-js/web";

type IconComponent = Component<{ size?: number; "aria-hidden"?: boolean | "true" | "false"; class?: string }>;

export const PLUGIN_ICONS: Readonly<Record<string, IconComponent>> = {
  "book-open": BookOpen,
  bot: Bot,
  briefcase: Briefcase,
  calendar: Calendar,
  clock: Clock,
  cloud: Cloud,
  compass: Compass,
  database: Database,
  "file-text": FileText,
  globe: Globe,
  inbox: Inbox,
  layers: Layers,
  "layout-grid": LayoutGrid,
  megaphone: Megaphone,
  "message-square": MessageSquare,
  package: Package,
  plug: Plug,
  rocket: Rocket,
  shield: Shield,
  sparkles: Sparkles,
  star: Star,
  terminal: Terminal,
  "user-round": UserRound,
  users: Users,
  wrench: Wrench,
  zap: Zap,
};

/**
 * El icono que declara un plugin (`display.icon`, `ui.rail[].icon`), con `Plug` como respaldo.
 * @layer atom — Icono de un plugin por el nombre que declara su manifiesto; para su tarjeta o diálogo, `PluginMark`.
 */
export function PluginIcon(props: { name: string | null | undefined; size?: number; class?: string }) {
  const icon = () => PLUGIN_ICONS[props.name ?? ""] ?? Plug;
  return <Dynamic component={icon()} size={props.size ?? 16} aria-hidden="true" class={props.class} />;
}
