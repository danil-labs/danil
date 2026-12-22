//! Segundo plano: la ventana se oculta y un icono junto al reloj (barra de menús
//! en macOS) dice qué sigue trabajando y deja abrir, detener o salir. Los textos
//! llegan traducidos del front, que es quien tiene el catálogo.
use serde::Deserialize;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};

const ID: &str = "danil-background";
/// El isotipo en una sola tinta (`icons/src/tray.svg`) a 22 pt @2x.
#[cfg(target_os = "macos")]
const MENU_BAR_ICON: &[u8] = include_bytes!("../../icons/tray@2x.png");
pub(super) static FRONT_READY: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);
static CUA_ACTIVE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Se ocultó desde pantalla completa: al volver la recupera.
#[cfg(target_os = "macos")]
static HID_FULLSCREEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Cada `show_window` lo sube: una salida de pantalla completa pendiente ya no oculta.
#[cfg(target_os = "macos")]
static SHOWN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// AppKit ya mandó `windowDidExitFullScreen`.
#[cfg(target_os = "macos")]
static SPACE_LEFT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Hay una salida en curso. Otro cierre no vuelve a alternar el espacio.
#[cfg(target_os = "macos")]
static LEAVING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Cerraron de nuevo mientras la ventana volvía a mostrarse.
#[cfg(target_os = "macos")]
static HIDE_WANTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// Un turno después del aviso, fuera del callback de AppKit.
#[cfg(any(test, target_os = "macos"))]
const EXIT_SETTLE_MS: u64 = 80;
/// Sin máscara y sin aviso: espera larga y luego oculta.
#[cfg(any(test, target_os = "macos"))]
const BLIND_HIDE_MS: u64 = 2_000;
/// Con el espacio todavía activo no se oculta.
#[cfg(any(test, target_os = "macos"))]
const EXIT_GIVE_UP_MS: u64 = 5_000;

#[derive(Deserialize, Clone, PartialEq, Eq)]
pub(super) struct Labels {
    tooltip: String,
    header: String,
    open: String,
    stop_all: String,
    quit: String,
}

#[derive(Deserialize, Clone, PartialEq, Eq)]
pub(super) struct Item {
    title: String,
}

/// `get_window`: con un sitio abierto la ventana tiene varias vistas y
/// `get_webview_window` ya no la devuelve.
pub(super) fn show_window(app: &AppHandle) {
    if let Some(window) = app.get_window("main") {
        #[cfg(target_os = "macos")]
        SHOWN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let _ = window.show();
        let _ = window.unminimize();
        #[cfg(target_os = "macos")]
        if HID_FULLSCREEN.swap(false, std::sync::atomic::Ordering::SeqCst) {
            let _ = window.set_fullscreen(true);
        }
        let _ = window.set_focus();
    }
}

fn menu(
    app: &AppHandle,
    labels: &Labels,
    items: &[Item],
    cua_active: bool,
) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(
        app,
        "tray-header",
        &labels.header,
        false,
        None::<&str>,
    )?)?;
    for (index, item) in items.iter().enumerate() {
        let id = format!("tray-item-{index}");
        menu.append(&MenuItem::with_id(
            app,
            id,
            &item.title,
            false,
            None::<&str>,
        )?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    if cua_active {
        let cua_stop = super::startup::phrase(super::util::Frase::new("shell.tray.cua_stop"));
        menu.append(&MenuItem::with_id(
            app,
            "tray-cua-stop",
            &cua_stop,
            true,
            None::<&str>,
        )?)?;
    }
    menu.append(&MenuItem::with_id(
        app,
        "tray-open",
        &labels.open,
        true,
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        "tray-stop-all",
        &labels.stop_all,
        !items.is_empty(),
        None::<&str>,
    )?)?;
    menu.append(&MenuItem::with_id(
        app,
        "tray-quit",
        &labels.quit,
        true,
        None::<&str>,
    )?)?;
    Ok(menu)
}

/// `NSWindowStyleMaskFullScreen` sigue puesto: ocultar deja ese espacio en negro.
#[cfg(any(test, target_os = "macos"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum HidePlan {
    Immediate,
    Leave { saw_full: bool },
}

#[cfg(any(test, target_os = "macos"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LeaveStep {
    Wait,
    Hide,
    Cancel,
    GiveUp,
}

#[cfg(any(test, target_os = "macos"))]
struct LeaveWatch {
    shown: u64,
    left_at: Option<u64>,
}

#[cfg(any(test, target_os = "macos"))]
impl LeaveWatch {
    fn new(shown: u64) -> Self {
        Self {
            shown,
            left_at: None,
        }
    }

