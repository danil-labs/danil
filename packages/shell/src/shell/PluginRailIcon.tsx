import BookOpen from "lucide-solid/icons/book-open";
import Bot from "lucide-solid/icons/bot";
import Briefcase from "lucide-solid/icons/briefcase";
import Calendar from "lucide-solid/icons/calendar";
import Clock from "lucide-solid/icons/clock";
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
import Users from "lucide-solid/icons/users";
import Wrench from "lucide-solid/icons/wrench";
import Zap from "lucide-solid/icons/zap";
import type { Component } from "solid-js";
import { Dynamic } from "solid-js/web";

type IconComponent = Component<{ size?: number; "aria-hidden"?: boolean | "true" | "false"; class?: string }>;

const PLUGIN_RAIL_ICONS: Record<string, IconComponent> = {
  "book-open": BookOpen,
  bot: Bot,
  briefcase: Briefcase,
  calendar: Calendar,
  clock: Clock,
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
  users: Users,
  wrench: Wrench,
  zap: Zap,
};

/** Resuelve un nombre de icono Lucide declarado en `ui.rail[].icon`, con `Plug` como respaldo seguro. */
export function PluginRailIcon(props: { name: string; size?: number; class?: string }) {
  const icon = () => PLUGIN_RAIL_ICONS[props.name] ?? Plug;
  return <Dynamic component={icon()} size={props.size ?? 16} aria-hidden="true" class={props.class} />;
}
