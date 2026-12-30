//! Validación pura de rutas del proxy de plugins en Desk (sin I/O, sin Tauri y sin secretos).

const MAX_PATHNAME_LEN: usize = 512;
const MAX_SEGMENTS: usize = 16;
const MAX_SEGMENT_LEN: usize = 128;
const MAX_QUERY_LEN: usize = 2048;

const BLOCKED_SEGMENTS: &[&str] = &["internal", "admin", "operator"];
const BLOCKED_MESSAGING_ROOTS: &[&str] = &["events", "widget"];
/// La campana: una sola lectura, sin subrutas ni query (`notifications-v1`).
const NOTIFICATIONS_PATH: &str = "/v1/notifications";
const ALLOWED_CONNECTOR_ROOTS: &[&str] = &["catalog", "custom", "installations"];

fn matches_prefix_ci(path: &str, prefix: &str) -> bool {
    let pb = path.as_bytes();
    let pr = prefix.as_bytes();
    if pb.len() < pr.len() || !pb[..pr.len()].eq_ignore_ascii_case(pr) {
        return false;
    }
    matches!(pb.get(pr.len()), None | Some(b'/') | Some(b'?'))
}

/// Capacidad de `/v1/capabilities` correspondiente a una ruta del proxy de plugins.
pub(crate) fn capability_of_plugin_proxy(path: &str) -> Option<&'static str> {
    if matches_prefix_ci(path, "/v1/messaging") {
        Some("messaging")
    } else if matches_prefix_ci(path, "/v1/agents") {
        Some("agents")
    } else if matches_prefix_ci(path, "/v1/inventory") {
        Some("inventory")
    } else if matches_prefix_ci(path, "/v1/connectors") || matches_prefix_ci(path, "/v1/extensions")
    {
        Some("connectors")
    } else if path == NOTIFICATIONS_PATH {
        Some("notifications")
    } else {
        None
    }
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode_once(segment: &str) -> Option<Vec<u8>> {
    let b = segment.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hi = hex_val(*b.get(i + 1)?)?;
            let lo = hex_val(*b.get(i + 2)?)?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    Some(out)
}

fn valid_query(query: &str) -> bool {
    let b = query.as_bytes();
    if !(1..=MAX_QUERY_LEN).contains(&b.len()) {
        return false;
    }
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' => {
                let Some(hi) = b.get(i + 1).copied().and_then(hex_val) else {
                    return false;
                };
                let Some(lo) = b.get(i + 2).copied().and_then(hex_val) else {
                    return false;
                };
                let decoded = (hi << 4) | lo;
                if matches!(decoded, 0x00 | 0x0A | 0x0D) {
                    return false;
                }
                i += 3;
            }
            c if c.is_ascii_alphanumeric()
                || matches!(
                    c,
                    b'.' | b'_' | b'~' | b'=' | b'&' | b'+' | b',' | b'-' | b':'
                ) =>
            {
                i += 1;
            }
            _ => return false,
        }
    }
    true
}

fn validate_segment(seg: &str) -> Option<Vec<u8>> {
    if !(1..=MAX_SEGMENT_LEN).contains(&seg.len()) || seg == "." || seg == ".." {
        return None;
    }
    if seg.as_bytes().contains(&b'%') {
        let decoded = percent_decode_once(seg)?;
        if decoded == b"."
            || decoded == b".."
            || decoded
                .iter()
                .any(|&b| b <= 0x1F || b == 0x7F || matches!(b, b'%' | b'/' | b'\\' | b'?' | b'#'))
        {
            return None;
        }
        Some(decoded)
    } else {
        Some(seg.as_bytes().to_vec())
    }
}

fn eq_any_ci(bytes: &[u8], targets: &[&str]) -> bool {
    targets
        .iter()
        .any(|target| bytes.eq_ignore_ascii_case(target.as_bytes()))
}

/// Comprueba si `path` pertenece a la lista cerrada del proxy de plugins y cumple
/// todas las reglas de normalización, exclusión y longitud.
pub(crate) fn is_plugin_proxy_path(path: &str) -> bool {
    if path == NOTIFICATIONS_PATH {
        return true;
    }
    if path
        .bytes()
        .any(|b| b <= 0x1F || b == 0x7F || matches!(b, b' ' | b'#' | b'\\'))
    {
        return false;
    }
    let (pathname, query) = match path.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (path, None),
    };
    if !pathname.starts_with('/') || pathname.len() > MAX_PATHNAME_LEN {
        return false;
    }
    let rest = &pathname[1..];
    if rest.is_empty() {
        return false;
    }
    let raw_segments: Vec<&str> = rest.split('/').collect();
    if raw_segments.len() < 2 || raw_segments.len() > MAX_SEGMENTS {
        return false;
    }

    let mut decoded_segments: Vec<Vec<u8>> = Vec::with_capacity(raw_segments.len());
    for seg in &raw_segments {
        let Some(decoded) = validate_segment(seg) else {
            return false;
        };
        decoded_segments.push(decoded);
    }

    if !raw_segments[0].eq_ignore_ascii_case("v1") {
        return false;
    }
    let domain = raw_segments[1];
    if domain.eq_ignore_ascii_case("messaging") {
        if decoded_segments
            .get(2)
            .is_some_and(|seg| eq_any_ci(seg, BLOCKED_MESSAGING_ROOTS))
        {
            return false;
        }
    } else if domain.eq_ignore_ascii_case("agents")
        || domain.eq_ignore_ascii_case("inventory")
        || domain.eq_ignore_ascii_case("extensions")
    {
        // Prefijos completos permitidos salvo segmentos bloqueados más abajo.
    } else if domain.eq_ignore_ascii_case("connectors") {
        let Some(root) = raw_segments.get(2) else {
            return false;
        };
        if !ALLOWED_CONNECTOR_ROOTS
            .iter()
            .any(|allowed| root.eq_ignore_ascii_case(allowed))
        {
            return false;
        }
    } else {
        return false;
    }

    if decoded_segments[2..]
        .iter()
        .any(|seg| eq_any_ci(seg, BLOCKED_SEGMENTS))
    {
        return false;
    }

    if let Some(q) = query {
        if !valid_query(q) {
            return false;
        }
    }

    true
}

/// Lista cerrada de métodos y rutas para el proxy de plugins en Desk.
pub(crate) fn allowed_plugin_proxy(method: &str, path: &str) -> bool {
    if path == NOTIFICATIONS_PATH {
        return method == "GET";
    }
    matches!(method, "GET" | "POST" | "PUT" | "PATCH" | "DELETE") && is_plugin_proxy_path(path)
}

/// Construye la ruta dedicada para la suscripción SSE de mensajería en Desk.
/// Valida `channel_id` con `opaque_id` cuando se proporciona.
pub(crate) fn messaging_events_path(channel_id: Option<&str>) -> Result<String, ()> {
    match channel_id {
        None => Ok("/v1/messaging/events".to_owned()),
        Some(ch) if super::session::opaque_id(ch) => {
            Ok(format!("/v1/messaging/events?channel_id={ch}"))
        }
        Some(_) => Err(()),
    }
}

/// Valida `Last-Event-ID`: 1..=256 bytes ASCII imprimibles (0x20..=0x7E), sin CR/LF/NUL.
pub(crate) fn valid_last_event_id(id: &str) -> bool {
    (1..=256).contains(&id.len()) && id.bytes().all(|b| (0x20..=0x7E).contains(&b))
}
