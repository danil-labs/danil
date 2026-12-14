//! Lightweight native floating HUD (`"cua-hud"`) for active Computer Use sessions.
//! Lifecycle is driven directly from engine `cua_state_changed` events in `proxy.rs`
//! so it appears and hides even when `"main"` is hidden or backgrounded.
//! On macOS, applies `NSWindowSharingNone`, `CanJoinAllSpaces | FullScreenAuxiliary`
//! and a non-activating floating level so the HUD never leaks into screen captures.

use serde::Serialize;
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub(super) const HUD_LABEL: &str = "cua-hud";
const HUD_WIDTH: f64 = 280.0;
const HUD_HEIGHT: f64 = 44.0;
const HUD_MARGIN_X: f64 = 16.0;
const HUD_MARGIN_Y: f64 = 38.0;
const MAX_LABEL_LEN: usize = 48;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(super) struct HudSnapshot {
    pub(super) visible: bool,
    pub(super) scope: String,
    pub(super) session_count: usize,
    pub(super) last_tool: String,
    pub(super) target_app: Option<String>,
    pub(super) task_id: Option<String>,
    pub(super) shortcut: String,
}

static LAST_SNAPSHOT: Mutex<Option<HudSnapshot>> = Mutex::new(None);

fn sanitize_label(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let clean: String = trimmed
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_LABEL_LEN)
        .collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// Pure derivation of HUD visibility and display state from a `cua_state_changed` payload.
pub(super) fn snapshot_from_state(payload: &Value, shortcut: &str) -> HudSnapshot {
    let sessions = payload
        .get("active_sessions")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    if sessions.is_empty() {
        return HudSnapshot {
            visible: false,
            scope: "observe".into(),
            session_count: 0,
            last_tool: String::new(),
            target_app: None,
            task_id: None,
            shortcut: shortcut.to_owned(),
        };
    }

    // Prioritize any active `act` session over `observe` when multiple exist.
    let primary = sessions
        .iter()
        .find(|s| s.get("scope").and_then(Value::as_str) == Some("act"))
        .unwrap_or(&sessions[0]);

    let scope = match primary.get("scope").and_then(Value::as_str) {
        Some("act") => "act",
        _ => "observe",
    };
    let last_tool = primary
        .get("last_tool")
        .and_then(Value::as_str)
        .and_then(sanitize_label)
        .unwrap_or_default();
    let task_id = primary
        .get("task_id")
        .and_then(Value::as_str)
        .and_then(sanitize_label);
    let target_app = payload
        .get("last_audit_entry")
        .and_then(|e| e.get("target_app"))
        .and_then(Value::as_str)
        .and_then(sanitize_label);

    HudSnapshot {
        visible: true,
        scope: scope.to_owned(),
        session_count: sessions.len(),
        last_tool,
        target_app,
        task_id,
        shortcut: shortcut.to_owned(),
    }
}

pub(super) fn on_cua_state_changed(app: &AppHandle, payload: &Value) {
    let shortcut = super::cua_killswitch::display_shortcut();
    let snapshot = snapshot_from_state(payload, &shortcut);
    super::tray::set_cua_active(app, snapshot.visible);
    *LAST_SNAPSHOT.lock().unwrap_or_else(|p| p.into_inner()) = Some(snapshot.clone());

    if snapshot.visible {
        show_or_update(app, snapshot);
    } else {
        hide(app);
    }
}

/// Restricts `"cua-hud"` navigation strictly to `/cua-hud.html` on Tauri origin (`Sec-B3`).
pub(super) fn is_allowed_hud_navigation(url: &tauri::Url, debug: bool) -> bool {
    if url.path() != "/cua-hud.html" {
        return false;
    }
    let release_origin = (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"));
    if release_origin {
        return true;
    }
    debug && matches!(url.scheme(), "http" | "https") && url.host_str() == Some("localhost")
}

#[tauri::command]
pub(super) fn cua_hud_snapshot() -> Option<HudSnapshot> {
    LAST_SNAPSHOT
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone()
}

pub(super) fn hide(app: &AppHandle) {
    *LAST_SNAPSHOT.lock().unwrap_or_else(|p| p.into_inner()) = None;
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window(HUD_LABEL) {
            let _ = window.hide();
        }
    });
}

fn emit_hud_state(app: &AppHandle, snapshot: &HudSnapshot) {
    let _ = app.emit_to(
        tauri::EventTarget::webview_window(HUD_LABEL),
        "cua-hud-state",
        snapshot,
    );
}

fn show_or_update(app: &AppHandle, snapshot: HudSnapshot) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window(HUD_LABEL) {
            position_top_right(&handle, &window);
            #[cfg(target_os = "macos")]
            configure_macos_window(&window);
            let _ = window.show();
            emit_hud_state(&handle, &snapshot);
            return;
        }

        let load_handle = handle.clone();
        let built =
            WebviewWindowBuilder::new(&handle, HUD_LABEL, WebviewUrl::App("cua-hud.html".into()))
                .title("Danil")
                .inner_size(HUD_WIDTH, HUD_HEIGHT)
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .focusable(false)
                .visible(false)
                .on_navigation(|url| is_allowed_hud_navigation(url, cfg!(debug_assertions)))
                .on_page_load(move |_window, payload| {
                    if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                        if let Some(current) = LAST_SNAPSHOT
                            .lock()
                            .unwrap_or_else(|p| p.into_inner())
                            .clone()
                        {
                            emit_hud_state(&load_handle, &current);
                        }
                    }
                })
                .build();

        match built {
            Ok(window) => {
                position_top_right(&handle, &window);
                #[cfg(target_os = "macos")]
                configure_macos_window(&window);
                let _ = window.show();
                emit_hud_state(&handle, &snapshot);
            }
            Err(error) => {
                log::warn!("[cua-hud] failed to create floating HUD window: {error}");
            }
        }
    });
}

