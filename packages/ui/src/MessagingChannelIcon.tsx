import Globe from "lucide-solid/icons/globe";
import { Match, Switch } from "solid-js";

export type MessagingChannelMark = "whatsapp" | "instagram" | "messenger" | "web";

const WHATSAPP_PATH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.334.101 11.892c0 2.096.549 4.142 1.595 5.945L0 24l6.335-1.652a12.062 12.062 0 005.71 1.447h.005c6.585 0 11.946-5.336 11.949-11.896 0-3.176-1.24-6.165-3.495-8.411z";

const MESSENGER_PATH =
  "M12 2C6.477 2 2 6.145 2 11.259c0 2.913 1.454 5.512 3.726 7.21V22l3.405-1.869c.909.252 1.873.388 2.869.388 5.523 0 10-4.145 10-9.26S17.523 2 12 2zm.993 12.469-2.547-2.717-4.97 2.717 5.467-5.803 2.609 2.717 4.908-2.717-5.467 5.803z";

export function channelBadgeClass(type: MessagingChannelMark): string {
  if (type === "instagram") return "bg-inbox-channel-instagram/15 text-inbox-channel-instagram border-inbox-channel-instagram/25";
  if (type === "messenger") return "bg-info/15 text-info-strong border-info/25";
  if (type === "web") return "bg-surface-muted text-neutral-700 border-border";
  return "bg-success/15 text-success-strong border-success/25";
}

export function channelIconColorClass(type: MessagingChannelMark): string {
  if (type === "instagram") return "text-inbox-channel-instagram";
  if (type === "messenger") return "text-inbox-channel-messenger";
  if (type === "web") return "text-neutral-700";
  return "text-inbox-channel-whatsapp";
}

/** @layer atom — Icono de un canal de mensajería con su color de marca. */
export function MessagingChannelIcon(props: {
  type: MessagingChannelMark;
  size?: number;
  class?: string;
}) {
  const size = () => props.size ?? 18;
  return (
    <Switch fallback={<Globe size={size()} class={props.class ?? "shrink-0"} aria-hidden="true" />}>
      <Match when={props.type === "whatsapp"}>
        <svg
          width={size()}
          height={size()}
          viewBox="0 0 24 24"
          fill="currentColor"
          class={props.class ?? "shrink-0"}
          aria-hidden="true"
        >
          <path d={WHATSAPP_PATH} />
        </svg>
      </Match>
      <Match when={props.type === "instagram"}>
        <svg
          width={size()}
          height={size()}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class={props.class ?? "shrink-0"}
          aria-hidden="true"
        >
          <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
          <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
          <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
        </svg>
      </Match>
      <Match when={props.type === "messenger"}>
        <svg
          width={size()}
          height={size()}
          viewBox="0 0 24 24"
          fill="currentColor"
          class={props.class ?? "shrink-0"}
          aria-hidden="true"
        >
          <path fill-rule="evenodd" d={MESSENGER_PATH} />
        </svg>
      </Match>
    </Switch>
  );
}
