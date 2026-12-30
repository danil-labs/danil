//! Actualizar sin cerrar la ventana. En Windows el plugin sale del proceso al
//! instalar; aquí el instalador aparta los `.exe` en uso a `old_*` (`windows/hooks.nsh`).
use std::path::{Path, PathBuf};
use tauri_plugin_updater::UpdaterExt;

// El instalador silencioso tarda segundos; uno que no termina no deja la pantalla en «instalando».
#[cfg(windows)]
const INSTALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(600);

#[tauri::command]
pub(super) async fn update_install(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|error| error.to_string())?;
    let Some(update) = updater.check().await.map_err(|error| error.to_string())? else {
        return Err("no_update".into());
    };
    // `download` comprueba la firma contra la llave pública de `tauri.conf.json`.
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|error| error.to_string())?;
    install(&update, bytes).await
}

#[cfg(windows)]
async fn install(update: &tauri_plugin_updater::Update, bytes: Vec<u8>) -> Result<(), String> {
    let folder = std::env::temp_dir().join(format!("danil-update-{}", update.version));
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    let setup = folder.join(format!("Danil_{}_x64-setup.exe", update.version));
    std::fs::write(&setup, bytes).map_err(|error| error.to_string())?;
    log::info!("[update] installing {}", update.version);
    // Sin `/R`: el instalador no relanza la app; reiniciar lo decide la persona.
    let status = tauri::async_runtime::spawn_blocking(move || {
        let mut command = std::process::Command::new(&setup);
        crate::util::no_console_window(&mut command).args(["/S", "/UPDATE"]);
        crate::util::output_with_timeout(&mut command, INSTALL_TIMEOUT)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    let _ = std::fs::remove_dir_all(&folder);
    if status.success() {
        Ok(())
    } else {
        Err(format!("installer_exit_{}", status.code().unwrap_or(-1)))
    }
}

/// macOS y Linux reemplazan el bundle o el AppImage sin salir del proceso.
#[cfg(not(windows))]
async fn install(update: &tauri_plugin_updater::Update, bytes: Vec<u8>) -> Result<(), String> {
    update.install(bytes).map_err(|error| error.to_string())
}

/// Hay otra versión instalada sobre esta ventana, desde la app o con el instalador a mano.
#[tauri::command]
pub(super) fn update_pending() -> bool {
    // Desinstalar antes de instalar aparta el ejecutable antes de escribir el nuevo en su ruta.
    super::legacy::set_aside(std::process::id())
        && std::env::current_exe().is_ok_and(|exe| exe.is_file())
}

/// Nombre del producto e identidad anteriores (0.2.x–0.3.7) para migración de instalación,
/// llavero y autoarranque sin perder datos.
#[cfg_attr(not(any(windows, target_os = "linux", test)), allow(dead_code))]
pub(super) const LEGACY_PRODUCT_NAME: &str = "Terminus";
pub(super) const LEGACY_IDENTITY: &str = "ai.danil.terminus";

/// Lo que dejó apartado una instalación anterior; lo que sigue abierto no se deja borrar.
#[cfg(windows)]
pub fn sweep() {
    let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.to_path_buf()))
    else {
        return;
    };
    let legacy_dir = sibling_legacy_install_dir(
        &dir,
        read_windows_install_location_of(LEGACY_PRODUCT_NAME).as_deref(),
    );
    // La ventana que se reinicia tarda unos segundos en soltar su ejecutable.
    let _ = std::thread::Builder::new()
        .name("sweep".into())
        .spawn(move || {
            for _ in 0..10 {
                let own_clean = remove_set_aside(&dir);
                let legacy_clean = legacy_dir.as_deref().is_none_or(sweep_legacy_install_dir);
                if own_clean && legacy_clean {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_secs(3));
            }
        });
}

#[cfg(target_os = "linux")]
pub fn sweep() {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return;
    };
    let _ = std::thread::Builder::new()
        .name("sweep-legacy-linux".into())
        .spawn(move || sweep_legacy_linux_desktop_entries(&home));
}