    /// `left`: AppKit ya salió del espacio.
    fn tick(
        &mut self,
        elapsed_ms: u64,
        shown: u64,
        hide_wanted: bool,
        left: bool,
        allow_blind_hide: bool,
    ) -> LeaveStep {
        if shown != self.shown {
            if !hide_wanted {
                return LeaveStep::Cancel;
            }
            self.shown = shown;
            self.left_at = None;
        }
        if left && self.left_at.is_none() {
            self.left_at = Some(elapsed_ms);
        }
        if let Some(at) = self.left_at {
            if elapsed_ms.saturating_sub(at) >= EXIT_SETTLE_MS {
                return LeaveStep::Hide;
            }
            return LeaveStep::Wait;
        }
        if allow_blind_hide && elapsed_ms >= BLIND_HIDE_MS {
            return LeaveStep::Hide;
        }
        if elapsed_ms >= EXIT_GIVE_UP_MS {
            return LeaveStep::GiveUp;
        }
        LeaveStep::Wait
    }
}

#[cfg(any(test, target_os = "macos"))]
fn hide_plan(mask_fullscreen: Option<bool>, tao_fullscreen: bool) -> HidePlan {
    match mask_fullscreen {
        Some(true) => HidePlan::Leave { saw_full: true },
        None if tao_fullscreen => HidePlan::Leave { saw_full: false },
        _ => HidePlan::Immediate,
    }
}

/// El icono existe antes del webview; el front después actualiza su idioma y estado.
pub(super) fn initialize(app: &AppHandle) -> Result<(), String> {
    use super::{startup::phrase, util::Frase};
    update(
        app,
        &Labels {
            tooltip: phrase(Frase::new("shell.tray.unknown")),
            header: phrase(Frase::new("shell.tray.unknown")),
            open: phrase(Frase::new("shell.tray.open")),
            stop_all: phrase(Frase::new("shell.tray.stop_all")),
            quit: phrase(Frase::new("shell.tray.quit")),
        },
        &[],
    )
}

pub(super) fn hide_window(app: &AppHandle) -> Result<(), String> {
    if app.tray_by_id(ID).is_none() {
        initialize(app)?;
    }
    if let Some(window) = app.get_window("main") {
        // Ocultar con el espacio de pantalla completa activo deja la pantalla en negro.
        #[cfg(target_os = "macos")]
        {
            let mask = native_fullscreen(&window);
            let tao = window.is_fullscreen().unwrap_or(false);
            if let HidePlan::Leave { saw_full } = hide_plan(mask, tao) {
                begin_leave(app, &window, saw_full, tao);
                return Ok(());
            }
        }
        window.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// `toggleFullScreen:` dentro de `windowShouldClose` no corre: va al runloop siguiente.
#[cfg(target_os = "macos")]
fn begin_leave(app: &AppHandle, window: &tauri::Window, saw_full: bool, tao: bool) {
    use std::sync::atomic::Ordering;
    if LEAVING.swap(true, Ordering::SeqCst) {
        HIDE_WANTED.store(true, Ordering::SeqCst);
        return;
    }
    HID_FULLSCREEN.store(true, Ordering::SeqCst);
    SPACE_LEFT.store(false, Ordering::SeqCst);
    let observer = arm_exit_observer(window);
    let trust_tao = saw_full && tao;
    if saw_full {
        if !defer_fullscreen_toggle(window) {
            log::warn!("[tray] fullscreen toggle was not scheduled");
        }
    } else if let Err(error) = window.set_fullscreen(false) {
        log::warn!("[tray] fullscreen exit failed: {error}");
    }
    if !observer && !trust_tao {
        log::warn!("[tray] fullscreen exit has no AppKit signal");
    }
    let shown = SHOWN.load(Ordering::SeqCst);
    let app = app.clone();
    std::thread::spawn(move || watch_leave(app, shown, trust_tao, observer, saw_full));
}

#[cfg(target_os = "macos")]
fn watch_leave(app: AppHandle, shown: u64, trust_tao: bool, observer: bool, saw_full: bool) {
    use std::sync::atomic::Ordering;
    let mut watch = LeaveWatch::new(shown);
    let started = std::time::Instant::now();
    // Con la máscara puesta, un temporizador ocultaría el espacio en negro.
    let allow_blind_hide = !saw_full && !observer;
    loop {
        let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        let shown_now = SHOWN.load(Ordering::SeqCst);
        let hide_wanted = HIDE_WANTED.swap(false, Ordering::SeqCst);
        let tao_now = if trust_tao {
            app.get_window("main")
                .and_then(|window| window.is_fullscreen().ok())
        } else {
            None
        };
        let left = SPACE_LEFT.load(Ordering::SeqCst) || matches!(tao_now, Some(false));
        match watch.tick(elapsed, shown_now, hide_wanted, left, allow_blind_hide) {
            LeaveStep::Wait => std::thread::sleep(std::time::Duration::from_millis(40)),
            LeaveStep::Hide => {
                if SHOWN.load(Ordering::SeqCst) == watch.shown {
                    if let Some(window) = app.get_window("main") {
                        let _ = window.hide();
                    }
                }
                finish_leave(false);
                return;
            }
            LeaveStep::Cancel => {
                if HIDE_WANTED.swap(false, Ordering::SeqCst) {
                    watch = LeaveWatch::new(SHOWN.load(Ordering::SeqCst));
                    continue;
                }
                finish_leave(false);
                return;
            }
            LeaveStep::GiveUp => {
                log::warn!("[tray] fullscreen exit timed out");
                finish_leave(true);
                return;
            }
        }
    }
}

#[cfg(target_os = "macos")]
fn finish_leave(give_up: bool) {
    use std::sync::atomic::Ordering;
    if give_up {
        HID_FULLSCREEN.store(false, Ordering::SeqCst);
    }
    HIDE_WANTED.store(false, Ordering::SeqCst);
    LEAVING.store(false, Ordering::SeqCst);
}

/// `NSWindowStyleMaskFullScreen` (`1 << 14`). Tao la baja antes de que el espacio se vaya.
#[cfg(target_os = "macos")]
fn native_fullscreen(window: &tauri::Window) -> Option<bool> {
    use objc2::runtime::AnyObject;
    const FULLSCREEN_MASK: usize = 1 << 14;
    let ptr = window.ns_window().ok()?;
    if ptr.is_null() {
        return None;
    }
    let mask: usize = unsafe {
        let ns = &*ptr.cast::<AnyObject>();
        objc2::msg_send![ns, styleMask]
    };
    Some(mask & FULLSCREEN_MASK != 0)
}

#[cfg(target_os = "macos")]
fn defer_fullscreen_toggle(window: &tauri::Window) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};
    let Ok(ptr) = window.ns_window() else {
        return false;
    };
    if ptr.is_null() {
        return false;
    }
    unsafe {
        let ns = &*ptr.cast::<AnyObject>();
        let _: () = msg_send![
            ns,
            performSelector: sel!(toggleFullScreen:),
            withObject: ns,
            afterDelay: 0.05_f64
        ];
    }
    true
}

