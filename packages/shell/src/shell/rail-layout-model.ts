import type { JSX } from "solid-js";
import { t } from "../../../ui/src/lib/i18n.ts";

export type RailSectionId = string;
export type RailSectionSource = "core" | "plugin";
export type RailSectionKind = "section" | "button";
export type RailDropPosition = "before" | "after";

/**
 * Definición declarativa de una sección del riel izquierdo.
 *
 * Las secciones de núcleo (`agents`, `tasks`) las pinta `Sidebar.tsx` con sus
 * props de negocio; los plugins futuros registran aquí su sección con
 * `registerRailSection` aportando `render` (y opcionalmente `renderActions`),
 * o `kind: "button"` con `onActivate` (acceso directo en una sola fila),
 * y heredan orden, visibilidad, plegado, persistencia y presencia en el
 * organizador sin tocar la barra.
 */
export interface RailSectionDescriptor {
  readonly id: RailSectionId;
  readonly label: () => string;
  readonly defaultOrder: number;
  readonly defaultVisible?: boolean;
  readonly defaultCollapsed?: boolean;
  readonly hideable?: boolean;
  readonly source?: RailSectionSource;
  readonly kind?: RailSectionKind;
  readonly renderIcon?: () => JSX.Element;
  readonly onActivate?: () => void;
  readonly isActive?: () => boolean;
  readonly render?: () => JSX.Element;
  readonly renderActions?: () => JSX.Element;
}

/** Preferencia persistida del riel izquierdo. */
export interface RailLayoutState {
  /** Orden elegido por la persona. Conserva ids de plugins que aún no cargaron. */
  order: RailSectionId[];
  /** Sobreescrituras explícitas de visibilidad por id de sección. */
  visible: Record<RailSectionId, boolean>;
  /** Sobreescrituras explícitas de plegado por id de sección. */
  collapsed: Record<RailSectionId, boolean>;
}

/** Sección ya resuelta para pintar en el riel o en el organizador. */
export interface ResolvedRailSection {
  readonly id: RailSectionId;
  readonly descriptor: RailSectionDescriptor;
  readonly visible: boolean;
  readonly collapsed: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly canHide: boolean;
}

export const RAIL_LAYOUT_KEY = "sidebar.rail.layout";

export const CORE_RAIL_SECTION_IDS = {
  INBOX: "inbox",
  INVENTORY: "inventory",
  CAMPAIGNS: "campaigns",
  AGENTS: "agents",
  PROJECTS: "projects",
  TASKS: "tasks",
} as const;

export const DEFAULT_RAIL_LAYOUT: RailLayoutState = {
  order: [],
  visible: {},
  collapsed: {},
};

export const CORE_RAIL_SECTIONS: readonly RailSectionDescriptor[] = [
  {
    id: CORE_RAIL_SECTION_IDS.INBOX,
    label: () => t("shell.sidebar.inbox"),
    defaultOrder: 5,
    defaultVisible: true,
    defaultCollapsed: false,
    hideable: true,
    source: "core",
    kind: "button",
  },
  {
    id: CORE_RAIL_SECTION_IDS.INVENTORY,
    label: () => t("shell.sidebar.inventory"),
    defaultOrder: 6,
    defaultVisible: true,
    defaultCollapsed: false,
    hideable: true,
    source: "core",
    kind: "button",
  },
  {
    id: CORE_RAIL_SECTION_IDS.CAMPAIGNS,
    label: () => t("shell.sidebar.campaigns"),
    defaultOrder: 7,
    defaultVisible: true,
    defaultCollapsed: false,
    hideable: true,
    source: "core",
    kind: "button",
  },
  {
    id: CORE_RAIL_SECTION_IDS.AGENTS,
    label: () => t("shell.agent_dock.team"),
    defaultOrder: 8,
    defaultVisible: true,
    defaultCollapsed: true,
    hideable: true,
    source: "core",
  },
  {
    id: CORE_RAIL_SECTION_IDS.PROJECTS,
    label: () => t("shell.sidebar.projects"),
    defaultOrder: 10,
    defaultVisible: true,
    defaultCollapsed: true,
    hideable: true,
    source: "core",
  },
  {
    id: CORE_RAIL_SECTION_IDS.TASKS,
    label: () => t("shell.sidebar.tasks"),
    defaultOrder: 20,
    defaultVisible: true,
    defaultCollapsed: false,
    hideable: true,
    source: "core",
  },
];

export const CORE_ID_SET = new Set<string>(CORE_RAIL_SECTIONS.map((s) => s.id));

function sanitizeBooleanMap(raw: unknown): Record<RailSectionId, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<RailSectionId, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.length > 0 && typeof value === "boolean") out[key] = value;
  }
  return out;
}

/** Normaliza datos leídos de `localStorage` para tolerar corrupción o versiones viejas. */
export function sanitizeRailLayout(raw: unknown): RailLayoutState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { order: [], visible: {}, collapsed: {} };
  }
  const source = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const order: RailSectionId[] = [];
  if (Array.isArray(source.order)) {
    for (const entry of source.order) {
      if (typeof entry === "string" && entry.length > 0 && !seen.has(entry)) {
        seen.add(entry);
        order.push(entry);
      }
    }
  }
  return {
    order,
    visible: sanitizeBooleanMap(source.visible),
    collapsed: sanitizeBooleanMap(source.collapsed),
  };
}

function defaultSortedDescriptors(descriptors: readonly RailSectionDescriptor[]): RailSectionDescriptor[] {
  return descriptors
    .map((descriptor, index) => ({ descriptor, index }))
    .sort((a, b) => a.descriptor.defaultOrder - b.descriptor.defaultOrder || a.index - b.index)
    .map(({ descriptor }) => descriptor);
}