// En macOS, el barrido de LaunchAgents heredados ocurre únicamente en
// `background_service_macos.rs` tras acreditar `await_ready` del servicio canónico.
#[cfg(not(any(windows, target_os = "linux")))]
pub fn sweep() {}

/// Si este proceso se relanzó desde la carpeta heredada tras `/S /UPDATE` desde 0.3.7,
/// entrega el arranque al ejecutable nuevo en la carpeta registrada y sale.
/// Si falla el relanzamiento, devuelve `false` para seguir corriendo (rollback seguro).
#[cfg(windows)]
pub(super) fn handoff_legacy_install_dir(args: &[std::ffi::OsString]) -> bool {
    let Ok(own) = std::env::current_exe() else {
        return false;
    };
    let registered = read_windows_install_location();
    let Some(target) = legacy_install_handoff_target(&own, registered.as_deref()) else {
        return false;
    };
    // Relanza la app nueva y sale sin esperar (proceso largo: a propósito).
    let mut cmd = std::process::Command::new(&target);
    crate::util::no_console_window(&mut cmd);
    if args.len() > 1 {
        cmd.args(&args[1..]);
    }
    match cmd.spawn() {
        Ok(_) => true,
        Err(error) => {
            log::warn!("[update] legacy install handoff failed (keeping current): {error}");
            false
        }
    }
}

#[cfg(windows)]
fn read_windows_install_location() -> Option<PathBuf> {
    read_windows_install_location_of("Danil")
}

/// `InstallLocation` de la clave de desinstalación de `product` (usuario y luego máquina).
#[cfg(windows)]
fn read_windows_install_location_of(product: &str) -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    read_install_location_in(HKEY_CURRENT_USER, product)
        .or_else(|| read_install_location_in(HKEY_LOCAL_MACHINE, product))
}

#[cfg(windows)]
fn read_install_location_in(
    hive: windows_sys::Win32::System::Registry::HKEY,
    product: &str,
) -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_SZ};

    let subkey: Vec<u16> = std::ffi::OsStr::new(&format!(
        "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{product}"
    ))
    .encode_wide()
    .chain(std::iter::once(0))
    .collect();
    let value: Vec<u16> = std::ffi::OsStr::new("InstallLocation")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut size: u32 = 0;
    let status = unsafe {
        RegGetValueW(
            hive,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut size,
        )
    };
    if status != 0 || size < 2 {
        return None;
    }
    let mut buf = vec![0u16; (size as usize).div_ceil(2)];
    let status = unsafe {
        RegGetValueW(
            hive,
            subkey.as_ptr(),
            value.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr().cast(),
            &mut size,
        )
    };
    if status != 0 {
        return None;
    }
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    let raw = OsString::from_wide(&buf[..len])
        .to_string_lossy()
        .into_owned();
    let cleaned = raw.trim().trim_matches('"').trim_end_matches(['\\', '/']);
    (!cleaned.is_empty()).then(|| PathBuf::from(cleaned))
}