#[cfg(target_os = "macos")]
extern "C-unwind" fn fullscreen_did_exit(
    _this: &objc2::runtime::AnyObject,
    _cmd: objc2::runtime::Sel,
    _note: *mut objc2::runtime::AnyObject,
) {
    SPACE_LEFT.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[cfg(target_os = "macos")]
fn arm_exit_observer(window: &tauri::Window) -> bool {
    use objc2::runtime::{AnyClass, AnyObject, ClassBuilder};
    use objc2::{msg_send, sel};
    use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};

    static READY: AtomicBool = AtomicBool::new(false);
    static OBSERVER: AtomicPtr<AnyObject> = AtomicPtr::new(std::ptr::null_mut());
    if READY.load(Ordering::SeqCst) {
        return !OBSERVER.load(Ordering::SeqCst).is_null();
    }

    let Some(nsobject) = AnyClass::get(c"NSObject") else {
        return false;
    };
    let class = if let Some(existing) = AnyClass::get(c"DanilFullscreenExit") {
        existing
    } else {
        let Some(mut builder) = ClassBuilder::new(c"DanilFullscreenExit", nsobject) else {
            return false;
        };
        unsafe {
            builder.add_method(
                sel!(windowDidExitFullScreen:),
                fullscreen_did_exit as extern "C-unwind" fn(_, _, _),
            );
        }
        builder.register()
    };

    let allocated: *mut AnyObject = unsafe { msg_send![class, alloc] };
    if allocated.is_null() {
        return false;
    }
    let observer: *mut AnyObject = unsafe { msg_send![allocated, init] };
    if observer.is_null() {
        return false;
    }
    let Some(nsstring) = AnyClass::get(c"NSString") else {
        return false;
    };
    let Some(center_cls) = AnyClass::get(c"NSNotificationCenter") else {
        return false;
    };
    let name: *mut AnyObject = unsafe {
        msg_send![nsstring, stringWithUTF8String: c"NSWindowDidExitFullScreenNotification".as_ptr()]
    };
    let center: *mut AnyObject = unsafe { msg_send![center_cls, defaultCenter] };
    let Ok(window_ptr) = window.ns_window() else {
        return false;
    };
    if name.is_null() || center.is_null() || window_ptr.is_null() {
        return false;
    }
    unsafe {
        let _: () = msg_send![
            &*center,
            addObserver: &*observer,
            selector: sel!(windowDidExitFullScreen:),
            name: &*name,
            object: &*window_ptr.cast::<AnyObject>()
        ];
    }
    OBSERVER.store(observer, Ordering::SeqCst);
    READY.store(true, Ordering::SeqCst);
    true
}

