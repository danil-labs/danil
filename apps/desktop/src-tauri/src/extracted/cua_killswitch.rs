//! Global Kill Switch for local Computer Use sessions (`D-5A`).
//! Registered strictly in Rust (never exposed to WebView capabilities).
//! On macOS (`Cmd+Shift+Esc`), stops the driver directly in Rust with an 800 ms
//! budget without going through JS/WebView, hides `"cua-hud"`, updates tray
//! state, and notifies `"main"`. Windows reserves `Ctrl+Alt+Shift+Esc` for Wave 2.

use serde::Serialize;
use serde_json::json;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub(super) const MACOS_SHORTCUT: &str = "Super+Shift+Escape";
pub(super) const MACOS_SHORTCUT_DISPLAY: &str = "Cmd+Shift+Esc";

#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
pub(super) const WINDOWS_RESERVED_SHORTCUT: &str = "Ctrl+Alt+Shift+Escape";
#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
pub(super) const WINDOWS_RESERVED_SHORTCUT_DISPLAY: &str = "Ctrl+Alt+Shift+Esc";

/// Strict upper bound so emergency stop completes under 1 s even under load.
pub(super) const KILLSWITCH_STOP_TIMEOUT: Duration = Duration::from_millis(800);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(super) struct KillSwitchState {
    pub(super) registered: bool,
    pub(super) shortcut: String,
    pub(super) conflict: bool,
    pub(super) detail: Option<String>,
    pub(super) supported: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ShortcutSpec {
    #[cfg_attr(not(test), allow(dead_code))]
    pub(super) accelerator: &'static str,
    pub(super) display: &'static str,
    pub(super) active_wave_1: bool,
}

static STATE: Mutex<Option<KillSwitchState>> = Mutex::new(None);
static STOP_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct InFlightGuard;
impl Drop for InFlightGuard {
    fn drop(&mut self) {
        STOP_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct StopOutcome {
    stopped: bool,
    clear_ui: bool,
    error: Option<String>,
}

/// Pure policy for emergency stop outcomes (`Sec-B1`): never hide HUD or tray if stop failed.
fn resolve_stop_outcome(result: Result<(), String>) -> StopOutcome {
    match result {
        Ok(()) => StopOutcome {
            stopped: true,
            clear_ui: true,
            error: None,
        },
        Err(detail) => StopOutcome {
            stopped: false,
            clear_ui: false,
            error: Some(detail),
        },
    }
}

/// Pure platform mapping: active on macOS in Wave 1, reserved on Windows for Wave 2.
pub(super) fn shortcut_spec_for_os(os: &str) -> ShortcutSpec {
    match os {
        "macos" => ShortcutSpec {
            accelerator: MACOS_SHORTCUT,
            display: MACOS_SHORTCUT_DISPLAY,
            active_wave_1: true,
        },
        "windows" => ShortcutSpec {
            accelerator: WINDOWS_RESERVED_SHORTCUT,
            display: WINDOWS_RESERVED_SHORTCUT_DISPLAY,
            active_wave_1: false,
        },
        _ => ShortcutSpec {
            accelerator: "",
            display: "",
            active_wave_1: false,
        },
    }
}

/// Pure state transition from an OS global-shortcut registration attempt.
/// Never swallows OS registration collisions.
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
pub(super) fn record_registration_result(
    display_shortcut: &str,
    result: Result<(), String>,
) -> KillSwitchState {
    match result {
        Ok(()) => KillSwitchState {
            registered: true,
            shortcut: display_shortcut.to_owned(),
            conflict: false,
            detail: None,
            supported: true,
        },
        Err(detail) => KillSwitchState {
            registered: false,
            shortcut: display_shortcut.to_owned(),
            conflict: true,
            detail: Some(detail),
            supported: true,
        },
    }
}

fn default_state_for_current_os() -> KillSwitchState {
    let spec = shortcut_spec_for_os(std::env::consts::OS);
    KillSwitchState {
        registered: false,
        shortcut: spec.display.to_owned(),
        conflict: false,
        detail: None,
        supported: spec.active_wave_1,
    }
}

fn set_state(next: KillSwitchState) {
    *STATE.lock().unwrap_or_else(|p| p.into_inner()) = Some(next);
}

pub(super) fn current_state() -> KillSwitchState {
    STATE
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .clone()
        .unwrap_or_else(default_state_for_current_os)
}

pub(super) fn display_shortcut() -> String {
    let state = current_state();
    if state.shortcut.is_empty() {
        MACOS_SHORTCUT_DISPLAY.to_owned()
    } else {
        state.shortcut
    }
}

/// Registers the global emergency shortcut in Rust on supported platforms (macOS in Wave 1).
pub(super) fn register(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        // Run off the setup main thread: `tauri-plugin-global-shortcut` dispatches
        // registration onto the main thread and blocks on its reply channel.
        let spawned = std::thread::Builder::new()
            .name("cua-killswitch-register".into())
            .spawn(move || {
                use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
                let outcome = handle
                    .global_shortcut()
                    .on_shortcut(MACOS_SHORTCUT, move |app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            trigger_emergency_stop(app.clone(), "shortcut");
                        }
                    })
                    .map_err(|error| error.to_string());
                let recorded = record_registration_result(MACOS_SHORTCUT_DISPLAY, outcome);
                if recorded.conflict {
                    log::warn!(
                        "[cua-killswitch] shortcut collision for {}: {}",
                        recorded.shortcut,
                        recorded.detail.as_deref().unwrap_or("unknown")
                    );
                } else {
                    log::info!("[cua-killswitch] registered {}", recorded.shortcut);
                }
                set_state(recorded.clone());
                let _ = handle.emit_to("main", "cua-killswitch-status", &recorded);
            });
        if let Err(error) = spawned {
            let recorded = record_registration_result(
                MACOS_SHORTCUT_DISPLAY,
                Err(format!("spawn_failed: {error}")),
            );
            log::warn!("[cua-killswitch] failed to spawn registration thread: {error}");
            set_state(recorded.clone());
            let _ = app.emit_to("main", "cua-killswitch-status", &recorded);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let recorded = default_state_for_current_os();
        set_state(recorded.clone());
        let _ = app.emit_to("main", "cua-killswitch-status", &recorded);
    }
}

/// Runs the direct Rust kill switch (`< 1 s`), guarded against repeated presses.
fn execute_emergency_stop(app: &AppHandle, source: &'static str) -> Result<(), String> {
    if STOP_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(());
    }
    let _guard = InFlightGuard;
    let shortcut = display_shortcut();
    let stop_result = match app.try_state::<Arc<super::proxy::State>>() {
        Some(state) => super::proxy::invoke_with_timeout(
            state.inner(),
            "cua_stop",
            json!({ "revokeDaemon": true }),
            KILLSWITCH_STOP_TIMEOUT,
        )
        .map(|_| ())
        .map_err(|err| err.to_string()),
        None => Err("engine_unavailable".into()),
    };

    let outcome = resolve_stop_outcome(stop_result);
    if outcome.clear_ui {
        super::cua_hud::hide(app);
        super::tray::set_cua_active(app, false);
    } else if let Some(err) = outcome.error.as_deref() {
        log::warn!("[cua-killswitch] cua_stop failed ({source}): {err}");
    }

    let payload = json!({
        "shortcut": shortcut,
        "stopped": outcome.stopped,
        "source": source,
        "error": outcome.error,
    });
    // Strictly target "main" so killswitch state never broadcasts to "cua-hud" (`Sec-B1`).
    let _ = app.emit_to("main", "cua-killswitch-fired", payload);
    match outcome.error {
        None => Ok(()),
        Some(err) => Err(err),
    }
}