#[cfg_attr(not(windows), allow(dead_code))]
fn legacy_install_handoff_target(own_exe: &Path, registered_dir: Option<&Path>) -> Option<PathBuf> {
    let own_dir = own_exe.parent()?;
    let own_name = own_dir.file_name()?.to_string_lossy();
    if !own_name.eq_ignore_ascii_case(LEGACY_PRODUCT_NAME) {
        return None;
    }
    let target_dir = registered_dir?;
    // Solo el relevo a la carpeta hermana `Danil` del mismo padre (la misma colmena de
    // instalación); nunca a una ruta de red (`\\host\share`) ni de espacio `\\?\`.
    let raw = target_dir.to_string_lossy();
    if !target_dir.is_absolute()
        || raw.starts_with("\\\\")
        || raw.starts_with("//")
        || target_dir.eq(own_dir)
        || !target_dir
            .file_name()
            .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("Danil"))
        || !target_dir
            .parent()
            .zip(own_dir.parent())
            .is_some_and(|(a, b)| same_dir(a, b))
    {
        return None;
    }
    let candidate = target_dir.join("danil-desktop.exe");
    std::fs::symlink_metadata(&candidate)
        .is_ok_and(|m| m.file_type().is_file())
        .then_some(candidate)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn sibling_legacy_install_dir(
    current_dir: &Path,
    registered_legacy_dir: Option<&Path>,
) -> Option<PathBuf> {
    let current_name = current_dir.file_name()?.to_string_lossy();
    if current_name.eq_ignore_ascii_case(LEGACY_PRODUCT_NAME) {
        return None;
    }
    let sibling = current_dir.parent()?.join(LEGACY_PRODUCT_NAME);
    if !std::fs::symlink_metadata(&sibling).is_ok_and(|m| m.file_type().is_dir()) {
        return None;
    }
    // Una carpeta `Terminus` junto a la nuestra puede ser de otro producto: solo se barre
    // si lleva una marca de Danil o si la clave heredada del desinstalador apuntaba ahí.
    let registered_here = registered_legacy_dir.is_some_and(|dir| same_dir(dir, &sibling));
    (registered_here || has_danil_install_marker(&sibling)).then_some(sibling)
}

/// La carpeta lleva un ejecutable que solo instala Danil (0.2.x–0.3.7 o el actual).
#[cfg_attr(not(windows), allow(dead_code))]
fn has_danil_install_marker(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let is_file = entry.file_type().is_ok_and(|t| t.is_file());
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        is_file
            && (name == LEGACY_WINDOW_EXE
                || name == "danil-desktop.exe"
                || (name.starts_with("old_")
                    && (name.ends_with(&format!("_{LEGACY_WINDOW_EXE}"))
                        || name.ends_with("_seldon-runtime.exe"))))
    })
}

#[cfg_attr(not(windows), allow(dead_code))]
fn same_dir(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| {
        p.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .to_ascii_lowercase()
    };
    norm(a) == norm(b)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn is_known_installer_entry(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == "danil-desktop.exe"
        || lower == "danil-engine.exe"
        || lower == "danil.exe"
        || lower == "kn.exe"
        || lower == "danil-auth.exe"
        || lower == "uninstall.exe"
        || lower == LEGACY_WINDOW_EXE
        || lower == "work-tools"
        || super::engine::ENGINE_NAMES
            .iter()
            .any(|engine| lower == format!("{engine}.exe"))
        || (lower.starts_with("old_") && lower.ends_with(".exe"))
}

/// Retira restos conocidos del instalador en la carpeta heredada respetando el orden
/// de `clear_set_aside` (motores primero: mientras siga vivo un motor apartado no se
/// tocan ventanas apartadas ni `work-tools`), sin seguir symlinks/junctions y borrando
/// la carpeta solo si queda vacía. Devuelve `true` cuando no quedan archivos propios
/// bloqueados (incluso si existen archivos ajenos preservados).
#[cfg_attr(not(windows), allow(dead_code))]
fn sweep_legacy_install_dir(dir: &Path) -> bool {
    let Ok(dir_meta) = std::fs::symlink_metadata(dir) else {
        return true;
    };
    if !dir_meta.file_type().is_dir() {
        return true;
    }
    // 1. Primero motores apartados: si alguno sigue en uso, conservar ventanas y `work-tools`.
    if !clear_set_aside(dir, |path| std::fs::remove_file(path).is_ok()) {
        return false;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return true;
    };
    let mut locked_known = false;
    let mut has_foreign = false;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_known_installer_entry(&name) {
            has_foreign = true;
            continue;
        }
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            has_foreign = true;
            continue;
        }
        let ok = if meta.file_type().is_dir() {
            std::fs::remove_dir_all(&path).is_ok()
        } else {
            std::fs::remove_file(&path).is_ok()
        };
        if !ok {
            locked_known = true;
        }
    }
    if !locked_known && !has_foreign {
        let _ = std::fs::remove_dir(dir);
    }
    !locked_known
}

