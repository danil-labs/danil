//! Lo que pasa antes de tener motor, con la ventana ya abierta: conectar con el motor
//! y esperar a la versión anterior si sigue con turnos. El arranque y la reutilización
//! son de `engine::ensure`.
use super::{engine, proxy};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Condvar, Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};
use terminus_engine_client::Client;

// Una ventana que no puede arrancar (sin WebView2, ejecutable roto) sale antes.
const HANDOVER_WITHIN: Duration = Duration::from_secs(2);

#[derive(Serialize, Clone, PartialEq)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum Phase {
    Connecting,
    Ready,
    /// La versión anterior sigue con turnos; el motor nuevo entra en cuanto los termine.
    Previous {
        tasks: Option<u64>,
        stopping: bool,
    },
    Failed {
        code: String,
        log: PathBuf,
        data: PathBuf,
    },
}

pub struct Launcher {
    paths: Option<engine::Paths>,
    phase: Mutex<Phase>,
    consent: (Mutex<bool>, Condvar),
    app: OnceLock<tauri::AppHandle>,
}

impl Launcher {
    /// Una ventana que ya tiene motor.
    pub fn ready(paths: Option<engine::Paths>) -> Self {
        Self::new(paths, Phase::Ready)
    }
    /// Una ventana que todavía no tiene motor y lo busca o lo lanza en segundo plano.
    pub fn connecting(paths: engine::Paths) -> Self {
        Self::new(Some(paths), Phase::Connecting)
    }
    fn new(paths: Option<engine::Paths>, phase: Phase) -> Self {
        Self {
            paths,
            phase: Mutex::new(phase),
            consent: (Mutex::new(false), Condvar::new()),
            app: OnceLock::new(),
        }
    }
    pub fn window(&self) -> Option<PathBuf> {
        self.paths.as_ref().map(|paths| paths.window.clone())
    }
    fn set(&self, phase: Phase) {
        let mut current = self.phase.lock().unwrap_or_else(|p| p.into_inner());
        if *current == phase {
            return;
        }
        *current = phase.clone();
        drop(current);
        if let Some(app) = self.app.get() {
            let _ = app.emit("launcher", &phase);
        }
    }
    // Un clic solo vale para la pantalla que lo pide.
    fn ask(&self, phase: Phase) {
        *self.consent.0.lock().unwrap_or_else(|p| p.into_inner()) = false;
        self.set(phase);
    }
    fn phase(&self) -> Phase {
        self.phase.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }
    fn consented(&self, within: Duration) -> bool {
        let (flag, signal) = &self.consent;
        let given = flag.lock().unwrap_or_else(|p| p.into_inner());
        let (mut given, _) = signal
            .wait_timeout_while(given, within, |given| !*given)
            .unwrap_or_else(|p| p.into_inner());
        std::mem::take(&mut *given)
    }
    fn wait_consent(&self) {
        while !self.consented(Duration::from_secs(3600)) {}
    }
}

pub fn start(app: tauri::AppHandle, launcher: Arc<Launcher>) {
    let _ = launcher.app.set(app.clone());
    let Some(paths) = launcher.paths.clone() else {
        return;
    };
    let _ = std::thread::Builder::new()
        .name("launcher".into())
        .spawn(move || {
            if launcher.phase() == Phase::Connecting {
                connect(&app, &launcher, &paths);
            }
            watch(&launcher, &paths);
        });
}

#[tauri::command]
pub(super) fn launcher_state(launcher: tauri::State<'_, Arc<Launcher>>) -> Phase {
    launcher.phase()
}

#[tauri::command]
pub(super) fn launcher_continue(launcher: tauri::State<'_, Arc<Launcher>>) {
    let (flag, signal) = &launcher.consent;
    *flag.lock().unwrap_or_else(|p| p.into_inner()) = true;
    signal.notify_all();
}

fn attach(app: &tauri::AppHandle, client: Client) {
    let state = Arc::new(proxy::State::new(Arc::new(client), true));
    if let Some(window) = app.get_window("main") {
        let _ = window.set_title(&super::title(app));
    }
    app.manage(state);
    let elapsed = super::desktop::STARTED
        .get()
        .map(|t| t.elapsed().as_millis() as u64)
        .unwrap_or_default();
    log::warn!("[tiempo] engine — {elapsed} ms");
}

/// Abre la ventana `exe` sin argumentos: una de otra versión rechaza los que no conoce.
pub(super) fn open_window(exe: &Path) -> Option<Child> {
    // proceso largo: a propósito. La otra ventana reemplaza a esta y la sobrevive.
    let mut command = Command::new(exe);
    if let Some(dir) = exe.parent() {
        command.current_dir(dir);
    }
    crate::util::no_console_window(&mut command)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    match engine::spawn_detached(&mut command) {
        Ok((child, _)) => {
            log::info!("[launcher] opened {} pid={}", exe.display(), child.id());
            Some(child)
        }
        Err(error) => {
            log::error!("[launcher] {} did not open: {error}", exe.display());
            None
        }
    }
}

