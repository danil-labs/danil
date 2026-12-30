import NotificationCenter, { type NoticeCenterProps } from "./NotificationCenter";
import Storage from "./Storage";

export type AppToolsProps = {
  workspace: string | null;
  /** Para el panel de archivos: tareas con turno vivo y con pestaña. */
  trabajando: string[];
  conPestana: string[];
  onAbrirTarea: (project: string, session: string) => void;
  /** La campana: de qué workspace son los avisos y cómo se abre la pantalla de cada uno. */
  notices: Omit<NoticeCenterProps, "workspace">;
  /** El título y la carpeta de una tarea, para la pestaña Memoria de «Máquinas». */
  lookup?: (session: string) => { title: string; project?: string } | undefined;
};

/** Las herramientas del pie en un solo trozo, aparte de la carga inicial. */
export default function AppToolsBody(props: AppToolsProps) {
  return (
    <>
      <NotificationCenter workspace={props.workspace} {...props.notices} />
      <Storage
        vertical
        workspace={props.workspace}
        trabajando={props.trabajando}
        conPestana={props.conPestana}
        onAbrirTarea={props.onAbrirTarea}
        lookup={props.lookup}
      />
    </>
  );
}