/// Descarga y borra LaunchAgents heredados de Desk en `~/Library/LaunchAgents/`
/// únicamente tras acreditar el servicio canónico (`background_service_macos.rs`).
/// No toca servicios standalone independientes.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn sweep_legacy_macos_launch_agents(home: &Path) {
    let agents_dir = home.join("Library/LaunchAgents");
    let labels = [
        format!("{LEGACY_IDENTITY}.background-host"),
        LEGACY_IDENTITY.to_owned(),
    ];
    for label in labels {
        let plist = agents_dir.join(format!("{label}.plist"));
        if !std::fs::symlink_metadata(&plist).is_ok_and(|m| m.file_type().is_file()) {
            continue;
        }
        #[cfg(target_os = "macos")]
        {
            let uid = unsafe { libc::geteuid() };
            let mut cmd = std::process::Command::new("launchctl");
            cmd.args(["bootout", &format!("gui/{uid}"), &plist.to_string_lossy()]);
            let _ = crate::util::output_with_timeout(&mut cmd, std::time::Duration::from_secs(10));
        }
        let _ = std::fs::remove_file(&plist);
    }
}

/// Retira entradas `.desktop` y autoarranque heredados en Linux solo si son archivos
/// regulares (no symlinks) con un marcador inequívoco de Danil.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn sweep_legacy_linux_desktop_entries(home: &Path) {
    let lower_product = LEGACY_PRODUCT_NAME.to_ascii_lowercase();
    let legacy_appimage = format!("{lower_product}-linux-x86_64.appimage");
    let candidates = [
        home.join(".config/autostart")
            .join(format!("{LEGACY_PRODUCT_NAME}.desktop")),
        home.join(".config/autostart")
            .join(format!("{lower_product}.desktop")),
        home.join(".local/share/applications")
            .join(format!("{LEGACY_PRODUCT_NAME}.desktop")),
        home.join(".local/share/applications")
            .join(format!("{lower_product}.desktop")),
    ];
    for path in candidates {
        if !std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_file()) {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else {
            continue;
        };
        let lower = content.to_ascii_lowercase();
        let owned = lower.lines().any(|line| {
            let trimmed = line.trim();
            (trimmed.starts_with("exec=")
                && (trimmed.contains("danil-desktop")
                    || trimmed.contains(LEGACY_IDENTITY)
                    || trimmed.contains(&legacy_appimage)
                    || trimmed.contains("danil.ai")))
                || trimmed == format!("startupwmclass={LEGACY_IDENTITY}")
                || trimmed == "startupwmclass=danil-desktop"
        });
        if owned {
            let _ = std::fs::remove_file(&path);
        }
    }
}

#[cfg(windows)]
fn remove_set_aside(dir: &Path) -> bool {
    clear_set_aside(dir, |path| std::fs::remove_file(path).is_ok())
}

/// Un motor apartado, con cualquiera de sus nombres: `old_<tick>_<nombre>.exe` en minúsculas.
#[cfg_attr(not(windows), allow(dead_code))]
fn engine_prefix(name: &str) -> Option<&str> {
    super::engine::ENGINE_NAMES
        .iter()
        .find_map(|engine| name.strip_suffix(&format!("{engine}.exe") as &str))
}

/// Primero los motores: mientras uno apartado siga vivo, su ventana apartada se queda
/// para poder volver a abrirla (`previous_window`).
#[cfg_attr(not(windows), allow(dead_code))]
fn clear_set_aside(dir: &Path, mut remove: impl FnMut(&Path) -> bool) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return true;
    };
    let (engines, others): (Vec<PathBuf>, Vec<PathBuf>) = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .map(|name| name.to_string_lossy().to_lowercase())
                .is_some_and(|name| name.starts_with("old_") && name.ends_with(".exe"))
        })
        .partition(|path| {
            path.file_name()
                .is_some_and(|name| engine_prefix(&name.to_string_lossy().to_lowercase()).is_some())
        });
    let engines_left = engines.iter().filter(|path| !remove(path)).count();
    if engines_left > 0 {
        return false;
    }
    let mut clean = true;
    for path in &others {
        if !remove(path) {
            clean = false;
        }
    }
    clean
}