/// Executes the direct Rust kill switch path (`< 1 s`), bypassing JS/WebView.
pub(super) fn trigger_emergency_stop(app: AppHandle, source: &'static str) {
    let spawned = std::thread::Builder::new()
        .name("cua-killswitch".into())
        .spawn(move || {
            let _ = execute_emergency_stop(&app, source);
        });
    if let Err(error) = spawned {
        log::warn!("[cua-killswitch] failed to spawn stop thread: {error}");
    }
}

#[tauri::command]
pub(super) async fn cua_hud_stop(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || execute_emergency_stop(&app, "hud"))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(super) fn cua_killswitch_status() -> KillSwitchState {
    current_state()
}

#[tauri::command]
pub(super) fn cua_focus_main(app: AppHandle, task_id: Option<String>) {
    super::tray::show_window(&app);
    if let Some(id) = task_id.filter(|v| !v.trim().is_empty()) {
        let _ = app.emit_to("main", "cua-focus-task", json!({ "taskId": id }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_shortcut_mapping_activates_macos_and_reserves_windows() {
        let mac = shortcut_spec_for_os("macos");
        assert_eq!(mac.accelerator, MACOS_SHORTCUT);
        assert_eq!(mac.display, MACOS_SHORTCUT_DISPLAY);
        assert!(mac.active_wave_1);

        let win = shortcut_spec_for_os("windows");
        assert_eq!(win.accelerator, WINDOWS_RESERVED_SHORTCUT);
        assert_eq!(win.display, WINDOWS_RESERVED_SHORTCUT_DISPLAY);
        assert!(!win.active_wave_1);

        let linux = shortcut_spec_for_os("linux");
        assert!(linux.accelerator.is_empty());
        assert!(!linux.active_wave_1);
    }

    #[test]
    fn collision_is_preserved_and_never_swallowed() {
        let ok = record_registration_result(MACOS_SHORTCUT_DISPLAY, Ok(()));
        assert!(ok.registered);
        assert!(!ok.conflict);
        assert_eq!(ok.detail, None);
        assert!(ok.supported);

        let collision = record_registration_result(
            MACOS_SHORTCUT_DISPLAY,
            Err("hotkey already registered by another app".into()),
        );
        assert!(!collision.registered);
        assert!(collision.conflict);
        assert_eq!(
            collision.detail.as_deref(),
            Some("hotkey already registered by another app")
        );
        assert_eq!(collision.shortcut, MACOS_SHORTCUT_DISPLAY);
        assert!(collision.supported);
    }

    #[test]
    fn failed_emergency_stop_keeps_hud_and_tray_visible() {
        let ok = resolve_stop_outcome(Ok(()));
        assert!(ok.stopped);
        assert!(ok.clear_ui);
        assert_eq!(ok.error, None);

        let failed = resolve_stop_outcome(Err("timeout".into()));
        assert!(!failed.stopped);
        assert!(!failed.clear_ui);
        assert_eq!(failed.error.as_deref(), Some("timeout"));
    }
}
