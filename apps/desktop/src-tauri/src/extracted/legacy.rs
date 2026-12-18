//! Utilidades de procesos y actualización del motor entre versiones.
use std::path::{Path, PathBuf};

#[cfg(windows)]
pub fn alive(pid: u32) -> bool {
    windows::alive(pid)
}
#[cfg(unix)]
pub fn alive(pid: u32) -> bool {
    pid > 0
        && i32::try_from(pid).is_ok_and(|pid| unsafe { libc::kill(pid, 0) } == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

/// Termina un motor que no aceptó pararse; sus turnos mueren con él, como en el instalador.
#[cfg(windows)]
pub fn terminate(pid: u32) {
    windows::terminate(pid);
}
#[cfg(unix)]
pub fn terminate(pid: u32) {
    let Ok(pid) = i32::try_from(pid) else {
        return;
    };
    if pid <= 0 {
        return;
    }
    // SAFETY: solo envía una señal a un pid concreto.
    unsafe { libc::kill(pid, libc::SIGTERM) };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while std::time::Instant::now() < deadline {
        if !alive(pid as u32) {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    // SAFETY: igual que arriba.
    unsafe { libc::kill(pid, libc::SIGKILL) };
}

/// El instalador aparta a `old_*` el ejecutable en uso; el sistema da la ruta actual, no la de arranque.
#[cfg(windows)]
pub fn set_aside(pid: u32) -> bool {
    windows::image(pid).is_some_and(|image| {
        Path::new(&image)
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with("old_"))
    })
}
#[cfg(not(windows))]
pub fn set_aside(_pid: u32) -> bool {
    false
}

/// La ruta de hoy del ejecutable de un proceso, en minúsculas: la que dejó el instalador.
#[cfg(windows)]
pub fn image_path(pid: u32) -> Option<PathBuf> {
    windows::image(pid).map(PathBuf::from)
}
#[cfg(not(windows))]
pub fn image_path(_pid: u32) -> Option<PathBuf> {
    None
}

/// El motor vivo corre de un binario que ya no es `launched`, el que lanzaría esta ventana.
/// `deep` compara además el contenido de la copia del AppImage, que solo cambia al arrancar.
#[cfg(windows)]
pub fn engine_replaced(pid: u32, _launched: &Path, _deep: bool) -> bool {
    set_aside(pid)
}
#[cfg(target_os = "linux")]
pub fn engine_replaced(pid: u32, launched: &Path, deep: bool) -> bool {
    let Ok(running) = std::fs::read_link(format!("/proc/{pid}/exe")) else {
        return false;
    };
    if running.to_string_lossy().ends_with(" (deleted)") || other_name(&running, launched) {
        return true;
    }
    deep && std::env::var_os("APPIMAGE").is_some()
        && launched != running
        && std::fs::read(launched).ok() != std::fs::read(&running).ok()
}
#[cfg(target_os = "macos")]
pub fn engine_replaced(pid: u32, launched: &Path, _deep: bool) -> bool {
    let Ok(pid) = i32::try_from(pid) else {
        return false;
    };
    let mut path = vec![0u8; 4096];
    // SAFETY: el búfer es nuestro y se le pasa su tamaño.
    let length = unsafe { libc::proc_pidpath(pid, path.as_mut_ptr().cast(), path.len() as u32) };
    if length <= 0 {
        return false;
    }
    let running = PathBuf::from(String::from_utf8_lossy(&path[..length as usize]).into_owned());
    running != launched && running.canonicalize().ok() != launched.canonicalize().ok()
}

/// La copia estable del AppImage lleva el nombre del binario que la ventana lanza.
#[cfg(any(target_os = "linux", test))]
fn other_name(running: &Path, launched: &Path) -> bool {
    running.file_name() != launched.file_name()
}

/// Dentro de un AppImage el motor vive en un montaje que desaparece con la ventana:
/// se copia a una ruta fija fuera de la raíz.
#[cfg(target_os = "linux")]
pub fn stable_engine(bundled: &Path, window: &Path) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    if std::env::var_os("APPIMAGE").is_none() {
        return Ok(bundled.to_path_buf());
    }
    let folder = window.join("engine");
    let name = bundled
        .file_name()
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
    let target = folder.join(name);
    let bytes = std::fs::read(bundled)?;
    if !std::fs::read(&target).is_ok_and(|current| current == bytes) {
        std::fs::create_dir_all(&folder)?;
        let staged = folder.join(format!("{}.next", name.to_string_lossy()));
        std::fs::write(&staged, &bytes)?;
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o700))?;
        std::fs::rename(&staged, &target)?;
    }
    // Los hooks de los turnos de un motor que corre de la copia vieja apuntan a ella.
    for stale in super::engine::ENGINE_NAMES
        .iter()
        .filter(|stale| name != std::ffi::OsStr::new(stale))
    {
        let copy = folder.join(stale);
        if copy.is_file() && !in_use(&copy) {
            let _ = std::fs::remove_file(copy);
        }
    }
    Ok(target)
}