/// El nombre instalado de un ejecutable apartado: sin `old_` ni `old_<tick>_`.
#[cfg_attr(not(windows), allow(dead_code))]
fn installed_name(name: &str) -> String {
    let name = name.to_lowercase();
    let Some(rest) = name.strip_prefix("old_") else {
        return name;
    };
    match rest.split_once('_') {
        Some((tick, tail)) if !tick.is_empty() && tick.bytes().all(|b| b.is_ascii_digit()) => {
            tail.to_owned()
        }
        _ => rest.to_owned(),
    }
}

/// La ventana que el instalador apartó con el mismo prefijo que el motor `engine`.
#[cfg_attr(not(windows), allow(dead_code))]
fn window_beside(engine: &Path, window: &str) -> Option<PathBuf> {
    let name = engine.file_name()?.to_string_lossy().to_lowercase();
    let prefix = engine_prefix(&name)?;
    prefix
        .starts_with("old_")
        .then(|| engine.with_file_name(format!("{prefix}{}", installed_name(window))))
}

/// Nombre del ejecutable de la ventana anterior (0.2.x–0.3.x) antes del cambio a `danil-desktop.exe`.
const LEGACY_WINDOW_EXE: &str = "terminus.exe";

/// La ventana apartada junto a `engine`, aceptando tanto el binario actual como el anterior.
#[cfg_attr(not(windows), allow(dead_code))]
fn previous_window_beside(engine: &Path, own_name: &str) -> Option<PathBuf> {
    window_beside(engine, own_name)
        .filter(|window| window.is_file())
        .or_else(|| window_beside(engine, LEGACY_WINDOW_EXE).filter(|window| window.is_file()))
}

/// La ventana apartada que habla el contrato del motor `pid`, si sigue en disco.
pub(super) fn previous_window(pid: u32) -> Option<PathBuf> {
    let engine = super::legacy::image_path(pid)?;
    let own = std::env::current_exe().ok()?;
    previous_window_beside(&engine, &own.file_name()?.to_string_lossy())
}

/// La ventana instalada junto a esta, aunque esta corra apartada.
pub(super) fn installed_window() -> Option<PathBuf> {
    let own = std::env::current_exe().ok()?;
    let name = installed_name(&own.file_name()?.to_string_lossy());
    Some(own.with_file_name(name)).filter(|window| window.is_file())
}

#[cfg(test)]
mod tests {
    use super::{clear_set_aside, installed_name, previous_window_beside, window_beside};
    use std::path::{Path, PathBuf};

    #[test]
    fn the_set_aside_window_is_the_one_with_the_engine_prefix() {
        let dir = Path::new("c:/terminus");
        assert_eq!(
            window_beside(&dir.join("old_seldon-runtime.exe"), "terminus.exe"),
            Some(dir.join("old_terminus.exe"))
        );
        assert_eq!(
            window_beside(&dir.join("old_81234_seldon-runtime.exe"), "Terminus.exe"),
            Some(dir.join("old_81234_terminus.exe"))
        );
        // Una ventana que ya corre apartada busca por su nombre instalado.
        assert_eq!(
            window_beside(&dir.join("old_seldon-runtime.exe"), "old_5_terminus.exe"),
            Some(dir.join("old_terminus.exe"))
        );
        assert_eq!(
            window_beside(&dir.join("old_7_danil-engine.exe"), "terminus.exe"),
            Some(dir.join("old_7_terminus.exe"))
        );
        assert_eq!(
            window_beside(&dir.join("seldon-runtime.exe"), "terminus.exe"),
            None
        );
        assert_eq!(
            window_beside(&dir.join("old_terminus.exe"), "terminus.exe"),
            None
        );
    }