fn position_top_right(app: &AppHandle, window: &tauri::WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return;
    };
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let origin = monitor.position();
    let logical_w = (size.width as f64) / scale;
    let logical_x = (origin.x as f64) / scale;
    let logical_y = (origin.y as f64) / scale;
    let x = (logical_x + logical_w - HUD_WIDTH - HUD_MARGIN_X).max(logical_x);
    let y = logical_y + HUD_MARGIN_Y;
    let _ = window.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(x, y)));
}

#[cfg(target_os = "macos")]
fn configure_macos_window(window: &tauri::WebviewWindow) {
    use objc2::msg_send;
    use objc2::runtime::{AnyObject, Bool};

    // NSWindowCollectionBehaviorCanJoinAllSpaces (1 << 0)
    // | NSWindowCollectionBehaviorFullScreenAuxiliary (1 << 8)
    const COLLECTION_BEHAVIOR: usize = (1 << 0) | (1 << 8);
    // NSFloatingWindowLevel = 3 (above regular windows without stealing focus).
    const FLOATING_LEVEL: isize = 3;
    // NSWindowSharingNone = 0 (excluded from CGWindowListCreateImage / ScreenCaptureKit).
    const SHARING_NONE: usize = 0;

    let Ok(ptr) = window.ns_window() else {
        return;
    };
    if ptr.is_null() {
        return;
    }
    unsafe {
        let ns = &*ptr.cast::<AnyObject>();
        let _: () = msg_send![ns, setCollectionBehavior: COLLECTION_BEHAVIOR];
        let _: () = msg_send![ns, setLevel: FLOATING_LEVEL];
        let _: () = msg_send![ns, setSharingType: SHARING_NONE];
        let _: () = msg_send![ns, setHidesOnDeactivate: Bool::NO];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn hud_hides_when_no_active_sessions() {
        let snap = snapshot_from_state(&json!({ "active_sessions": [] }), "Cmd+Shift+Esc");
        assert!(!snap.visible);
        assert_eq!(snap.session_count, 0);
        assert_eq!(snap.scope, "observe");
        assert_eq!(snap.target_app, None);
    }

    #[test]
    fn hud_shows_observe_and_prioritizes_act_session() {
        let observe_only = snapshot_from_state(
            &json!({
                "active_sessions": [
                    { "task_id": "t1", "scope": "observe", "last_tool": "screenshot" }
                ],
                "last_audit_entry": { "target_app": "Safari" }
            }),
            "Cmd+Shift+Esc",
        );
        assert!(observe_only.visible);
        assert_eq!(observe_only.scope, "observe");
        assert_eq!(observe_only.last_tool, "screenshot");
        assert_eq!(observe_only.target_app.as_deref(), Some("Safari"));
        assert_eq!(observe_only.task_id.as_deref(), Some("t1"));

        let mixed = snapshot_from_state(
            &json!({
                "active_sessions": [
                    { "task_id": "t1", "scope": "observe", "last_tool": "screenshot" },
                    { "task_id": "t2", "scope": "act", "last_tool": "click" }
                ],
                "last_audit_entry": { "target_app": "Notes\nInjected" }
            }),
            "Cmd+Shift+Esc",
        );
        assert!(mixed.visible);
        assert_eq!(mixed.scope, "act");
        assert_eq!(mixed.session_count, 2);
        assert_eq!(mixed.last_tool, "click");
        assert_eq!(mixed.task_id.as_deref(), Some("t2"));
        assert_eq!(mixed.target_app.as_deref(), Some("NotesInjected"));
    }

    #[test]
    fn hud_handles_malformed_payload_safely() {
        let snap = snapshot_from_state(&json!("unexpected"), "Cmd+Shift+Esc");
        assert!(!snap.visible);
        assert_eq!(snap.session_count, 0);
    }

    #[test]
    fn hud_navigation_only_allows_cua_hud_document() {
        let parse = |raw: &str| tauri::Url::parse(raw).expect("valid url");
        assert!(is_allowed_hud_navigation(
            &parse("tauri://localhost/cua-hud.html"),
            false
        ));
        assert!(is_allowed_hud_navigation(
            &parse("https://tauri.localhost/cua-hud.html"),
            false
        ));
        assert!(!is_allowed_hud_navigation(
            &parse("http://localhost:1420/cua-hud.html"),
            false
        ));
        assert!(is_allowed_hud_navigation(
            &parse("http://localhost:1420/cua-hud.html"),
            true
        ));
        assert!(!is_allowed_hud_navigation(
            &parse("http://localhost:8080/"),
            true
        ));
        assert!(!is_allowed_hud_navigation(
            &parse("https://evil.example/cua-hud.html"),
            true
        ));
        assert!(!is_allowed_hud_navigation(
            &parse("tauri://localhost/index.html"),
            true
        ));
    }
}