/// Lo último que se pintó en la bandeja: la ventana repite el mismo menú cada pocos segundos.
static SHOWN_MENU: std::sync::Mutex<Option<(Labels, Vec<Item>, bool)>> =
    std::sync::Mutex::new(None);

fn payload_has_active_cua_sessions(payload: &serde_json::Value) -> bool {
    payload
        .get("active_sessions")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|sessions| !sessions.is_empty())
}

pub(super) fn on_cua_state_changed(app: &AppHandle, payload: &serde_json::Value) {
    set_cua_active(app, payload_has_active_cua_sessions(payload));
}

pub(super) fn set_cua_active(app: &AppHandle, active: bool) {
    let prev = CUA_ACTIVE.swap(active, std::sync::atomic::Ordering::SeqCst);
    if prev == active {
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let snapshot = SHOWN_MENU
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
            .map(|(labels, items, _)| (labels.clone(), items.clone()));
        if let Some((labels, items)) = snapshot {
            let _ = update(&handle, &labels, &items);
        }
    });
}

fn update(app: &AppHandle, labels: &Labels, items: &[Item]) -> Result<(), String> {
    let cua_active = CUA_ACTIVE.load(std::sync::atomic::Ordering::SeqCst);
    let mut shown = SHOWN_MENU.lock().unwrap_or_else(|p| p.into_inner());
    let tray = app.tray_by_id(ID);
    if tray.is_some() && unchanged(shown.as_ref(), labels, items, cua_active) {
        return Ok(());
    }
    let menu = menu(app, labels, items, cua_active).map_err(|error| error.to_string())?;
    if let Some(tray) = tray {
        tray.set_menu(Some(menu))
            .map_err(|error| error.to_string())?;
        tray.set_tooltip(Some(&labels.tooltip))
            .map_err(|error| error.to_string())?;
    } else {
        let mut builder = TrayIconBuilder::with_id(ID)
            .menu(&menu)
            .tooltip(&labels.tooltip)
            .show_menu_on_left_click(true)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "tray-open" => show_window(app),
                "tray-cua-stop" => {
                    super::cua_killswitch::trigger_emergency_stop(app.clone(), "tray");
                }
                "tray-stop-all" => {
                    show_window(app);
                    let _ = app.emit("tray-stop-all", ());
                }
                "tray-quit" => super::desktop::request_quit(app),
                _ => {}
            });
        // macOS tiñe la imagen plantilla según el tema, como a los demás iconos de la barra.
        #[cfg(target_os = "macos")]
        {
            builder = builder
                .icon(
                    tauri::image::Image::from_bytes(MENU_BAR_ICON)
                        .map_err(|error| error.to_string())?,
                )
                .icon_as_template(true);
        }
        #[cfg(not(target_os = "macos"))]
        if let Some(icon) = app.default_window_icon() {
            builder = builder.icon(icon.clone());
        }
        builder.build(app).map_err(|error| error.to_string())?;
    }
    *shown = Some((labels.clone(), items.to_vec(), cua_active));
    Ok(())
}

fn unchanged(
    shown: Option<&(Labels, Vec<Item>, bool)>,
    labels: &Labels,
    items: &[Item],
    cua_active: bool,
) -> bool {
    shown.is_some_and(|(l, i, c)| l == labels && i.as_slice() == items && *c == cua_active)
}

#[tauri::command]
pub(super) fn window_to_background(
    app: AppHandle,
    labels: Labels,
    items: Vec<Item>,
) -> Result<(), String> {
    update(&app, &labels, &items)?;
    hide_window(&app)
}

#[tauri::command]
pub(super) fn tray_update(app: AppHandle, labels: Labels, items: Vec<Item>) -> Result<(), String> {
    FRONT_READY.store(true, std::sync::atomic::Ordering::SeqCst);
    update(&app, &labels, &items)
}

/// Sale el cliente; el motor conserva su propia política de cierre y su trabajo.
#[tauri::command]
pub(super) fn quit_completely(app: AppHandle) {
    super::instance::exiting();
    app.exit(0);
}

