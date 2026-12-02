import "../../src/locales/catalogs";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { enchufarProyectos } from "../../../../packages/shell/src/app/projectsPorts";
import Sessions, { type SessionRow } from "../../../../packages/features/projects/src/screens/Sessions";

enchufarProyectos();

export type MountSessionsOptions = {
  sidebar?: boolean;
  readOnly?: boolean;
  draggedTask?: string | null;
  sessions?: SessionRow[];
};

const DEFAULT_SESSIONS: SessionRow[] = [
  {
    id: "t1",
    title: "Primera tarea",
    last_message: "Último mensaje de la primera tarea",
    provider: "codex",
    model: "gpt-5.6",
    refs: [],
    updated_at: 1000,
    turns: 1,
    parent: null,
    esperando: false,
  },
  {
    id: "t2",
    title: "Segunda tarea",
    last_message: "Último mensaje de la segunda tarea",
    provider: "codex",
    model: "gpt-5.6",
    refs: [],
    updated_at: 900,
    turns: 1,
    parent: null,
    esperando: false,
  },
];

export function mountSessionsMenuFixture(root: HTMLElement, options: MountSessionsOptions = {}) {
  const picked: string[] = [];
  const renamed: Array<{ id: string; title: string }> = [];
  const pinned: Array<{ id: string; pinned: boolean }> = [];
  const [draggedTask, setDraggedTask] = createSignal<string | null>(options.draggedTask ?? null);
  const [readOnly, setReadOnly] = createSignal<boolean>(Boolean(options.readOnly));

  const dispose = render(
    () => (
      <Sessions
        sidebar={options.sidebar ?? true}
        gitManaged
        groupByAuthor={false}
        readOnly={readOnly()}
        draggedTask={draggedTask()}
        de="proj-1"
        sessions={options.sessions ?? DEFAULT_SESSIONS}
        current={null}
        vivas={[]}
        aprobando={[]}
        destinos={[]}
        onPick={(id) => picked.push(id)}
        onDelete={() => {}}
        onMove={() => {}}
        onEtapa={() => {}}
        onRenombrar={(id, title) => renamed.push({ id, title })}
        onPin={(id, value) => pinned.push({ id, pinned: value })}
      />
    ),
    root,
  );

  return { picked, renamed, pinned, setDraggedTask, setReadOnly, dispose };
}
