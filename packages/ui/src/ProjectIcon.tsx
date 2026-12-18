import BookOpen from "lucide-solid/icons/book-open";
import Briefcase from "lucide-solid/icons/briefcase";
import Cloud from "lucide-solid/icons/cloud";
import Code2 from "lucide-solid/icons/code-2";
import Compass from "lucide-solid/icons/compass";
import Cpu from "lucide-solid/icons/cpu";
import Database from "lucide-solid/icons/database";
import Flame from "lucide-solid/icons/flame";
import Folder from "lucide-solid/icons/folder";
import GitBranch from "lucide-solid/icons/git-branch";
import Globe from "lucide-solid/icons/globe";
import Heart from "lucide-solid/icons/heart";
import Layers from "lucide-solid/icons/layers";
import Package from "lucide-solid/icons/package";
import Palette from "lucide-solid/icons/palette";
import Rocket from "lucide-solid/icons/rocket";
import Shield from "lucide-solid/icons/shield";
import Smartphone from "lucide-solid/icons/smartphone";
import Sparkles from "lucide-solid/icons/sparkles";
import Star from "lucide-solid/icons/star";
import Target from "lucide-solid/icons/target";
import Terminal from "lucide-solid/icons/terminal";
import Wrench from "lucide-solid/icons/wrench";
import Zap from "lucide-solid/icons/zap";
import { type Component, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import { cn } from "./lib/utils";
import {
  normalizeProjectColor,
  normalizeProjectIcon,
  normalizeProjectIconImage,
  type ProjectIconId,
  projectColorTint,
} from "./projectIcons";

type LucideIconComponent = Component<{ size?: number; class?: string; "aria-hidden"?: boolean }>;

const PROJECT_ICON_COMPONENTS: Record<ProjectIconId, LucideIconComponent> = {
  folder: Folder,
  rocket: Rocket,
  layers: Layers,
  "code-2": Code2,
  globe: Globe,
  sparkles: Sparkles,
  terminal: Terminal,
  database: Database,
  cpu: Cpu,
  briefcase: Briefcase,
  "book-open": BookOpen,
  compass: Compass,
  wrench: Wrench,
  shield: Shield,
  zap: Zap,
  flame: Flame,
  star: Star,
  heart: Heart,
  target: Target,
  package: Package,
  smartphone: Smartphone,
  cloud: Cloud,
  palette: Palette,
  "git-branch": GitBranch,
};

/**
 * Renders a standard Lucide icon from `PROJECT_ICON_IDS` without container styling.
 * @layer atom — Icono Lucide de un proyecto, sin contenedor.
 */
export function ProjectGlyph(props: {
  icon?: string | null;
  size?: number;
  class?: string;
}) {
  const component = () => PROJECT_ICON_COMPONENTS[normalizeProjectIcon(props.icon)];
  return <Dynamic component={component()} size={props.size ?? 14} class={props.class} aria-hidden />;
}

/**
 * Renders a Workspace Project's visual identity: either its uploaded small square
 * image or a tinted rounded badge with its chosen Lucide icon and hex color.
 * @layer atom — Insignia de un proyecto: su imagen o su icono teñido.
 */
export function ProjectIconBadge(props: {
  icon?: string | null;
  color?: string | null;
  iconImage?: string | null;
  size?: number;
  class?: string;
}) {
  const size = () => props.size ?? 20;
  const iconSize = () => Math.max(11, Math.round(size() * 0.6));
  const color = () => normalizeProjectColor(props.color);
  const image = () => normalizeProjectIconImage(props.iconImage);

  return (
    <span
      data-project-badge=""
      data-project-icon-id={image() ? "image" : normalizeProjectIcon(props.icon)}
      data-project-color-hex={color()}
      aria-hidden="true"
      class={cn("inline-grid shrink-0 place-items-center overflow-hidden rounded-[6px]", props.class)}
      style={{
        width: `${size()}px`,
        height: `${size()}px`,
        "background-color": image() ? "transparent" : projectColorTint(color(), "24"),
        color: color(),
      }}
    >
      <Show
        when={image()}
        fallback={<ProjectGlyph icon={props.icon} size={iconSize()} />}
      >
        {(src) => (
          <img
            src={src()}
            alt=""
            class="size-full object-cover"
            draggable={false}
          />
        )}
      </Show>
    </span>
  );
}