/// Reinicio de la app: la ventana que sale deja de contestar a la que la reemplaza.
#[tauri::command]
pub(super) fn restart_app(app: AppHandle) {
    super::instance::exiting();
    // La ventana anterior que se abrió desde `old_*` reiniciaría en sí misma: abre la instalada.
    if super::legacy::set_aside(std::process::id()) {
        let opened = super::update::installed_window()
            .and_then(|window| super::launcher::open_window(&window));
        if opened.is_some() {
            app.exit(0);
            return;
        }
    }
    app.restart();
}

/// Una tarea terminó o necesita a la persona. Con la ventana fuera de la pantalla
/// sale un aviso del sistema; a la vista solo parpadea, y solo si la necesita. Con
/// foco responde `focused` y el aviso lo pinta la ventana.
#[tauri::command]
pub(super) fn tray_notify(
    app: AppHandle,
    title: String,
    body: String,
    needs_you: bool,
    key: String,
) -> Result<&'static str, String> {
    #[cfg(not(windows))]
    use tauri_plugin_notification::NotificationExt;
    // El foco lo dice la ventana nativa: el del documento no ve el de las vistas hijas.
    if let Some(window) = app.get_window("main") {
        let on_screen =
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false);
        let focused = in_front(&window);
        log::info!("[aviso] needs_you={needs_you} on_screen={on_screen} focused={focused}");
        if on_screen && focused {
            return Ok("focused");
        }
        if on_screen {
            if needs_you {
                let _ =
                    window.request_user_attention(Some(tauri::UserAttentionType::Informational));
                return Ok("flash");
            }
            return Ok("none");
        }
    }
    #[cfg(windows)]
    {
        windows_toast(&app, &title, &body, &key);
        Ok("system")
    }
    #[cfg(not(windows))]
    {
        // Fuera de Windows el plugin no avisa del clic.
        let _ = key;
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map(|()| "system")
            .map_err(|error| error.to_string())
    }
}

/// En Windows `is_focused` dice que no cuando el foco está dentro del WebView2;
/// la ventana del frente sí lo sabe.
fn in_front(window: &tauri::Window) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetAncestor, GetForegroundWindow, GA_ROOT,
        };
        if let Ok(hwnd) = window.hwnd() {
            let front = unsafe { GetAncestor(GetForegroundWindow(), GA_ROOT) };
            return !front.is_null() && front == hwnd.0;
        }
    }
    window.is_focused().unwrap_or(false)
}

/// Esquema con el que Windows abre `danil-desktop.exe` al pulsar un aviso, aunque ya
/// esté en el centro de notificaciones; la ventana abierta recibe la tarea.
pub(super) const NOTICE_SCHEME: &str = "danil-notice";
/// Esquema anterior aceptado durante la transición (hasta Ola C-1).
pub(super) const LEGACY_NOTICE_SCHEME: &str = "terminus-notice";
#[cfg(any(windows, test))]
pub(super) const NOTICE_SCHEMES: [&str; 2] = [NOTICE_SCHEME, LEGACY_NOTICE_SCHEME];

fn strip_notice_scheme(arg: &str) -> Option<&str> {
    let (scheme, rest) = arg.split_once(':')?;
    (scheme.eq_ignore_ascii_case(NOTICE_SCHEME)
        || scheme.eq_ignore_ascii_case(LEGACY_NOTICE_SCHEME))
    .then_some(rest)
}

/// Whitelist cerrada de claves de aviso (`<espacio>/<tarea>` o `<espacio>/<maquina>~<tarea>`):
/// hasta 200 caracteres ASCII `[A-Za-z0-9\-_/~:]`, sin `..` ni segmentos vacíos.
pub(super) fn valid_notice_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 200
        && !key.contains("..")
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_/~:".contains(c))
        && key.split('/').all(|segment| !segment.is_empty())
}

/// Cualquier enlace del aviso, aunque su clave no se entienda: nunca es una selección de motor.
pub(super) fn is_notice(arg: &std::ffi::OsStr) -> bool {
    arg.to_str().and_then(strip_notice_scheme).is_some()
}

/// La clave del aviso en `danil-notice://open?key=<espacio>/<tarea>`; Windows
/// normaliza el enlace antes de lanzarlo y llega como `open/?key=`.
pub(super) fn notice_key(arg: &std::ffi::OsStr) -> Option<String> {
    let rest = strip_notice_scheme(arg.to_str()?)?.strip_prefix("//open")?;
    let key = rest
        .strip_prefix('/')
        .unwrap_or(rest)
        .strip_prefix("?key=")?
        .trim_end_matches('/');
    valid_notice_key(key).then(|| key.to_owned())
}