/// Deja el sitio a `window` y sale. Sin contestar como instancia, la otra no le pide que
/// se muestre; si se cierra enseguida, esta se queda y espera.
fn hand_over(app: &tauri::AppHandle, window: Option<PathBuf>) -> bool {
    let Some(window) = window else {
        return false;
    };
    super::instance::exiting();
    let Some(mut child) = open_window(&window) else {
        super::instance::stay();
        return false;
    };
    let deadline = Instant::now() + HANDOVER_WITHIN;
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            log::error!("[launcher] {} exited at once: {status}", window.display());
            super::instance::stay();
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    if let Some(main) = app.get_window("main") {
        let _ = main.hide();
    }
    app.exit(0);
    true
}

/// El motor vivo de la raíz o uno recién lanzado, con la ventana ya pintando.
fn connect(app: &tauri::AppHandle, launcher: &Launcher, paths: &engine::Paths) {
    loop {
        let selected = engine::ensure(paths);
        if let Err(error) = &selected {
            // Esta ventana quedó apartada y su motor ya no está: entra la instalada, con el suyo.
            if error.code == "window_replaced" && hand_over(app, super::update::installed_window())
            {
                return;
            }
            if error.code == "previous_engine_busy" {
                let tasks = error.detail["turns"].as_u64().filter(|n| *n > 0);
                // La ventana anterior sigue con su motor hasta que termine; la espera es si no está.
                if !matches!(launcher.phase(), Phase::Previous { .. }) {
                    let window = error.detail["pid"]
                        .as_u64()
                        .and_then(|pid| u32::try_from(pid).ok())
                        .and_then(super::update::previous_window);
                    if hand_over(app, window) {
                        return;
                    }
                }
                let waiting = Phase::Previous {
                    tasks,
                    stopping: false,
                };
                // «Actualizar ya» solo vale para esta pantalla: al entrar se olvida un clic anterior.
                if matches!(launcher.phase(), Phase::Previous { .. }) {
                    launcher.set(waiting);
                } else {
                    launcher.ask(waiting);
                }
                if launcher.consented(Duration::from_secs(2)) {
                    launcher.set(Phase::Previous {
                        tasks,
                        stopping: true,
                    });
                    if let Err(error) = engine::force_previous(paths) {
                        log::error!("[launcher] previous engine did not stop: {}", error.code);
                    }
                }
                continue;
            }
        }
        match selected.and_then(|selection| super::connect(&selection)) {
            Ok(client) => {
                attach(app, client);
                launcher.set(Phase::Ready);
                return;
            }
            Err(error) => {
                log::error!("[launcher] engine did not start: {}", error.code);
                launcher.ask(Phase::Failed {
                    code: error.code,
                    log: paths.launch_log.clone(),
                    data: paths.data.clone(),
                });
                launcher.wait_consent();
                launcher.set(Phase::Connecting);
            }
        }
    }
}

/// Vigila si el motor vivo fue reemplazado por una actualización y lo retira cuando quede libre.
fn watch(launcher: &Launcher, paths: &engine::Paths) {
    loop {
        if launcher.phase() == Phase::Ready {
            let connected = launcher
                .app
                .get()
                .is_some_and(|app| app.try_state::<Arc<proxy::State>>().is_some());
            if connected {
                engine::retire_if_replaced(paths);
            }
        }
        std::thread::sleep(Duration::from_secs(15));
    }
}

#[cfg(test)]
mod tests {
    use super::Phase;
    use serde_json::json;
    use std::path::PathBuf;

    #[test]
    fn ready_and_connecting_phases_serialize_without_legacy_fields() {
        assert_eq!(
            serde_json::to_value(Phase::Ready).unwrap(),
            json!({"phase": "ready"})
        );
        assert_eq!(
            serde_json::to_value(Phase::Connecting).unwrap(),
            json!({"phase": "connecting"})
        );
        assert_eq!(
            serde_json::to_value(Phase::Previous {
                tasks: Some(2),
                stopping: false,
            })
            .unwrap(),
            json!({"phase": "previous", "tasks": 2, "stopping": false})
        );
        assert_eq!(
            serde_json::to_value(Phase::Failed {
                code: "authority_incompatible".into(),
                log: PathBuf::from("/tmp/engine-launch.log"),
                data: PathBuf::from("/tmp/data"),
            })
            .unwrap(),
            json!({
                "phase": "failed",
                "code": "authority_incompatible",
                "log": "/tmp/engine-launch.log",
                "data": "/tmp/data",
            })
        );
    }
}