    #[test]
    fn a_set_aside_name_goes_back_to_the_installed_one() {
        assert_eq!(installed_name("old_terminus.exe"), "terminus.exe");
        assert_eq!(installed_name("old_81234_terminus.exe"), "terminus.exe");
        assert_eq!(installed_name("Terminus.exe"), "terminus.exe");
        assert_eq!(
            installed_name("old_seldon-runtime.exe"),
            "seldon-runtime.exe"
        );
    }

    fn folder(names: &[&str]) -> tempfile::TempDir {
        let folder = tempfile::tempdir().unwrap();
        for name in names {
            std::fs::write(folder.path().join(name), b"").unwrap();
        }
        folder
    }

    fn names(paths: &[PathBuf]) -> Vec<String> {
        let mut names: Vec<String> = paths
            .iter()
            .map(|path| path.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_running_set_aside_engine_keeps_its_window_on_disk() {
        let old_win = format!("old_{}", super::LEGACY_WINDOW_EXE);
        let old_eng = format!("old_{}.exe", super::super::engine::ENGINE_NAMES[1]);
        let folder = folder(&[&old_win, &old_eng, super::LEGACY_WINDOW_EXE]);
        let mut asked = Vec::new();
        let clean = clear_set_aside(folder.path(), |path| {
            asked.push(path.to_path_buf());
            !path.ends_with(&old_eng)
        });
        assert!(!clean);
        assert_eq!(names(&asked), [old_eng]);
    }

    #[test]
    fn without_set_aside_engines_every_old_file_goes() {
        let old_win = format!("old_{}", super::LEGACY_WINDOW_EXE);
        let old_eng = format!("old_9_{}.exe", super::super::engine::ENGINE_NAMES[1]);
        let folder = folder(&[&old_win, &old_eng, super::LEGACY_WINDOW_EXE]);
        let mut asked = Vec::new();
        let clean = clear_set_aside(folder.path(), |path| {
            asked.push(path.to_path_buf());
            true
        });
        assert!(clean);
        assert_eq!(names(&asked), [old_eng, old_win]);
    }

    #[test]
    fn a_running_engine_of_either_name_keeps_the_windows_on_disk() {
        let folder = folder(&[
            "old_terminus.exe",
            "old_seldon-runtime.exe",
            "old_danil-engine.exe",
        ]);
        let mut asked = Vec::new();
        let clean = clear_set_aside(folder.path(), |path| {
            asked.push(path.to_path_buf());
            !path.ends_with("old_danil-engine.exe")
        });
        assert!(!clean);
        assert_eq!(
            names(&asked),
            ["old_danil-engine.exe", "old_seldon-runtime.exe"]
        );
    }

    #[test]
    fn an_open_window_does_not_stop_the_rest() {
        let folder = folder(&["old_terminus.exe", "old_1_terminus.exe"]);
        let mut asked = Vec::new();
        let clean = clear_set_aside(folder.path(), |path| {
            asked.push(path.to_path_buf());
            false
        });
        assert!(!clean);
        assert_eq!(names(&asked), ["old_1_terminus.exe", "old_terminus.exe"]);
    }

    #[test]
    fn previous_window_finds_current_or_legacy_set_aside_binary() {
        let old_legacy = format!("old_{}", super::LEGACY_WINDOW_EXE);
        let legacy_only = folder(&["old_danil-engine.exe", &old_legacy]);
        assert_eq!(
            previous_window_beside(
                &legacy_only.path().join("old_danil-engine.exe"),
                "danil-desktop.exe"
            ),
            Some(legacy_only.path().join(&old_legacy))
        );

        let current_wins = folder(&["old_danil-engine.exe", "old_danil-desktop.exe", &old_legacy]);
        assert_eq!(
            previous_window_beside(
                &current_wins.path().join("old_danil-engine.exe"),
                "danil-desktop.exe"
            ),
            Some(current_wins.path().join("old_danil-desktop.exe"))
        );
    }

    #[test]
    fn legacy_install_handoff_redirects_only_from_legacy_folder_to_valid_new_binary() {
        let root = tempfile::tempdir().expect("tempdir");
        let old_dir = root.path().join(super::LEGACY_PRODUCT_NAME);
        let new_dir = root.path().join("Danil");
        std::fs::create_dir_all(&old_dir).expect("old dir");
        std::fs::create_dir_all(&new_dir).expect("new dir");
        let old_exe = old_dir.join("danil-desktop.exe");
        let new_exe = new_dir.join("danil-desktop.exe");
        std::fs::write(&old_exe, b"").expect("old exe");

        // Sin binario nuevo en destino -> rollback: no redirige.
        assert_eq!(
            super::legacy_install_handoff_target(&old_exe, Some(&new_dir)),
            None
        );

        std::fs::write(&new_exe, b"").expect("new exe");
        assert_eq!(
            super::legacy_install_handoff_target(&old_exe, Some(&new_dir)),
            Some(new_exe.clone())
        );
        // Ya corriendo desde la carpeta nueva -> no hace bucle.
        assert_eq!(
            super::legacy_install_handoff_target(&new_exe, Some(&new_dir)),
            None
        );
        // Registro aún apuntando a carpeta heredada -> no hace bucle.
        assert_eq!(
            super::legacy_install_handoff_target(&old_exe, Some(&old_dir)),
            None
        );
    }

    #[test]
    fn a_foreign_legacy_named_folder_beside_ours_is_never_swept() {
        let root = tempfile::tempdir().expect("tempdir");
        let ours = root.path().join("Danil");
        let theirs = root.path().join(super::LEGACY_PRODUCT_NAME);
        std::fs::create_dir_all(&ours).expect("ours");
        std::fs::create_dir_all(&theirs).expect("theirs");
        // Otro producto con el nombre anterior: tiene `uninstall.exe` y `kn.exe`, ninguna marca nuestra.
        std::fs::write(theirs.join("uninstall.exe"), b"").expect("uninstall");
        std::fs::write(theirs.join("kn.exe"), b"").expect("kn");
        assert_eq!(super::sibling_legacy_install_dir(&ours, None), None);
        // La clave heredada del desinstalador de Danil apuntaba ahí: sí es nuestra.
        assert_eq!(
            super::sibling_legacy_install_dir(&ours, Some(&theirs)),
            Some(theirs.clone())
        );
        // Con una marca de Danil (ventana 0.3.x apartada) también.
        std::fs::write(
            theirs.join(format!("old_81234_{}", super::LEGACY_WINDOW_EXE)),
            b"",
        )
        .expect("marker");
        assert_eq!(
            super::sibling_legacy_install_dir(&ours, None),
            Some(theirs.clone())
        );
    }

    #[test]
    fn each_danil_marker_identifies_the_legacy_folder() {
        let legacy_exe = super::LEGACY_WINDOW_EXE;
        for marker in [
            legacy_exe.to_owned(),
            "Danil-Desktop.exe".to_owned(),
            format!("old_{legacy_exe}"),
            format!("old_9_{legacy_exe}"),
            "old_seldon-runtime.exe".to_owned(),
            "old_9_seldon-runtime.exe".to_owned(),
        ] {
            let dir = tempfile::tempdir().expect("tempdir");
            std::fs::write(dir.path().join(&marker), b"").expect("marker");
            assert!(super::has_danil_install_marker(dir.path()), "{marker}");
        }
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::write(dir.path().join("old_other.exe"), b"").expect("other");
        assert!(!super::has_danil_install_marker(dir.path()));
    }

    #[test]
    fn legacy_install_handoff_only_targets_the_sibling_danil_folder() {
        let root = tempfile::tempdir().expect("tempdir");
        let old_dir = root.path().join(super::LEGACY_PRODUCT_NAME);
        let elsewhere = root.path().join("otra").join("Danil");
        std::fs::create_dir_all(&old_dir).expect("old dir");
        std::fs::create_dir_all(&elsewhere).expect("elsewhere");
        std::fs::write(elsewhere.join("danil-desktop.exe"), b"").expect("exe");
        let old_exe = old_dir.join("danil-desktop.exe");
        assert_eq!(
            super::legacy_install_handoff_target(&old_exe, Some(&elsewhere)),
            None
        );
        let unc = std::path::Path::new("\\\\host\\share\\Danil");
        assert_eq!(
            super::legacy_install_handoff_target(&old_exe, Some(unc)),
            None
        );
    }

    #[test]
    fn sweep_legacy_install_dir_removes_known_installer_files_and_preserves_user_files() {
        let root = tempfile::tempdir().expect("tempdir");
        let clean_old = root.path().join("clean");
        std::fs::create_dir_all(clean_old.join("work-tools")).expect("work-tools");
        std::fs::write(clean_old.join("danil-desktop.exe"), b"").expect("desktop");
        std::fs::write(clean_old.join("old_danil-engine.exe"), b"").expect("old engine");
        std::fs::write(clean_old.join("uninstall.exe"), b"").expect("uninstall");
        assert!(super::sweep_legacy_install_dir(&clean_old));
        assert!(!clean_old.exists());

        let dirty_old = root.path().join("dirty");
        std::fs::create_dir_all(&dirty_old).expect("dirty dir");
        std::fs::write(dirty_old.join("danil-desktop.exe"), b"").expect("desktop");
        std::fs::write(dirty_old.join("notas-personales.txt"), b"keep").expect("user file");
        // Devuelve `true` porque todos los archivos propios se limpiaron (no reintenta 30s por archivos ajenos).
        assert!(super::sweep_legacy_install_dir(&dirty_old));
        assert!(!dirty_old.join("danil-desktop.exe").exists());
        assert!(dirty_old.join("notas-personales.txt").is_file());
    }

    #[test]
    fn sweep_legacy_macos_and_linux_entries_only_remove_legacy_owned_files() {
        let home = tempfile::tempdir().expect("home");
        let launch_agents = home.path().join("Library/LaunchAgents");
        std::fs::create_dir_all(&launch_agents).expect("launch agents");
        let old_bg =
            launch_agents.join(format!("{}.background-host.plist", super::LEGACY_IDENTITY));
        let standalone_host = launch_agents.join("ai.danil.host.standalone.plist");
        let current_bg = launch_agents.join("ai.danil.desktop.background-host.plist");
        std::fs::write(&old_bg, b"<plist/>").expect("old bg");
        std::fs::write(&standalone_host, b"<plist/>").expect("standalone host");
        std::fs::write(&current_bg, b"<plist/>").expect("current bg");
        super::sweep_legacy_macos_launch_agents(home.path());
        assert!(!old_bg.exists());
        assert!(standalone_host.is_file());
        assert!(current_bg.is_file());

        let autostart = home.path().join(".config/autostart");
        let apps = home.path().join(".local/share/applications");
        std::fs::create_dir_all(&autostart).expect("autostart");
        std::fs::create_dir_all(&apps).expect("apps");
        let owned = autostart.join(format!("{}.desktop", super::LEGACY_PRODUCT_NAME));
        let third_party = apps.join(format!("{}.desktop", super::LEGACY_PRODUCT_NAME));
        std::fs::write(&owned, "[Desktop Entry]\nExec=/opt/danil-desktop\n").expect("owned");
        std::fs::write(
            &third_party,
            format!(
                "[Desktop Entry]\nExec=/usr/bin/{}\n",
                super::LEGACY_PRODUCT_NAME.to_ascii_lowercase()
            ),
        )
        .expect("third party");
        super::sweep_legacy_linux_desktop_entries(home.path());
        assert!(!owned.exists());
        assert!(third_party.is_file());
    }
}