#[cfg(any(windows, test))]
fn notice_scheme_command(exe: &std::path::Path) -> Option<String> {
    let path = exe.to_str()?;
    if path.is_empty() || path.contains('"') || path.chars().any(char::is_control) {
        return None;
    }
    Some(format!("\"{path}\" \"%1\""))
}

#[cfg(any(windows, test))]
fn notice_scheme_registry_entries(
    exe: &std::path::Path,
) -> Option<Vec<(String, Option<&'static str>, String)>> {
    let command = notice_scheme_command(exe)?;
    let mut entries = Vec::with_capacity(NOTICE_SCHEMES.len() * 3);
    for scheme in NOTICE_SCHEMES {
        let base = format!(r"Software\Classes\{scheme}");
        entries.push((base.clone(), None, "URL:Danil".to_owned()));
        entries.push((base.clone(), Some("URL Protocol"), String::new()));
        entries.push((format!(r"{base}\shell\open\command"), None, command.clone()));
    }
    Some(entries)
}

#[cfg(any(windows, test))]
fn build_windows_toast_xml(title: &str, body: &str, key: &str, can_launch: bool) -> String {
    let escape = |text: &str| {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
            .replace('"', "&quot;")
    };
    let launch = if can_launch && valid_notice_key(key) {
        let link = format!("{NOTICE_SCHEME}://open?key={key}");
        format!(r#" activationType="protocol" launch="{}""#, escape(&link))
    } else {
        String::new()
    };
    format!(
        r#"<toast{launch}><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#,
        escape(title),
        escape(body)
    )
}

#[cfg(windows)]
fn installed() -> bool {
    tauri::utils::platform::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.to_path_buf()))
        .is_some_and(|dir| !dir.ends_with("target/debug") && !dir.ends_with("target/release"))
}

/// Solo la copia instalada: una de desarrollo no se queda con los enlaces.
#[cfg(windows)]
pub(super) fn register_notice_scheme() {
    use windows_sys::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    if !installed() {
        return;
    }
    let Some(entries) = notice_scheme_registry_entries(&exe) else {
        log::warn!("[aviso] ruta de ejecutable rechazada al registrar esquemas de aviso");
        return;
    };
    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let set = |key_path: &str, name: Option<&str>, value: &str| {
        let (key, value) = (wide(key_path), wide(value));
        let name = name.map(wide);
        let name = name.as_ref().map_or(std::ptr::null(), |name| name.as_ptr());
        let size = (value.len() * 2) as u32;
        let status = unsafe {
            RegSetKeyValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name,
                REG_SZ,
                value.as_ptr().cast(),
                size,
            )
        };
        if status != 0 {
            log::warn!("[aviso] RegSetKeyValueW falló key={key_path} status={status}");
        }
    };
    for (key, name, value) in entries {
        set(&key, name, &value);
    }
}

#[cfg(windows)]
fn windows_toast(app: &AppHandle, title: &str, body: &str, key: &str) {
    // Sin instalar no hay AppUserModelID ni esquema registrados: avisa sin abrir nada.
    let is_installed = installed();
    if is_installed && !valid_notice_key(key) {
        log::warn!("[aviso] clave omitida en launch del toast de Windows");
    }
    let app_id = if is_installed {
        app.config().identifier.clone()
    } else {
        POWERSHELL_APP_ID.to_owned()
    };
    let xml = build_windows_toast_xml(title, body, key, is_installed);
    // Como el plugin: WinRT fuera del hilo de la ventana, que no publica el aviso.
    std::thread::spawn(move || match show_toast(&app_id, &xml) {
        Ok(()) => log::info!("[aviso] mostrado app_id={app_id}"),
        Err(error) => log::warn!("[aviso] no se pudo mostrar app_id={app_id}: {error}"),
    });
}

#[cfg(windows)]
const POWERSHELL_APP_ID: &str =
    "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

#[cfg(windows)]
fn show_toast(app_id: &str, xml: &str) -> windows::core::Result<()> {
    use windows::{
        core::HSTRING,
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
    };
    let document = XmlDocument::new()?;
    document.LoadXml(&HSTRING::from(xml))?;
    let toast = ToastNotification::CreateToastNotification(&document)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?.Show(&toast)
}

