import { createSignal, onCleanup } from "solid-js";
import Download from "lucide-solid/icons/download";
import { saveFile, type FileBytes } from "../../host/src/save-file.ts";
import { Button } from "./Button";
import { t } from "./lib/i18n";
import { cn } from "./lib/utils";

/**
 * «Descargar» en la cabecera de un visor del chat. Lee los bytes al pulsar y
 * los guarda en el equipo de quien mira; si no hay bytes, lo dice en el mismo
 * botón un momento, sin abrir otra cosa.
 * @layer molecule — «Descargar» en la cabecera de un visor; lee los bytes al pulsar.
 */
export function DownloadButton(props: { name: string; read: () => Promise<FileBytes | null> }) {
  const [estado, setEstado] = createSignal<"listo" | "bajando" | "fallo">("listo");
  let reponer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(reponer));
  const bajar = async () => {
    if (estado() === "bajando") return;
    clearTimeout(reponer);
    setEstado("bajando");
    const archivo = await props.read().catch(() => null);
    if (archivo) {
      saveFile(props.name, archivo);
      setEstado("listo");
      return;
    }
    setEstado("fallo");
    reponer = setTimeout(() => setEstado("listo"), 4000);
  };
  const texto = () =>
    estado() === "bajando"
      ? t("chat.file.download.busy")
      : estado() === "fallo"
        ? t("chat.file.download.failed")
        : t("chat.file.download");
  return (
    <Button
      variant="ghost"
      size="compact"
      class={cn("gap-1.5", estado() === "fallo" ? "text-error-strong" : "text-neutral-500")}
      title={t("chat.file.download.label", { name: props.name })}
      aria-busy={estado() === "bajando"}
      disabled={estado() === "bajando"}
      onClick={() => void bajar()}
    >
      <Download size={13} aria-hidden="true" />
      <span aria-live="polite">{texto()}</span>
    </Button>
  );
}