/**
 * Resuelve el orden, visibilidad y plegado efectivos de las secciones registradas.
 *
 * Las secciones que ya estaban en `layout.order` conservan exactamente la posición
 * elegida por la persona; cualquier plugin nuevo registrado después se adopta al
 * final siguiendo su `defaultOrder` sin perder el orden guardado.
 */
export function resolveRailSections(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
): ResolvedRailSection[] {
  const byId = new Map<RailSectionId, RailSectionDescriptor>();
  const orderedDefaults = defaultSortedDescriptors(descriptors);
  for (const descriptor of orderedDefaults) {
    if (!byId.has(descriptor.id)) byId.set(descriptor.id, descriptor);
  }

  const ordered: RailSectionDescriptor[] = [];
  const placed = new Set<RailSectionId>();

  for (const id of layout.order) {
    const descriptor = byId.get(id);
    if (descriptor && !placed.has(id)) {
      placed.add(id);
      ordered.push(descriptor);
    }
  }

  for (const descriptor of orderedDefaults) {
    if (!placed.has(descriptor.id)) {
      placed.add(descriptor.id);
      ordered.push(descriptor);
    }
  }

  const total = ordered.length;
  return ordered.map((descriptor, index) => {
    const canHide = descriptor.hideable !== false;
    const visible = canHide
      ? (layout.visible[descriptor.id] ?? descriptor.defaultVisible ?? true)
      : true;
    const collapsed = layout.collapsed[descriptor.id] ?? descriptor.defaultCollapsed ?? false;
    return {
      id: descriptor.id,
      descriptor,
      visible,
      collapsed,
      canMoveUp: index > 0,
      canMoveDown: index < total - 1,
      canHide,
    };
  });
}

/** Reordena las secciones registradas conservando ids de plugins aún no cargados. */
export function reorderRailLayout(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
  orderedIds: readonly RailSectionId[],
): RailLayoutState {
  const registered = new Set(descriptors.map((d) => d.id));
  const resolvedIds = resolveRailSections(layout, descriptors).map((s) => s.id);
  const nextRegistered: RailSectionId[] = [];
  const seen = new Set<RailSectionId>();

  for (const id of orderedIds) {
    if (registered.has(id) && !seen.has(id)) {
      seen.add(id);
      nextRegistered.push(id);
    }
  }
  for (const id of resolvedIds) {
    if (!seen.has(id)) {
      seen.add(id);
      nextRegistered.push(id);
    }
  }

  // Reemplaza los huecos ocupados por secciones registradas en su orden relativo,
  // conservando en su sitio los ids de plugins ausentes o diferidos.
  const merged: RailSectionId[] = [];
  let cursor = 0;
  for (const id of layout.order) {
    if (registered.has(id)) {
      if (cursor < nextRegistered.length) merged.push(nextRegistered[cursor++]);
    } else if (!seen.has(id)) {
      merged.push(id);
    }
  }
  while (cursor < nextRegistered.length) merged.push(nextRegistered[cursor++]);

  return { ...layout, order: merged };
}

export function moveRailSectionInLayout(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
  id: RailSectionId,
  direction: "up" | "down",
): RailLayoutState {
  const ids = resolveRailSections(layout, descriptors).map((s) => s.id);
  const index = ids.indexOf(id);
  if (index === -1) return layout;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= ids.length) return layout;
  const swapped = [...ids];
  [swapped[index], swapped[target]] = [swapped[target], swapped[index]];
  return reorderRailLayout(layout, descriptors, swapped);
}

/** Moves `id` directly before or after `targetId` in one atomic update. */
export function moveRailSectionToInLayout(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
  id: RailSectionId,
  targetId: RailSectionId,
  position: RailDropPosition,
): RailLayoutState {
  if (!id || !targetId || id === targetId) return layout;
  const ids = resolveRailSections(layout, descriptors).map((s) => s.id);
  const fromIndex = ids.indexOf(id);
  const targetIndex = ids.indexOf(targetId);
  if (fromIndex === -1 || targetIndex === -1) return layout;
  const without = ids.filter((entry) => entry !== id);
  const anchorIndex = without.indexOf(targetId);
  const insertAt = position === "after" ? anchorIndex + 1 : anchorIndex;
  const reordered = [...without.slice(0, insertAt), id, ...without.slice(insertAt)];
  if (reordered.every((entry, idx) => entry === ids[idx])) return layout;
  return reorderRailLayout(layout, descriptors, reordered);
}

export function setRailSectionVisibleInLayout(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
  id: RailSectionId,
  visible: boolean,
): RailLayoutState {
  const descriptor = descriptors.find((d) => d.id === id);
  if (!descriptor) return layout;
  if (descriptor.hideable === false && !visible) return layout;
  return {
    ...layout,
    visible: { ...layout.visible, [id]: visible },
  };
}

export function setRailSectionCollapsedInLayout(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
  id: RailSectionId,
  collapsed: boolean,
): RailLayoutState {
  if (!descriptors.some((d) => d.id === id)) return layout;
  return {
    ...layout,
    collapsed: { ...layout.collapsed, [id]: collapsed },
  };
}

/** Indica si el orden o la visibilidad actuales difieren del arreglo por omisión. */
export function isRailLayoutCustomized(
  layout: RailLayoutState,
  descriptors: readonly RailSectionDescriptor[],
): boolean {
  const defaults = resolveRailSections(DEFAULT_RAIL_LAYOUT, descriptors);
  const current = resolveRailSections(layout, descriptors);
  if (defaults.length !== current.length) return true;
  return current.some(
    (section, index) =>
      section.id !== defaults[index]?.id || section.visible !== defaults[index]?.visible,
  );
}