#[cfg(test)]
mod tests {
    use super::payload_has_active_cua_sessions;
    use super::{
        build_windows_toast_xml, hide_plan, is_notice, notice_key, notice_scheme_registry_entries,
        unchanged, valid_notice_key, HidePlan, Item, Labels, LeaveStep, LeaveWatch, BLIND_HIDE_MS,
        EXIT_GIVE_UP_MS, EXIT_SETTLE_MS, LEGACY_NOTICE_SCHEME, NOTICE_SCHEME, NOTICE_SCHEMES,
    };
    use std::ffi::OsStr;
    use std::path::Path;

    #[test]
    fn the_same_menu_is_not_rebuilt() {
        let labels = |tooltip: &str| Labels {
            tooltip: tooltip.into(),
            header: "h".into(),
            open: "o".into(),
            stop_all: "s".into(),
            quit: "q".into(),
        };
        let items = |titles: &[&str]| {
            titles
                .iter()
                .map(|t| Item { title: (*t).into() })
                .collect::<Vec<_>>()
        };
        let shown = (labels("Danil"), items(&["A"]), false);
        assert!(!unchanged(None, &labels("Danil"), &items(&["A"]), false));
        assert!(unchanged(
            Some(&shown),
            &labels("Danil"),
            &items(&["A"]),
            false
        ));
        assert!(!unchanged(
            Some(&shown),
            &labels("Danil"),
            &items(&["A"]),
            true
        ));
        assert!(!unchanged(
            Some(&shown),
            &labels("Danil"),
            &items(&["A", "B"]),
            false
        ));
        assert!(!unchanged(
            Some(&shown),
            &labels("Danil · 2"),
            &items(&["A"]),
            false
        ));
    }

    #[test]
    fn notice_link_keeps_its_key_after_windows_normalizes_it() {
        let key = |link: &str| notice_key(OsStr::new(link));
        let expected = Some("x647g4vc/880mmwzk".to_owned());
        let remote_keys = ["ws_1/cmp_1~880mmwzk", "ws_1/wsl:Ubuntu~s1"];
        for scheme in [
            NOTICE_SCHEME.to_owned(),
            NOTICE_SCHEME.to_ascii_uppercase(),
            LEGACY_NOTICE_SCHEME.to_owned(),
            LEGACY_NOTICE_SCHEME.to_ascii_uppercase(),
        ] {
            assert_eq!(
                key(&format!("{scheme}://open?key=x647g4vc/880mmwzk")),
                expected
            );
            assert_eq!(
                key(&format!("{scheme}://open/?key=x647g4vc/880mmwzk")),
                expected
            );
            assert_eq!(
                key(&format!("{scheme}://open/?key=x647g4vc/880mmwzk/")),
                expected
            );
            for remote in remote_keys {
                assert_eq!(
                    key(&format!("{scheme}://open?key={remote}")),
                    Some(remote.to_owned())
                );
                assert_eq!(
                    key(&format!("{scheme}://open/?key={remote}/")),
                    Some(remote.to_owned())
                );
            }
            for bad in [
                "a%20b", "a b", "a/../b", "a//b", "/a/b", "bad\"key", "bad<key", "bad>key",
                "bad&key", "bad'key", "bad\nkey",
            ] {
                assert_eq!(key(&format!("{scheme}://open?key={bad}")), None);
            }
            assert_eq!(
                key(&format!("{scheme}://open?key={}", "a".repeat(201))),
                None
            );
            assert!(is_notice(OsStr::new(&format!("{scheme}://otra"))));
        }
        assert!(!is_notice(OsStr::new("danil-notice-extra://open?key=a/b")));
        assert!(!is_notice(OsStr::new("x-danil-notice://open?key=a/b")));
        assert!(!is_notice(OsStr::new("--external-host")));
    }