/// Algún proceso de esta cuenta corre del binario `path`.
#[cfg(target_os = "linux")]
fn in_use(path: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return true;
    };
    entries
        .flatten()
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .bytes()
                .all(|b| b.is_ascii_digit())
        })
        .any(|entry| std::fs::read_link(entry.path().join("exe")).is_ok_and(|exe| exe == path))
}

/// Copia los recursos del montaje a `target`, entera y de una vez.
#[cfg(target_os = "linux")]
pub fn mirror(source: &Path, target: &Path) -> std::io::Result<()> {
    fn copy(from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let path = to.join(entry.file_name());
            if entry.file_type()?.is_dir() {
                copy(&entry.path(), &path)?;
            } else {
                std::fs::copy(entry.path(), path)?;
            }
        }
        Ok(())
    }
    // Otra ventana pudo dejar la copia con un motor vivo leyéndola: solo se rehace si cambió.
    fn same(from: &Path, to: &Path) -> bool {
        let Ok(entries) = std::fs::read_dir(from) else {
            return false;
        };
        entries.flatten().all(|entry| {
            let path = to.join(entry.file_name());
            match (entry.metadata(), std::fs::metadata(&path)) {
                (Ok(a), Ok(b)) if a.is_dir() && b.is_dir() => same(&entry.path(), &path),
                (Ok(a), Ok(b)) => a.is_file() && b.is_file() && a.len() == b.len(),
                _ => false,
            }
        })
    }
    if !source.is_dir() {
        return std::fs::create_dir_all(target);
    }
    if target.is_dir() && same(source, target) {
        return Ok(());
    }
    let staged = target.with_extension("next");
    let _ = std::fs::remove_dir_all(&staged);
    copy(source, &staged)?;
    let _ = std::fs::remove_dir_all(target);
    std::fs::rename(staged, target)
}

#[cfg(not(target_os = "linux"))]
pub fn stable_engine(bundled: &Path, _window: &Path) -> std::io::Result<PathBuf> {
    Ok(bundled.to_path_buf())
}

#[cfg(windows)]
mod windows {
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, TerminateProcess,
            PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
        },
    };

    pub fn alive(pid: u32) -> bool {
        const STILL_ACTIVE: u32 = 259;
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if pid == 0 || process.is_null() {
            return false;
        }
        let mut code = 0u32;
        let read = unsafe { GetExitCodeProcess(process, &mut code) } != 0;
        unsafe { CloseHandle(process) };
        read && code == STILL_ACTIVE
    }

    pub fn terminate(pid: u32) {
        let process = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
        if pid == 0 || process.is_null() {
            return;
        }
        unsafe {
            TerminateProcess(process, 1);
            CloseHandle(process);
        }
    }

    pub fn image(pid: u32) -> Option<String> {
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if process.is_null() {
            return None;
        }
        let mut name = [0u16; 1024];
        let mut length = name.len() as u32;
        let read =
            unsafe { QueryFullProcessImageNameW(process, 0, name.as_mut_ptr(), &mut length) } != 0;
        unsafe { CloseHandle(process) };
        read.then(|| String::from_utf16_lossy(&name[..length as usize]).to_lowercase())
    }
}

#[cfg(test)]
mod tests {
    use super::other_name;
    use std::path::Path;

    #[test]
    fn an_engine_running_as_the_alias_was_launched_by_an_older_window() {
        let launched = Path::new("/tmp/.mount_Danil/usr/bin/danil-engine");
        assert!(other_name(
            Path::new("/home/a/.local/share/ai.danil.terminus-window/engine/seldon-runtime"),
            launched
        ));
        assert!(!other_name(
            Path::new("/home/a/.local/share/ai.danil.terminus-window/engine/danil-engine"),
            launched
        ));
        // Un build local sin `danil-engine` lanza el alias y no se retira a sí mismo.
        assert!(!other_name(
            Path::new("/opt/lab/seldon-runtime"),
            Path::new("/tmp/build/seldon-runtime")
        ));
    }
}