    #[test]
    fn notice_registry_registers_both_schemes_and_rejects_unsafe_exe_paths() {
        let exe = Path::new(r"C:\Program Files\Danil\danil-desktop.exe");
        let entries = notice_scheme_registry_entries(exe).expect("valid exe path");
        assert_eq!(entries.len(), NOTICE_SCHEMES.len() * 3);
        for scheme in NOTICE_SCHEMES {
            let base = format!(r"Software\Classes\{scheme}");
            assert!(entries.contains(&(base.clone(), None, "URL:Danil".to_owned())));
            assert!(entries.contains(&(base.clone(), Some("URL Protocol"), String::new())));
            assert!(entries.contains(&(
                format!(r"{base}\shell\open\command"),
                None,
                r#""C:\Program Files\Danil\danil-desktop.exe" "%1""#.to_owned()
            )));
        }
        assert!(notice_scheme_registry_entries(Path::new(r#"C:\bad"path\danil.exe"#)).is_none());
        assert!(notice_scheme_registry_entries(Path::new("C:\\bad\npath\\danil.exe")).is_none());
        assert!(notice_scheme_registry_entries(Path::new("C:\\bad\rpath\\danil.exe")).is_none());
        assert!(notice_scheme_registry_entries(Path::new("")).is_none());
    }

    #[test]
    fn windows_toast_xml_validates_key_before_building_launch_uri() {
        for ok in [
            "x647g4vc/880mmwzk",
            "ws_1/cmp_1~880mmwzk",
            "ws_1/wsl:Ubuntu~s1",
        ] {
            assert!(valid_notice_key(ok), "{ok} should be valid");
            let xml = build_windows_toast_xml("T", "B", ok, true);
            assert!(
                xml.contains(&format!(
                    r#"activationType="protocol" launch="danil-notice://open?key={ok}""#
                )),
                "{xml}"
            );
        }
        let oversized = "a".repeat(201);
        for bad in [
            "",
            "a//b",
            "/a/b",
            "a/../b",
            "a b",
            "bad\"key",
            "bad<key",
            "bad>key",
            "bad&key",
            "bad'key",
            "bad\nkey",
            oversized.as_str(),
        ] {
            assert!(!valid_notice_key(bad), "{bad:?} should be rejected");
            let xml = build_windows_toast_xml("T", "B", bad, true);
            assert!(!xml.contains("launch="), "{bad:?} must omit launch: {xml}");
            assert!(
                !xml.contains("activationType="),
                "{bad:?} must omit activationType: {xml}"
            );
            assert!(
                xml.starts_with("<toast><visual>"),
                "{bad:?} must still render toast XML: {xml}"
            );
        }
        let uninstalled = build_windows_toast_xml("T", "B", "x647g4vc/880mmwzk", false);
        assert!(!uninstalled.contains("launch="));
    }

    #[test]
    fn fullscreen_close_does_not_hide_until_the_space_is_gone() {
        assert_eq!(
            hide_plan(Some(true), true),
            HidePlan::Leave { saw_full: true }
        );
        assert_eq!(
            hide_plan(Some(true), false),
            HidePlan::Leave { saw_full: true }
        );
        let mut watch = LeaveWatch::new(1);
        assert_eq!(watch.tick(900, 1, false, false, false), LeaveStep::Wait);
        assert_eq!(
            watch.tick(EXIT_GIVE_UP_MS, 1, false, false, false),
            LeaveStep::GiveUp
        );
    }

    #[test]
    fn fullscreen_close_hides_after_the_exit_signal() {
        let mut watch = LeaveWatch::new(4);
        assert_eq!(watch.tick(500, 4, false, true, false), LeaveStep::Wait);
        assert_eq!(
            watch.tick(500 + EXIT_SETTLE_MS, 4, false, true, false),
            LeaveStep::Hide
        );
    }

    #[test]
    fn windowed_close_hides_now() {
        assert_eq!(hide_plan(Some(false), true), HidePlan::Immediate);
        assert_eq!(hide_plan(None, false), HidePlan::Immediate);
    }

    #[test]
    fn showing_the_window_cancels_the_pending_hide() {
        let mut watch = LeaveWatch::new(2);
        assert_eq!(watch.tick(100, 3, false, false, false), LeaveStep::Cancel);
    }

    #[test]
    fn close_again_after_show_still_waits_for_the_space() {
        let mut watch = LeaveWatch::new(2);
        assert_eq!(watch.tick(100, 3, true, false, false), LeaveStep::Wait);
        assert_eq!(watch.tick(200, 3, false, true, false), LeaveStep::Wait);
        assert_eq!(
            watch.tick(200 + EXIT_SETTLE_MS, 3, false, true, false),
            LeaveStep::Hide
        );
    }

    #[test]
    fn unread_mask_can_hide_only_after_the_blind_delay() {
        assert_eq!(hide_plan(None, true), HidePlan::Leave { saw_full: false });
        let mut watch = LeaveWatch::new(1);
        assert_eq!(watch.tick(900, 1, false, false, true), LeaveStep::Wait);
        assert_eq!(
            watch.tick(BLIND_HIDE_MS, 1, false, false, true),
            LeaveStep::Hide
        );
    }

    #[test]
    fn cua_state_payload_activates_tray_only_when_sessions_non_empty() {
        assert!(!payload_has_active_cua_sessions(&serde_json::json!({})));
        assert!(!payload_has_active_cua_sessions(&serde_json::json!({
            "active_sessions": []
        })));
        assert!(payload_has_active_cua_sessions(&serde_json::json!({
            "active_sessions": [{ "task_id": "t1", "scope": "act" }]
        })));
    }
}
