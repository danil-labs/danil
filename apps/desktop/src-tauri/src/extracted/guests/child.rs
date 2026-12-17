//! Una máquina hija de esta computadora: un huésped local (hoy, una distro de
//! WSL) con su propio motor. No se inscribe en el plano de control ni abre su
//! propio relay; la ventana le habla directo por RPC1 en `127.0.0.1` (WSL
//! reenvía el puerto a Windows) con el token que el motor publica en su
//! carpeta de datos (`docs/wsl-local-machine.md`).
//!
//! Aquí va lo que no depende del canal: registro, RPC1, eventos, estado,
//! espacios, carpetas, instalación del motor y trabajos. Lo que solo existe en
//! WSL está en `wsl_setup.rs`.
#![cfg_attr(not(windows), allow(dead_code, unused_imports))]

use super::wsl_setup::{
    create_user, distro_user, keep_alive, let_sleep, running_distros, unc, unpack, valid_distro,
};
use super::{exec_ok, fail, now_ms, ChannelKind, Failure};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// El prefijo del id de máquina de una distro: `wsl:Ubuntu`.
pub const MACHINE_PREFIX: &str = "wsl:";
const LOCK: &str = include_str!("../../../../danil-engine.lock");
const INSTALL_HOST: &str = include_str!("install-host.sh");
const ENGINE_INSTALL: &str = include_str!("engine-install.sh");
/// Lo que se espera a que el motor de la distro vuelva tras un reinicio.
const ENGINE_WAIT: Duration = Duration::from_secs(40);
const MAX_FRAME: usize = 16 * 1024 * 1024;

// ---------------------------------------------------------------- registro

/// Un huésped conectado a Danil, guardado por esta ventana. No es fuente de
/// verdad de nada más: el motor del huésped tiene sus propios datos.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChildEntry {
    /// El canal no va en `wsl-children.json`: ahí todo es WSL.
    #[serde(skip)]
    pub channel: ChannelKind,
    /// La distro de WSL.
    pub distro: String,
    pub user: String,
    pub home: String,
    pub name: String,
    pub added_at: u64,
    /// Los campos que esta versión no conoce: se guardan tal como llegaron.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, Value>,
}

impl ChildEntry {
    /// El id de máquina: `wsl:Ubuntu`.
    pub fn id(&self) -> String {
        format!("{}{}", self.channel.prefix(), self.distro)
    }
}

fn registry_path(app: &AppHandle) -> Result<PathBuf, Failure> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| fail("io", e.to_string()))?;
    std::fs::create_dir_all(&dir).map_err(|e| fail("io", e.to_string()))?;
    Ok(dir.join("wsl-children.json"))
}

pub(super) fn load(app: &AppHandle) -> Vec<ChildEntry> {
    registry_path(app).map(|p| load_at(&p)).unwrap_or_default()
}

/// Lo que hay en un registro: las entradas que esta versión entiende y,
/// aparte y sin tocar, las que no.
struct Registry<T> {
    entries: Vec<T>,
    unknown: Vec<Value>,
}

impl<T> Default for Registry<T> {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            unknown: Vec::new(),
        }
    }
}

/// Sin archivo, el registro está vacío. Un archivo que no se puede leer o no
/// es una lista es un error: guardar encima borraría las máquinas.
fn read_registry<T: serde::de::DeserializeOwned>(
    path: &std::path::Path,
    accept: impl Fn(&T) -> bool,
) -> Result<Registry<T>, Failure> {
    let file = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Registry::default()),
        Err(e) => return Err(fail("io", format!("{file}: {e}"))),
    };
    let list: Vec<Value> =
        serde_json::from_slice(&bytes).map_err(|e| fail("io", format!("{file}: {e}")))?;
    let mut registry = Registry::default();
    for item in list {
        match serde_json::from_value::<T>(item.clone()) {
            Ok(entry) if accept(&entry) => registry.entries.push(entry),
            _ => registry.unknown.push(item),
        }
    }
    Ok(registry)
}

/// Para leer: lo que no se entiende se salta y un archivo roto no muestra nada.
fn load_at(path: &std::path::Path) -> Vec<ChildEntry> {
    read_registry::<ChildEntry>(path, |_| true)
        .map(|registry| registry.entries)
        .unwrap_or_default()
}

/// Lee el registro, le aplica `change` y lo guarda con las entradas que no
/// entiende. Si no se puede leer, no guarda nada.
pub(super) fn update<T>(
    app: &AppHandle,
    change: impl FnOnce(&mut Vec<ChildEntry>) -> T,
) -> Result<T, Failure> {
    update_at(&registry_path(app)?, change)
}

fn update_at<T>(
    path: &std::path::Path,
    change: impl FnOnce(&mut Vec<ChildEntry>) -> T,
) -> Result<T, Failure> {
    let mut registry = read_registry::<ChildEntry>(path, |_| true)?;
    let out = change(&mut registry.entries);
    write_registry(path, registry)?;
    Ok(out)
}

fn write_registry<T: Serialize>(
    path: &std::path::Path,
    registry: Registry<T>,
) -> Result<(), Failure> {
    let mut list = registry
        .entries
        .iter()
        .map(serde_json::to_value)
        .collect::<Result<Vec<Value>, _>>()
        .map_err(|e| fail("io", e.to_string()))?;
    list.extend(registry.unknown);
    let body = serde_json::to_vec_pretty(&list).map_err(|e| fail("io", e.to_string()))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, body).map_err(|e| fail("io", e.to_string()))?;
    std::fs::rename(&tmp, path).map_err(|e| fail("io", e.to_string()))
}

fn entry(app: &AppHandle, distro: &str) -> Result<ChildEntry, Failure> {
    load(app)
        .into_iter()
        .find(|e| e.distro == distro)
        .ok_or_else(|| fail("unknown_machine", distro))
}

// ---------------------------------------------------------------- RPC1

#[derive(Debug, Clone, Deserialize)]
struct Descriptor {
    address: String,
    token_file: String,
    runtime: String,
    #[serde(default)]
    contract: String,
    data_directory: String,
}

#[derive(Clone)]
struct Conn {
    address: SocketAddr,
    token: String,
    runtime: String,
    contract: String,
}

fn conns() -> &'static Mutex<HashMap<String, Conn>> {
    static C: OnceLock<Mutex<HashMap<String, Conn>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// El descriptor y el token, por el canal. El motor cambia de puerto y token
/// al reiniciarse.
fn read_conn(entry: &ChildEntry) -> Result<Conn, Failure> {
    match entry.channel {
        ChannelKind::Wsl => read_conn_unc(&entry.distro, &entry.home),
    }
}

/// Solo `127.0.0.1` o `::1`: un descriptor que apunte a otra parte no se usa.
fn loopback(address: &str) -> Result<SocketAddr, Failure> {
    let parsed: SocketAddr = address
        .parse()
        .map_err(|_| fail("endpoint_untrusted", address))?;
    if !parsed.ip().is_loopback() {
        return Err(fail("endpoint_untrusted", address));
    }
    Ok(parsed)
}

const GUEST_ENDPOINT_FILE: &str = "danil-endpoint.json";
const GUEST_LEGACY_ENDPOINT_FILE: &str = "seldon-endpoint.json";
const GUEST_TOKEN_FILE: &str = "danil-token";
const GUEST_LEGACY_TOKEN_FILE: &str = "seldon-token";

fn has_posix_traversal(path: &str) -> bool {
    !path.starts_with('/')
        || path.contains('\\')
        || path.contains('\0')
        || path.contains("//")
        || path.split('/').any(|part| matches!(part, "." | ".."))
}

fn normalized_guest_dir(path: &str) -> Option<&str> {
    if has_posix_traversal(path) {
        return None;
    }
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        Some("/")
    } else {
        Some(trimmed)
    }
}

fn contained_guest_token(token_file: &str, guest_data_dir: &str, expected_name: &str) -> bool {
    let Some(base) = normalized_guest_dir(guest_data_dir) else {
        return false;
    };
    if has_posix_traversal(token_file) {
        return false;
    }
    let expected = if base == "/" {
        format!("/{expected_name}")
    } else {
        format!("{base}/{expected_name}")
    };
    token_file == expected
}

fn check_guest_data_dir(host_data_dir: &std::path::Path) -> Result<(), Failure> {
    let meta = match std::fs::symlink_metadata(host_data_dir) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(fail("app_unavailable", "descriptor"));
        }
        Err(_) => return Err(fail("endpoint_untrusted", "data_dir")),
    };
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(fail("endpoint_untrusted", "data_dir"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::Foundation::HANDLE;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        };
        let dir = std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(host_data_dir)
            .map_err(|_| fail("endpoint_untrusted", "data_dir"))?;
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(dir.as_raw_handle() as HANDLE, &mut info) } == 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
        {
            return Err(fail("endpoint_untrusted", "data_dir"));
        }
    }
    Ok(())
}

fn read_bounded_no_follow(path: &std::path::Path) -> Result<Option<Vec<u8>>, Failure> {
    let before = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(fail("endpoint_untrusted", "descriptor")),
    };
    if !before.is_file() || before.file_type().is_symlink() {
        return Err(fail("endpoint_untrusted", "symlink"));
    }
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
        if before.nlink() != 1 {
            return Err(fail("endpoint_untrusted", "hardlink"));
        }
        let file = match std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(fail("endpoint_untrusted", "symlink")),
        };
        let after = file
            .metadata()
            .map_err(|_| fail("endpoint_untrusted", "descriptor"))?;
        if !after.is_file()
            || after.nlink() != 1
            || before.dev() != after.dev()
            || before.ino() != after.ino()
        {
            return Err(fail("endpoint_untrusted", "symlink"));
        }
        file
    };
    #[cfg(windows)]
    let file = {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::Foundation::HANDLE;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY,
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT,
        };
        let file = match std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(fail("endpoint_untrusted", "symlink")),
        };
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(file.as_raw_handle() as HANDLE, &mut info) } == 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0
            || info.nNumberOfLinks != 1
        {
            return Err(fail("endpoint_untrusted", "symlink"));
        }
        file
    };
    #[cfg(not(any(unix, windows)))]
    let file = std::fs::File::open(path).map_err(|_| fail("endpoint_untrusted", "descriptor"))?;
    let mut bytes = Vec::new();
    file.take(MAX_FRAME as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| fail("endpoint_untrusted", "descriptor"))?;
    if bytes.len() > MAX_FRAME {
        return Err(fail("endpoint_untrusted", "too_large"));
    }
    Ok(Some(bytes))
}

fn load_guest_candidate(
    host_data_dir: &std::path::Path,
    guest_data_dir: &str,
    endpoint_name: &str,
    token_name: &str,
) -> Result<Option<Conn>, Failure> {
    let Some(bytes) = read_bounded_no_follow(&host_data_dir.join(endpoint_name))? else {
        return Ok(None);
    };
    let d: Descriptor =
        serde_json::from_slice(&bytes).map_err(|_| fail("endpoint_untrusted", "descriptor"))?;
    let address = loopback(&d.address)?;
    let Some(expected) = normalized_guest_dir(guest_data_dir) else {
        return Err(fail("endpoint_untrusted", "data_directory"));
    };
    if normalized_guest_dir(&d.data_directory) != Some(expected) {
        return Err(fail("endpoint_untrusted", "data_directory"));
    }
    if !contained_guest_token(&d.token_file, guest_data_dir, token_name) {
        return Err(fail("endpoint_untrusted", "token_file"));
    }
    let token_bytes = read_bounded_no_follow(&host_data_dir.join(token_name))?
        .ok_or_else(|| fail("endpoint_untrusted", "token"))?;
    let token = std::str::from_utf8(&token_bytes)
        .map_err(|_| fail("endpoint_untrusted", "token"))?
        .trim()
        .to_string();
    if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_whitespace) {
        return Err(fail("endpoint_untrusted", "token"));
    }
    Ok(Some(Conn {
        address,
        token,
        runtime: d.runtime,
        contract: d.contract,
    }))
}

enum GuestProbe {
    Alive,
    Unreachable,
    Untrusted(Failure),
}

fn probe_guest_status(candidate: &Conn, expected_guest_dir: &str) -> GuestProbe {
    let request = json!({
        "version": 1,
        "token": candidate.token,
        "workspace": Value::Null,
        "folder": Value::Null,
        "command": "status",
        "args": {},
        "request_id": uuid::Uuid::new_v4().to_string(),
    });
    match exchange(candidate, &request, Duration::from_secs(3)) {
        Wire::Unreachable => GuestProbe::Unreachable,
        Wire::Answer(v) => {
            if v.get("error").is_some_and(|e| !e.is_null()) {
                return GuestProbe::Untrusted(fail("endpoint_untrusted", "status"));
            }
            let result = &v["result"];
            let dir_ok = result["data_directory"]
                .as_str()
                .and_then(normalized_guest_dir)
                == Some(expected_guest_dir);
            if result["service"] == true
                && result["runtime"].as_str() == Some(candidate.runtime.as_str())
                && dir_ok
            {
                GuestProbe::Alive
            } else {
                GuestProbe::Untrusted(fail("endpoint_untrusted", "status"))
            }
        }
    }
}

fn read_conn_in(host_data_dir: &std::path::Path, guest_data_dir: &str) -> Result<Conn, Failure> {
    check_guest_data_dir(host_data_dir)?;
    let expected = normalized_guest_dir(guest_data_dir)
        .ok_or_else(|| fail("endpoint_untrusted", "data_directory"))?;
    if let Some(primary) = load_guest_candidate(
        host_data_dir,
        guest_data_dir,
        GUEST_ENDPOINT_FILE,
        GUEST_TOKEN_FILE,
    )? {
        match probe_guest_status(&primary, expected) {
            GuestProbe::Alive => return Ok(primary),
            GuestProbe::Untrusted(err) => return Err(err),
            GuestProbe::Unreachable => {}
        }
    }
    let Some(legacy) = load_guest_candidate(
        host_data_dir,
        guest_data_dir,
        GUEST_LEGACY_ENDPOINT_FILE,
        GUEST_LEGACY_TOKEN_FILE,
    )?
    else {
        return Err(fail("app_unavailable", "descriptor"));
    };
    match probe_guest_status(&legacy, expected) {
        GuestProbe::Alive => Ok(legacy),
        GuestProbe::Untrusted(err) => Err(err),
        GuestProbe::Unreachable => Err(fail("app_unavailable", "descriptor")),
    }
}

const GUEST_DATA_REL: &str = ".local/share/danil-host/data";
const GUEST_LEGACY_DATA_REL: &str = ".local/share/seldon-host/data";

/// Resuelve las carpetas de datos candidatas del huésped (canónica `danil-host`,
/// respaldo legado `seldon-host` para distros instaladas antes del renombre).
fn guest_data_dirs(home: &str) -> (String, String) {
    let base = home.trim_end_matches('/');
    (
        format!("{base}/{GUEST_DATA_REL}"),
        format!("{base}/{GUEST_LEGACY_DATA_REL}"),
    )
}

/// Intenta primero la carpeta canónica `danil-host` y solo ante `app_unavailable`
/// cae a `seldon-host`; cualquier error distinto (descriptor no confiable o corrupto)
/// falla cerrado sin caer al legado.
fn read_conn_in_roots(
    primary_host_dir: &std::path::Path,
    primary_guest_dir: &str,
    legacy_host_dir: &std::path::Path,
    legacy_guest_dir: &str,
) -> Result<Conn, Failure> {
    match read_conn_in(primary_host_dir, primary_guest_dir) {
        Ok(conn) => Ok(conn),
        Err(err) if err["code"].as_str() == Some("app_unavailable") => {
            read_conn_in(legacy_host_dir, legacy_guest_dir)
        }
        Err(err) => Err(err),
    }
}

/// WSL: por `\\wsl.localhost` (medio segundo, contra varios de `wsl.exe`).
fn read_conn_unc(distro: &str, home: &str) -> Result<Conn, Failure> {
    let (primary, legacy) = guest_data_dirs(home);
    read_conn_in_roots(
        &unc(distro, &primary),
        &primary,
        &unc(distro, &legacy),
        &legacy,
    )
}

fn connection(entry: &ChildEntry, fresh: bool) -> Result<Conn, Failure> {
    if !fresh {
        if let Some(c) = conns()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(&entry.id())
        {
            return Ok(c.clone());
        }
    }
    let c = read_conn(entry)?;
    conns()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(entry.id(), c.clone());
    Ok(c)
}

/// WSL se mantiene viva mientras la ventana la use.
fn wake_for_call(entry: &ChildEntry) -> Result<(), Failure> {
    match entry.channel {
        ChannelKind::Wsl => {
            keep_alive(&entry.distro);
            Ok(())
        }
    }
}

enum Wire {
    /// No llegó: puerto cerrado, motor reiniciándose.
    Unreachable,
    Answer(Value),
}

fn exchange(conn: &Conn, request: &Value, timeout: Duration) -> Wire {
    let Ok(mut socket) = TcpStream::connect_timeout(&conn.address, Duration::from_secs(3)) else {
        return Wire::Unreachable;
    };
    let _ = socket.set_read_timeout(Some(timeout));
    let _ = socket.set_write_timeout(Some(Duration::from_secs(30)));
    let mut body = serde_json::to_vec(request).unwrap_or_default();
    body.push(b'\n');
    if socket.write_all(&body).is_err() {
        return Wire::Unreachable;
    }
    let mut line = Vec::new();
    match BufReader::new(socket.take(MAX_FRAME as u64 + 1)).read_until(b'\n', &mut line) {
        Ok(0) | Err(_) => Wire::Unreachable,
        Ok(_) => match serde_json::from_slice::<Value>(&line) {
            Ok(v) => Wire::Answer(v),
            Err(_) => Wire::Unreachable,
        },
    }
}

/// Una orden RPC1 al motor de la distro. Si el motor se reinició (WSL la
/// apagó, o salió por inactividad y systemd lo volvió a levantar) se relee el
/// descriptor y se repite con el mismo `request_id`, que el motor no corre dos
/// veces. `pending` se vuelve a preguntar con el mismo id, como la ventana.
fn rpc(
    entry: &ChildEntry,
    command: &str,
    args: Value,
    workspace: Option<&str>,
    folder: Option<&str>,
    timeout: Duration,
) -> Result<Value, Failure> {
    wake_for_call(entry)?;
    let request_id = uuid::Uuid::new_v4().to_string();
    let deadline = Instant::now() + timeout.max(ENGINE_WAIT);
    let mut fresh = false;
    loop {
        let conn = match connection(entry, fresh) {
            Ok(c) => c,
            Err(e) => {
                if e["code"] == "endpoint_untrusted" || Instant::now() > deadline {
                    return Err(e);
                }
                std::thread::sleep(Duration::from_millis(500));
                fresh = true;
                continue;
            }
        };
        let request = json!({
            "version": 1,
            "token": conn.token,
            "workspace": workspace,
            "folder": folder,
            "command": command,
            "args": args,
            "request_id": request_id,
        });
        match exchange(&conn, &request, timeout) {
            Wire::Unreachable => {
                if Instant::now() > deadline {
                    return Err(fail("app_unavailable", "engine"));
                }
                std::thread::sleep(Duration::from_millis(500));
                fresh = true;
            }
            Wire::Answer(v) => {
                if let Some(error) = v.get("error").filter(|e| !e.is_null()) {
                    // Un token de un motor anterior: se relee y se repite.
                    let code = error["code"].as_str().unwrap_or_default();
                    if matches!(code, "invalid_token" | "unauthorized") && !fresh {
                        fresh = true;
                        continue;
                    }
                    return Err(error.clone());
                }
                let result = v.get("result").cloned().unwrap_or(Value::Null);
                if result.get("pending").and_then(Value::as_bool) == Some(true) {
                    if Instant::now() > deadline + timeout {
                        return Err(fail("io", "timeout"));
                    }
                    std::thread::sleep(Duration::from_millis(300));
                    continue;
                }
                return Ok(result);
            }
        }
    }
}

/// Lo que la ventana manda a una máquina: `service invoke` con el comando del
/// manifiesto, igual que por el relay. Devuelve el `value`.
pub fn invoke(
    entry: &ChildEntry,
    command: &str,
    args: Value,
    workspace: Option<&str>,
    folder: Option<&str>,
    timeout: Duration,
) -> Result<Value, Failure> {
    let result = rpc(
        entry,
        "service invoke",
        json!({ "command": command, "arguments": args }),
        workspace,
        folder,
        timeout,
    )?;
    // El motor contesta la falla de una orden dentro del resultado; por el relay
    // llega como error, y así la espera la ventana.
    if let Some(error) = result.get("error").filter(|e| !e.is_null()) {
        if result.get("value").is_none() {
            return Err(error.clone());
        }
    }
    Ok(result.get("value").cloned().unwrap_or(result))
}

/// Los espacios del workspace, con el mismo id, en el motor de la distribución.
/// Con las máquinas de la cuenta llegan por la nube; la hija no tiene cuenta y
/// sin ellos rechaza toda tarea nueva (`spaces.error.missing`). No pisa uno que
/// ya tenga.
pub fn sync_spaces(entry: &ChildEntry, workspace: &str, spaces: &[Value]) -> Result<(), Failure> {
    use base64::Engine as _;
    if !workspace.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(fail("invalid_request", workspace));
    }
    for space in spaces {
        let Some(id) = space["id"]
            .as_str()
            .filter(|i| !i.is_empty() && i.chars().all(|c| c.is_ascii_alphanumeric()))
        else {
            continue;
        };
        let body = json!({
            "id": id,
            "name": space["name"],
            "folders": space["folders"].as_array().cloned().unwrap_or_default(),
            "created_at": space["created_at"].as_u64().unwrap_or_else(now_ms),
            "updated_at": space["updated_at"].as_u64().unwrap_or_else(now_ms),
        });
        let encoded = base64::engine::general_purpose::STANDARD.encode(body.to_string());
        exec_ok(
            entry.channel,
            &entry.distro,
            Some(&entry.user),
            r#"set -eu
if [ -d "$HOME/.local/share/danil-host/data" ] && [ ! -L "$HOME/.local/share/danil-host/data" ]; then
  root="$HOME/.local/share/danil-host/data"
else
  root="$HOME/.local/share/seldon-host/data"
fi
d="$root/workspaces/$1/spaces/$2"
[ -f "$d/space.json" ] && exit 0
mkdir -p "$d"
printf '%s' "$3" | base64 -d > "$d/space.json.tmp"
mv "$d/space.json.tmp" "$d/space.json"
"#,
            &[workspace, id, &encoded],
            Duration::from_secs(60),
            |_| {},
        )?;
    }
    Ok(())
}

/// Copia una carpeta de Windows a la distribución, en `~/danil/<nombre>`, y la
/// registra en su motor con el mismo id. Se salta lo que se reconstruye
/// (`node_modules`, `target`, `.venv`, `dist`) y conserva `.git`.
pub fn copy_folder(
    entry: &ChildEntry,
    id: &str,
    name: &str,
    windows_path: &str,
    workspace: Option<&str>,
) -> Result<String, Failure> {
    let source = std::path::Path::new(windows_path);
    if !source.is_dir() {
        return Err(fail("folder_missing", windows_path));
    }
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .to_string();
    let safe = if safe.is_empty() {
        id.to_string()
    } else {
        safe
    };
    // Una carpeta con ese nombre que ya tenga algo: la copia va al lado.
    let mut free = String::new();
    exec_ok(
        entry.channel,
        &entry.distro,
        Some(&entry.user),
        r#"set -eu
b="$HOME/danil/$1"; d="$b"; n=2
while [ -e "$d" ] && [ -n "$(ls -A "$d" 2>/dev/null)" ]; do d="$b-$n"; n=$((n+1)); done
mkdir -p "$d"
printf '%s
' "$d"
"#,
        &[&safe],
        Duration::from_secs(60),
        |l| free = l.to_string(),
    )?;
    if free.is_empty() {
        return Err(fail("io", "destino"));
    }
    // La copia dura lo que pese la carpeta (proceso largo: a propósito): la
    // persona la ve avanzar y no hay un tope honesto para un repo grande.
    let mut tar = Command::new(if cfg!(windows) { "tar.exe" } else { "tar" });
    crate::util::no_console_window(&mut tar);
    // macOS: sin los `._*` de los atributos extendidos.
    tar.env("COPYFILE_DISABLE", "1");
    let mut tar = tar
        .args([
            "-c",
            "-f",
            "-",
            "--exclude=node_modules",
            "--exclude=target",
            "--exclude=.venv",
            "--exclude=dist",
            "-C",
        ])
        .arg(source)
        .arg(".")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| fail("io", format!("tar: {e}")))?;
    let pipe = tar.stdout.take().ok_or_else(|| fail("io", "tar"))?;
    let unpack = super::channel(entry.channel)
        .unpack(&entry.distro, &entry.user, &free)?
        .stdin(Stdio::from(pipe))
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| fail("io", e.to_string()))?;
    let packed = tar
        .wait_with_output()
        .map_err(|e| fail("io", e.to_string()))?;
    if !packed.status.success() || !unpack.status.success() {
        let detail = String::from_utf8_lossy(&packed.stderr).into_owned()
            + &String::from_utf8_lossy(&unpack.stderr);
        return Err(fail("copy_failed", detail.trim().to_string()));
    }
    invoke(
        entry,
        "create_project",
        json!({ "name": name, "id": id, "workingDirectory": free }),
        workspace,
        None,
        Duration::from_secs(60),
    )?;
    Ok(free)
}

/// Una página de eventos del motor de la distro, con la forma de las del
/// relay. Si el motor cambió (otro `runtime`), el cursor de antes no vale: se
/// marca `gap` para que la ventana relea.
pub fn events(entry: &ChildEntry, cursor: Option<u64>) -> Result<Value, Failure> {
    let before = conns()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(&entry.id())
        .map(|c| c.runtime.clone());
    let args = match cursor {
        Some(c) => json!({ "cursor": c }),
        None => json!({}),
    };
    let page = rpc(
        entry,
        "service events",
        args,
        None,
        None,
        Duration::from_secs(15),
    )?;
    let after = conns()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(&entry.id())
        .map(|c| c.runtime.clone());
    let restarted = before.is_some() && before != after;
    let mut page = page;
    if restarted {
        page["gap"] = json!(true);
    }
    page["runtime"] = json!(after);
    Ok(page)
}

// ---------------------------------------------------------------- lista

#[derive(Debug, Clone, Serialize)]
pub struct ChildInfo {
    pub id: String,
    pub channel: ChannelKind,
    pub distro: String,
    pub name: String,
    pub user: String,
    pub home: String,
    pub online: bool,
    pub features: Vec<String>,
    pub contract: Option<String>,
    pub version: Option<String>,
}

fn offline_info(entry: &ChildEntry) -> ChildInfo {
    ChildInfo {
        id: entry.id(),
        channel: entry.channel,
        distro: entry.distro.clone(),
        name: entry.name.clone(),
        user: entry.user.clone(),
        home: entry.home.clone(),
        online: false,
        features: Vec::new(),
        contract: None,
        version: None,
    }
}

fn evict_conn(id: &str) {
    conns().lock().unwrap_or_else(|p| p.into_inner()).remove(id);
}

/// `disk`: leer el descriptor del huésped. En WSL eso enciende una distro
/// apagada. Sin
/// `disk` sólo se pregunta al puerto que ya se conocía.
pub fn status(entry: &ChildEntry, disk: bool) -> ChildInfo {
    let mut info = offline_info(entry);
    let known = conns()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(&entry.id())
        .cloned();
    let conn = match (known, disk) {
        (_, true) => match read_conn(entry) {
            Ok(c) => c,
            Err(_) => {
                evict_conn(&entry.id());
                return info;
            }
        },
        (Some(c), false) => c,
        (None, false) => return info,
    };
    let request = json!({
        "version": 1, "token": conn.token, "workspace": null, "folder": null,
        "command": "status", "args": {}, "request_id": uuid::Uuid::new_v4().to_string(),
    });
    if let Wire::Answer(v) = exchange(&conn, &request, Duration::from_secs(3)) {
        let s = &v["result"];
        info.online = s["status"] == "ready";
        info.features = s["service_features"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|f| f.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        info.contract = Some(conn.contract.clone());
        info.version = s["engine_version"]
            .as_str()
            .or_else(|| s["version"].as_str())
            .map(String::from);
        conns()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(entry.id(), conn);
    } else {
        evict_conn(&entry.id());
    }
    info
}

fn status_for_listing(entry: &ChildEntry, disk: bool, running: Option<&[String]>) -> ChildInfo {
    match (disk, running) {
        (false, Some(list)) if !list.iter().any(|d| d == &entry.distro) => {
            evict_conn(&entry.id());
            offline_info(entry)
        }
        (false, Some(_)) => status(entry, true),
        _ => status(entry, disk),
    }
}

/// Sin `disk`, una distribución que ya corre se lee igual (no se enciende nada);
/// una apagada se queda apagada y limpia su conexión previa en caché.
pub fn children(app: &AppHandle, disk: bool) -> Vec<ChildInfo> {
    let entries = load(app);
    if entries.is_empty() {
        return Vec::new();
    }
    let wsl = entries.iter().any(|e| e.channel == ChannelKind::Wsl);
    let running = if disk || !wsl {
        None
    } else {
        running_distros()
    };
    entries
        .iter()
        .map(|e| match e.channel {
            ChannelKind::Wsl => status_for_listing(e, disk, running.as_deref()),
        })
        .collect()
}

// ---------------------------------------------------------------- progreso

pub(super) fn progress(
    _app: &AppHandle,
    _target: &str,
    step: &str,
    done: Option<u64>,
    total: Option<u64>,
) {
    job_step(step, done, total);
}

fn progress_line(_app: &AppHandle, _target: &str, _step: &str, line: &str) {
    job_line(line);
}

// ---------------------------------------------------------------- instalar motor

#[derive(Deserialize)]
struct LockPlatform {
    url: String,
    sha256: String,
}

#[derive(Deserialize)]
struct Lock {
    engine_version: String,
    commit: String,
    #[serde(default)]
    contract: String,
    platforms: HashMap<String, LockPlatform>,
}

/// El mismo motor que fija esta ventana, en su versión de Linux: el contrato
/// es idéntico al del motor de Windows.
fn linux_engine() -> Result<(String, String, String), Failure> {
    linux_engine_for("x86_64-unknown-linux-gnu")
}

fn linux_engine_for(triple: &str) -> Result<(String, String, String), Failure> {
    let lock: Lock = serde_json::from_str(LOCK).map_err(|e| fail("invalid_lock", e.to_string()))?;
    let p = lock
        .platforms
        .get(triple)
        .ok_or_else(|| fail("arch", triple))?;
    let short: String = lock.commit.chars().take(8).collect();
    Ok((
        p.url.clone(),
        p.sha256.clone(),
        format!("{}-{short}", lock.engine_version),
    ))
}

pub fn install_engine(
    app: &AppHandle,
    distro: &str,
    user: Option<&str>,
    password: Option<&str>,
    name: &str,
    workspace: Option<(&str, &str)>,
) -> Result<ChildInfo, Failure> {
    if !valid_distro(distro) {
        return Err(fail("invalid_distro", distro));
    }
    let target = distro;
    progress(app, target, "check", None, None);
    let mut who = distro_user(distro)?;
    if who.uid == 0 {
        // Una distro recién registrada sin abrir no tiene usuario todavía.
        let (Some(user), Some(password)) = (user, password) else {
            return Err(fail("user_required", distro));
        };
        progress(app, target, "user", None, None);
        create_user(distro, user, password)?;
        who = distro_user(distro)?;
        if who.uid == 0 {
            return Err(fail("user_required", distro));
        }
    }
    // Lo que pide el instalador del motor. Una imagen de Ubuntu ya lo trae; si
    // falta algo, se instala como root (lo pidió la persona al pulsar).
    progress(app, target, "deps", None, None);
    let deps = r#"set -e
need=''
for t in curl tar cmp; do command -v "$t" >/dev/null 2>&1 || need="$need $t"; done
ldconfig -p 2>/dev/null | grep -q 'libdbus-1.so.3' || need="$need libdbus"
[ -z "$need" ] && exit 0
if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o DPkg::Lock::Timeout=300 update -qq && apt-get -o DPkg::Lock::Timeout=300 install -y -qq curl tar diffutils libdbus-1-3 ca-certificates
elif command -v dnf >/dev/null; then dnf install -y curl tar diffutils dbus-libs
else echo "faltan:$need" >&2; exit 3; fi
"#;
    exec_ok(
        ChannelKind::Wsl,
        distro,
        Some("root"),
        deps,
        &[],
        Duration::from_secs(900),
        |l| progress_line(app, target, "deps", l),
    )?;

    let (url, sha, version) = linux_engine()?;
    // El instalador de Danil Engine va dentro del script por stdin; se arma un
    // paquete local con el binario verificado y se instala sin conectar.
    let body = format!(
        "set -eu\nd=$(mktemp -d)\ncat > \"$d/install.sh\" <<'DANIL_INSTALL_HOST_EOF'\n{INSTALL_HOST}\nDANIL_INSTALL_HOST_EOF\ncat > \"$d/engine.sh\" <<'DANIL_ENGINE_EOF'\n{ENGINE_INSTALL}\nDANIL_ENGINE_EOF\nrc=0\nsh \"$d/engine.sh\" \"$1\" \"$2\" \"$3\" \"$d/install.sh\" || rc=$?\nrm -rf \"$d\"\nexit $rc\n"
    );
    let mut step = "engine_download".to_string();
    progress(app, target, "engine_download", None, None);
    exec_ok(
        ChannelKind::Wsl,
        distro,
        Some(&who.user),
        &body,
        &[&url, &sha, &version],
        Duration::from_secs(1200),
        |l| {
            if let Some(next) = l.strip_prefix("PASO ") {
                step = match next.trim() {
                    "descargar" => "engine_download",
                    "verificar" => "engine_verify",
                    "instalar" => "engine",
                    _ => "engine",
                }
                .to_string();
                progress(app, target, &step, None, None);
            } else if !l.starts_with('#') && !l.contains('%') {
                progress_line(app, target, &step, l);
            }
        },
    )?;

    // En Ubuntu el servicio de usuario hereda `UMask=0002`: el motor crea
    // `executor-releases/` con escritura de grupo y su propio preflight lo
    // rechaza (`executor_release_permissions`). Se fija la máscara del servicio.
    progress(app, target, "service", None, None);
    let service = SERVICE;
    exec_ok(
        ChannelKind::Wsl,
        distro,
        Some(&who.user),
        service,
        &[],
        Duration::from_secs(120),
        |_| {},
    )?;

    let entry = ChildEntry {
        channel: ChannelKind::Wsl,
        distro: distro.to_string(),
        user: who.user.clone(),
        home: who.home.clone(),
        name: name.to_string(),
        added_at: now_ms(),
        extra: Default::default(),
    };
    progress(app, target, "connect", None, None);
    keep_alive(distro);
    // Que conteste antes de darlo por conectado.
    let deadline = Instant::now() + Duration::from_secs(90);
    loop {
        let info = status(&entry, true);
        if info.online {
            break;
        }
        if Instant::now() > deadline {
            return Err(fail("app_unavailable", "engine"));
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    if let Some((id, label)) = workspace {
        ensure_workspace(&entry, id, label)?;
    }
    update(app, |entries| {
        entries.retain(|e| e.distro != distro);
        entries.push(entry.clone());
    })?;
    progress(app, target, "done", None, None);
    Ok(status(&entry, false))
}

/// El workspace de la ventana, con el mismo id, en el motor de la distro. Es
/// local (`add_workspace`): `materialize_workspace` pide cuenta de Danil y la
/// máquina hija no la tiene a propósito.
pub fn ensure_workspace(entry: &ChildEntry, id: &str, name: &str) -> Result<(), Failure> {
    let listed = invoke(
        entry,
        "list_workspaces",
        json!({}),
        None,
        None,
        Duration::from_secs(30),
    )
    .unwrap_or(Value::Null);
    let known = listed["workspaces"]
        .as_array()
        .is_some_and(|ws| ws.iter().any(|w| w["id"] == id));
    if !known {
        invoke(
            entry,
            "add_workspace",
            json!({ "name": name, "id": id }),
            None,
            None,
            Duration::from_secs(30),
        )?;
    }
    if listed["active"] != id {
        invoke(
            entry,
            "set_active_workspace",
            json!({ "id": id }),
            None,
            None,
            Duration::from_secs(30),
        )?;
    }
    Ok(())
}

pub fn remove(app: &AppHandle, entry: &ChildEntry) -> Result<(), Failure> {
    let distro = entry.distro.as_str();
    match entry.channel {
        ChannelKind::Wsl => {
            update(app, |entries| entries.retain(|e| e.distro != distro))?;
            let_sleep(distro);
        }
    }
    conns()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .remove(&entry.id());
    Ok(())
}

// ---------------------------------------------------------------- comandos

pub fn lookup(app: &AppHandle, machine: &str) -> Result<ChildEntry, Failure> {
    match ChannelKind::of_machine(machine) {
        Some((ChannelKind::Wsl, distro)) => entry(app, distro),
        None => entry(app, machine),
    }
}

// ---------------------------------------------------------------- servicio

/// En Ubuntu el servicio de usuario hereda `UMask=0002`: se fija con un drop-in
/// también para motores instalados antes de que `install.sh` lo escriba.
const SERVICE: &str = r#"set -e
unit=danil-host
if [ ! -f "$HOME/.config/systemd/user/danil-host.service" ] && [ -f "$HOME/.config/systemd/user/seldon-host.service" ]; then
  unit=seldon-host
fi
d="$HOME/.config/systemd/user/${unit}.service.d"
mkdir -p "$d"
printf '[Service]\nUMask=0077\n' > "$d/umask.conf"
for home_dir in "$HOME/.local/share/danil-host" "$HOME/.local/share/seldon-host"; do
  [ -d "$home_dir" ] && [ ! -L "$home_dir" ] && chmod -R go-w "$home_dir" 2>/dev/null || true
done
if systemctl --user show-environment >/dev/null 2>&1; then
  systemctl --user daemon-reload
  systemctl --user restart "$unit"
fi
"#;

// ---------------------------------------------------------------- estado y trabajos

/// Una falla con su código (la frase la pone la ventana) y el texto crudo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobError {
    pub code: String,
    pub detail: String,
}

/// Lo que se está haciendo ahora: activar Linux, instalar una distribución o
/// conectar una que ya existe. Uno a la vez; vive aquí y no en la pantalla, así
/// que salir de Configuración no lo pierde.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Job {
    pub id: String,
    /// Por dónde corre (`wsl`). Como texto: un trabajo guardado por otra
    /// versión se sigue leyendo.
    #[serde(default = "wsl_channel")]
    pub channel: String,
    /// `enable` · `install` · `connect`.
    pub kind: String,
    pub target: String,
    pub label: String,
    pub user: Option<String>,
    pub step: String,
    pub done: Option<u64>,
    pub total: Option<u64>,
    /// Bytes por segundo de la descarga en curso.
    pub speed: Option<u64>,
    pub paused: bool,
    pub lines: Vec<String>,
    pub error: Option<JobError>,
    pub finished: bool,
    pub started_at: u64,
}

fn wsl_channel() -> String {
    ChannelKind::Wsl.as_str().to_string()
}

/// Lo que quedó a medias por un reinicio: se retoma con la misma descarga.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Resume {
    pub name: String,
    pub label: String,
    pub url: String,
    pub sha256: String,
    pub user: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(super) struct Saved {
    pub(super) job: Option<Job>,
    pub(super) resume: Option<Resume>,
    /// Cuándo se activó WSL desde aquí; si fue después del último arranque, falta reiniciar.
    pub(super) enabled_at: Option<u64>,
}

fn saved_path(app: &AppHandle) -> Option<PathBuf> {
    registry_path(app)
        .ok()
        .map(|p| p.with_file_name("wsl-state.json"))
}

pub(super) fn read_saved(app: &AppHandle) -> Saved {
    saved_path(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

pub(super) fn write_saved(app: &AppHandle, saved: &Saved) {
    if let Some(path) = saved_path(app) {
        let tmp = path.with_extension("json.tmp");
        if std::fs::write(&tmp, serde_json::to_vec_pretty(saved).unwrap_or_default()).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

struct Current {
    job: Option<Job>,
    running: bool,
    app: Option<AppHandle>,
    last_emit: Option<Instant>,
}

fn current() -> &'static Mutex<Current> {
    static C: OnceLock<Mutex<Current>> = OnceLock::new();
    C.get_or_init(|| {
        Mutex::new(Current {
            job: None,
            running: false,
            app: None,
            last_emit: None,
        })
    })
}

fn emit_job(force: bool) {
    let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
    if !force
        && c.last_emit
            .is_some_and(|t| t.elapsed() < Duration::from_millis(200))
    {
        return;
    }
    c.last_emit = Some(Instant::now());
    if let (Some(app), job) = (c.app.clone(), c.job.clone()) {
        drop(c);
        let _ = app.emit("guest-job", &job);
        if let Some(job) = job {
            let mut saved = read_saved(&app);
            saved.job = Some(job);
            write_saved(&app, &saved);
        }
    }
}

fn with_job(change: impl FnOnce(&mut Job)) {
    {
        let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
        if let Some(job) = c.job.as_mut() {
            change(job);
        }
    }
}

/// El paso en curso. La descarga también trae bytes; los demás pasos los limpian.
fn job_step(step: &str, done: Option<u64>, total: Option<u64>) {
    let mut changed_step = false;
    with_job(|job| {
        changed_step = job.step != step;
        job.step = step.to_string();
        job.done = done;
        job.total = total;
        if changed_step {
            job.speed = None;
        }
    });
    emit_job(changed_step);
}

/// Una línea del instalador para «Ver lo que está haciendo», sin nombres internos.
fn job_line(line: &str) {
    let clean = line
        .replace("Seldon Host", "el motor de Danil")
        .replace("seldon-host", "danil")
        .replace("seldon-runtime", "motor de Danil");
    with_job(|job| {
        job.lines.push(clean.chars().take(300).collect());
        let extra = job.lines.len().saturating_sub(60);
        job.lines.drain(..extra);
    });
    emit_job(false);
}

pub(super) fn job_speed(bytes_per_second: u64) {
    with_job(|job| job.speed = Some(bytes_per_second));
}

pub(super) fn job_paused() -> bool {
    current()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .job
        .as_ref()
        .is_some_and(|j| j.paused && !j.finished)
}

pub fn pause(paused: bool) {
    with_job(|job| job.paused = paused);
    emit_job(true);
}

/// Cierra el aviso de un trabajo terminado o fallido.
pub fn dismiss(app: &AppHandle) {
    let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
    if c.running {
        return;
    }
    c.job = None;
    drop(c);
    let mut saved = read_saved(app);
    saved.job = None;
    write_saved(app, &saved);
    let _ = app.emit("guest-job", Option::<Job>::None);
}

/// El código de una falla conocida, a partir de lo que dijo WSL o el script.
pub(super) fn classify(error: &Failure) -> JobError {
    let code = error["code"].as_str().unwrap_or("io").to_string();
    let detail = error["detail"].as_str().unwrap_or_default().to_string();
    let low = detail.to_lowercase();
    let code = if low.contains("hcs_e_service_not_available")
        || low.contains("hcs_e_hyperv_not_installed")
        || low.contains("virtualiz")
    {
        "reboot_required".to_string()
    } else if low.contains("could not get lock") || low.contains("dpkg lock") {
        "apt_lock".to_string()
    } else if low.contains("already exists")
        || low.contains("ya existe")
        || low.contains("error_already_exists")
    {
        "already_installed".to_string()
    } else if low.contains("could not resolve") || low.contains("temporary failure resolving") {
        "network".to_string()
    } else {
        code
    };
    JobError { code, detail }
}

pub(super) fn start(
    app: &AppHandle,
    kind: &str,
    target: &str,
    label: &str,
    user: Option<&str>,
    work: impl FnOnce(&AppHandle) -> Result<(), Failure> + Send + 'static,
) -> Result<Job, Job> {
    start_in(ChannelKind::Wsl, app, kind, target, label, user, work)
}

fn start_in(
    channel: ChannelKind,
    app: &AppHandle,
    kind: &str,
    target: &str,
    label: &str,
    user: Option<&str>,
    work: impl FnOnce(&AppHandle) -> Result<(), Failure> + Send + 'static,
) -> Result<Job, Job> {
    let job = Job {
        id: uuid::Uuid::new_v4().to_string(),
        channel: channel.as_str().to_string(),
        kind: kind.to_string(),
        target: target.to_string(),
        label: label.to_string(),
        user: user.map(String::from),
        step: if kind == "enable" {
            "permission".into()
        } else if kind == "install" {
            "download".into()
        } else {
            "check".into()
        },
        done: None,
        total: None,
        speed: None,
        paused: false,
        lines: Vec::new(),
        error: None,
        finished: false,
        started_at: now_ms(),
    };
    {
        let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
        if c.running {
            // Un segundo clic se engancha al que ya corre.
            return Err(c.job.clone().unwrap_or(job));
        }
        c.running = true;
        c.app = Some(app.clone());
        c.job = Some(job.clone());
    }
    emit_job(true);
    let app = app.clone();
    std::thread::spawn(move || {
        let result = work(&app);
        with_job(|job| {
            job.finished = true;
            job.paused = false;
            match &result {
                Ok(()) => job.step = "done".into(),
                Err(e) => job.error = Some(classify(e)),
            }
        });
        {
            let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
            c.running = false;
        }
        emit_job(true);
        let _ = app.emit("guest-state-changed", ());
    });
    Ok(job)
}

pub fn start_connect(
    app: &AppHandle,
    distro: &str,
    label: &str,
    user: Option<String>,
    password: Option<String>,
    workspace: Option<(String, String)>,
) -> Result<Job, Job> {
    let (d, l) = (distro.to_string(), label.to_string());
    let shown = user.clone();
    start(
        app,
        "connect",
        distro,
        label,
        shown.as_deref(),
        move |app| {
            let ws = workspace.as_ref().map(|(i, n)| (i.as_str(), n.as_str()));
            install_engine(app, &d, user.as_deref(), password.as_deref(), &l, ws).map(|_| ())
        },
    )
}

/// El trabajo en curso o el último. Uno guardado que nadie corre es de una
/// ventana que se cerró a la mitad: se da por interrumpido.
pub fn job(app: &AppHandle) -> Option<Job> {
    let saved = read_saved(app);
    {
        let mut c = current().lock().unwrap_or_else(|p| p.into_inner());
        c.app.get_or_insert_with(|| app.clone());
        if c.job.is_none() {
            if let Some(mut job) = saved.job.clone() {
                if !job.finished {
                    job.finished = true;
                    if job.kind != "enable" {
                        job.error = Some(JobError {
                            code: "interrupted".into(),
                            detail: String::new(),
                        });
                    } else {
                        job.step = "done".into();
                    }
                }
                c.job = Some(job);
            }
        }
    }
    current()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .job
        .clone()
}

pub fn forget_resume(app: &AppHandle) {
    let mut saved = read_saved(app);
    saved.resume = None;
    write_saved(app, &saved);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry_json(distro: &str) -> Value {
        json!({ "distro": distro, "user": "mau", "home": "/home/mau", "name": distro, "added_at": 1 })
    }

    fn sample(distro: &str) -> ChildEntry {
        serde_json::from_value(entry_json(distro)).expect("entry")
    }

    fn saved(path: &std::path::Path) -> Value {
        serde_json::from_slice(&std::fs::read(path).expect("read")).expect("json")
    }

    #[test]
    fn a_registry_that_cannot_be_read_is_not_overwritten() {
        let dir = tempfile::tempdir().expect("tmp");
        let path = dir.path().join("wsl-children.json");
        std::fs::write(&path, b"[{\"distro\": \"Ubuntu\", \"us").expect("write");
        let result = update_at(&path, |entries| entries.push(sample("Debian")));
        assert!(
            result.is_err(),
            "guardar sobre un registro roto tiene que fallar"
        );
        assert_eq!(
            std::fs::read(&path).expect("read"),
            b"[{\"distro\": \"Ubuntu\", \"us"
        );
    }

    #[test]
    fn saving_keeps_entries_and_fields_this_version_does_not_know() {
        let dir = tempfile::tempdir().expect("tmp");
        let path = dir.path().join("wsl-children.json");
        let mut known = entry_json("Ubuntu");
        known["later"] = json!({ "kept": true });
        let unknown = json!({ "channel": "lima", "guest": "danil" });
        let file = json!([known, unknown, entry_json("Debian")]);
        std::fs::write(&path, serde_json::to_vec(&file).expect("json")).expect("write");

        update_at(&path, |entries| entries.retain(|e| e.distro != "Debian")).expect("update");

        let after = saved(&path);
        let list = after.as_array().expect("array");
        assert_eq!(list.len(), 2, "{after}");
        assert!(list.contains(&known), "{after}");
        assert!(list.contains(&unknown), "{after}");
    }

    #[test]
    fn reading_skips_what_it_does_not_understand() {
        let dir = tempfile::tempdir().expect("tmp");
        let path = dir.path().join("wsl-children.json");
        let file = json!([entry_json("Ubuntu"), { "channel": "lima" }]);
        std::fs::write(&path, serde_json::to_vec(&file).expect("json")).expect("write");
        let entries = load_at(&path);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].distro, "Ubuntu");
    }

    #[test]
    fn a_missing_registry_starts_empty() {
        let dir = tempfile::tempdir().expect("tmp");
        let path = dir.path().join("wsl-children.json");
        assert!(load_at(&path).is_empty());
        update_at(&path, |entries| entries.push(sample("Ubuntu"))).expect("update");
        assert_eq!(load_at(&path).len(), 1);
    }

    #[test]
    fn the_linux_engine_comes_from_the_lock() {
        let (url, sha, version) = linux_engine().expect("lock");
        assert!(url.starts_with("https://"));
        assert_eq!(sha.len(), 64);
        assert!(version.contains('-'));
    }

    #[test]
    fn stopped_distro_evicts_cached_connection_and_reports_offline() {
        let entry = sample("StoppedProbeTest");
        let id = entry.id();
        conns().lock().unwrap_or_else(|p| p.into_inner()).insert(
            id.clone(),
            Conn {
                address: "127.0.0.1:1".parse().expect("addr"),
                token: "tok".to_string(),
                runtime: "rt".to_string(),
                contract: "c".to_string(),
            },
        );
        let running = vec!["OtherDistro".to_string()];
        let info = status_for_listing(&entry, false, Some(&running));
        assert!(!info.online);
        assert_eq!(info.id, id);
        assert!(
            !conns()
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .contains_key(&id),
            "una distro detenida debe descartar el puerto previo en caché"
        );
    }

    #[test]
    fn guest_read_conn_reads_dual_and_enforces_containment() {
        use std::sync::{
            atomic::{AtomicBool, AtomicUsize, Ordering},
            Arc,
        };

        fn spawn_guest_status(
            expected_token: &str,
            runtime: &str,
            data_dir: &str,
            service: bool,
        ) -> (SocketAddr, Arc<AtomicUsize>, Arc<AtomicBool>) {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
            let addr = listener.local_addr().expect("addr");
            let hits = Arc::new(AtomicUsize::new(0));
            let stop = Arc::new(AtomicBool::new(false));
            let hits_bg = hits.clone();
            let stop_bg = stop.clone();
            let token = expected_token.to_string();
            let runtime = runtime.to_string();
            let data_dir = data_dir.to_string();
            std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    if stop_bg.load(Ordering::SeqCst) {
                        break;
                    }
                    hits_bg.fetch_add(1, Ordering::SeqCst);
                    let mut reader = BufReader::new(stream.try_clone().expect("clone"));
                    let mut line = Vec::new();
                    if reader.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
                        continue;
                    }
                    let req: Value = serde_json::from_slice(&line).expect("req");
                    let resp = if req["token"].as_str() != Some(token.as_str()) {
                        json!({
                            "version": 1,
                            "request_id": req["request_id"],
                            "result": null,
                            "error": {"code": "invalid_token", "message_key": "cli.error.invalid_token", "detail": null},
                        })
                    } else {
                        json!({
                            "version": 1,
                            "request_id": req["request_id"],
                            "result": {
                                "service": service,
                                "runtime": runtime,
                                "data_directory": data_dir,
                            },
                            "error": null,
                        })
                    };
                    let mut bytes = serde_json::to_vec(&resp).expect("resp");
                    bytes.push(b'\n');
                    let mut writer = stream;
                    let _ = writer.write_all(&bytes);
                }
            });
            (addr, hits, stop)
        }

        fn dead_addr() -> SocketAddr {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
            let addr = listener.local_addr().expect("addr");
            drop(listener);
            addr
        }

        let dir = tempfile::tempdir().expect("tmp");
        let guest_dir = "/home/mau/.local/share/seldon-host/data";
        let (legacy_addr, legacy_hits, legacy_stop) =
            spawn_guest_status("legacy-tok", "rt-legacy", guest_dir, true);

        // 1. Solo seldon-endpoint.json presente y autenticado -> fallback exitoso.
        std::fs::write(dir.path().join(GUEST_LEGACY_TOKEN_FILE), b"legacy-tok\n").expect("tok");
        std::fs::write(
            dir.path().join(GUEST_LEGACY_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_LEGACY_TOKEN_FILE}"),
                "runtime": "rt-legacy",
                "contract": "c1",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");

        let conn = read_conn_in(dir.path(), guest_dir).expect("legacy fallback");
        assert_eq!(conn.address, legacy_addr);
        assert_eq!(conn.token, "legacy-tok");
        assert_eq!(conn.runtime, "rt-legacy");
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 1);

        // 2. danil-endpoint.json válido y autenticado -> precedencia sobre legado.
        let (danil_addr, danil_hits, danil_stop) =
            spawn_guest_status("danil-tok", "rt-danil", guest_dir, true);
        std::fs::write(dir.path().join(GUEST_TOKEN_FILE), b"danil-tok\n").expect("tok");
        std::fs::write(
            dir.path().join(GUEST_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": danil_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-danil",
                "contract": "c2",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");

        let conn = read_conn_in(dir.path(), guest_dir).expect("primary preferred");
        assert_eq!(conn.address, danil_addr);
        assert_eq!(conn.token, "danil-tok");
        assert_eq!(conn.runtime, "rt-danil");
        assert_eq!(danil_hits.load(Ordering::SeqCst), 1);
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 1);

        // 3. danil-endpoint.json válido pero puerto muerto con seldon-endpoint.json vivo -> fallback controlado.
        let dead = dead_addr();
        std::fs::write(
            dir.path().join(GUEST_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": dead.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-danil",
                "contract": "c2",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        let conn = read_conn_in(dir.path(), guest_dir).expect("dead primary falls back");
        assert_eq!(conn.address, legacy_addr);
        assert_eq!(conn.runtime, "rt-legacy");
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 2);

        // 4. Ambos muertos -> app_unavailable (nunca Ok(primary) muerto).
        let dead_dir = tempfile::tempdir().expect("dead tmp");
        std::fs::write(dead_dir.path().join(GUEST_TOKEN_FILE), b"danil-tok\n").expect("tok");
        std::fs::write(
            dead_dir.path().join(GUEST_LEGACY_TOKEN_FILE),
            b"legacy-tok\n",
        )
        .expect("tok");
        std::fs::write(
            dead_dir.path().join(GUEST_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": dead.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-danil",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        std::fs::write(
            dead_dir.path().join(GUEST_LEGACY_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": dead_addr().to_string(),
                "token_file": format!("{guest_dir}/{GUEST_LEGACY_TOKEN_FILE}"),
                "runtime": "rt-legacy",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        let err = read_conn_in(dead_dir.path(), guest_dir)
            .err()
            .expect("both dead must fail with app_unavailable");
        assert_eq!(err["code"], "app_unavailable");

        // 5. danil-endpoint.json sin data_directory y demás vectores envenenados -> falla cerrado sin fallback.
        let hits_before = legacy_hits.load(Ordering::SeqCst);
        for bad in [
            json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-missing-dir",
            }),
            json!({
                "address": "192.0.2.5:1234",
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-bad",
                "data_directory": guest_dir,
            }),
            json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_LEGACY_TOKEN_FILE}"),
                "runtime": "rt-cross",
                "data_directory": guest_dir,
            }),
            json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{guest_dir}/../otro/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-dotdot",
                "data_directory": guest_dir,
            }),
            json!({
                "address": legacy_addr.to_string(),
                "token_file": "/etc/passwd",
                "runtime": "rt-outside",
                "data_directory": guest_dir,
            }),
            json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-wrong-dir",
                "data_directory": "/tmp/otro",
            }),
        ] {
            std::fs::write(
                dir.path().join(GUEST_ENDPOINT_FILE),
                serde_json::to_vec(&bad).expect("json"),
            )
            .expect("write");
            let err = read_conn_in(dir.path(), guest_dir)
                .err()
                .expect("poisoned must fail closed");
            assert_eq!(err["code"], "endpoint_untrusted", "{bad}");
        }

        // JSON malformado en danil-endpoint.json -> falla cerrado sin fallback.
        std::fs::write(dir.path().join(GUEST_ENDPOINT_FILE), b"{broken").expect("write");
        let err = read_conn_in(dir.path(), guest_dir)
            .err()
            .expect("bad json must fail closed");
        assert_eq!(err["code"], "endpoint_untrusted");

        // Hardlink (nlink == 2) en danil-endpoint.json -> falla cerrado sin fallback.
        std::fs::write(
            dir.path().join(GUEST_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": danil_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-danil",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        let alias = dir.path().join("alias.json");
        std::fs::hard_link(dir.path().join(GUEST_ENDPOINT_FILE), &alias).expect("hard_link");
        let err = read_conn_in(dir.path(), guest_dir)
            .err()
            .expect("hardlink must fail closed");
        assert_eq!(err["code"], "endpoint_untrusted");
        std::fs::remove_file(&alias).expect("rm alias");

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            std::fs::remove_file(dir.path().join(GUEST_ENDPOINT_FILE)).expect("rm");
            symlink(
                dir.path().join(GUEST_LEGACY_ENDPOINT_FILE),
                dir.path().join(GUEST_ENDPOINT_FILE),
            )
            .expect("symlink");
            let err = read_conn_in(dir.path(), guest_dir)
                .err()
                .expect("symlink must fail closed");
            assert_eq!(err["code"], "endpoint_untrusted");
        }
        assert_eq!(legacy_hits.load(Ordering::SeqCst), hits_before);

        // 6. danil-endpoint.json válido pero servidor rechaza token -> falla cerrado sin fallback.
        std::fs::remove_file(dir.path().join(GUEST_ENDPOINT_FILE)).expect("rm");
        std::fs::write(dir.path().join(GUEST_TOKEN_FILE), b"wrong-tok\n").expect("tok");
        std::fs::write(
            dir.path().join(GUEST_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": danil_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_TOKEN_FILE}"),
                "runtime": "rt-danil",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        let err = read_conn_in(dir.path(), guest_dir)
            .err()
            .expect("unauthenticated primary must fail closed");
        assert_eq!(err["code"], "endpoint_untrusted");
        assert_eq!(legacy_hits.load(Ordering::SeqCst), hits_before);

        // 7. legacy con status inválido / no autenticado -> rechazado con endpoint_untrusted.
        let bad_legacy_dir = tempfile::tempdir().expect("bad legacy tmp");
        let (bad_addr, _, bad_stop) =
            spawn_guest_status("other-secret", "rt-legacy", guest_dir, true);
        std::fs::write(
            bad_legacy_dir.path().join(GUEST_LEGACY_TOKEN_FILE),
            b"legacy-tok\n",
        )
        .expect("tok");
        std::fs::write(
            bad_legacy_dir.path().join(GUEST_LEGACY_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": bad_addr.to_string(),
                "token_file": format!("{guest_dir}/{GUEST_LEGACY_TOKEN_FILE}"),
                "runtime": "rt-legacy",
                "data_directory": guest_dir,
            }))
            .expect("json"),
        )
        .expect("write");
        let err = read_conn_in(bad_legacy_dir.path(), guest_dir)
            .err()
            .expect("unauthenticated legacy must fail closed");
        assert_eq!(err["code"], "endpoint_untrusted");

        legacy_stop.store(true, Ordering::SeqCst);
        danil_stop.store(true, Ordering::SeqCst);
        bad_stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn guest_data_dirs_prefers_danil_host_with_legacy_fallback() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        use std::sync::Arc;

        let (primary, legacy) = guest_data_dirs("/home/alice/");
        assert_eq!(primary, "/home/alice/.local/share/danil-host/data");
        assert_eq!(legacy, "/home/alice/.local/share/seldon-host/data");

        let primary_dir = tempfile::tempdir().expect("primary tmp");
        let legacy_dir = tempfile::tempdir().expect("legacy tmp");
        // 1. Sin descriptor en ninguna carpeta devuelve app_unavailable.
        let err = read_conn_in_roots(primary_dir.path(), &primary, legacy_dir.path(), &legacy)
            .err()
            .expect("empty roots must fail");
        assert_eq!(err["code"], "app_unavailable");

        // 2. Servidor vivo en seldon-host con danil-host vacío -> fallback exitoso.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let legacy_addr = listener.local_addr().expect("addr");
        listener.set_nonblocking(true).expect("nonblocking");
        let hits = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let hits_t = Arc::clone(&hits);
        let stop_t = Arc::clone(&stop);
        let legacy_dir_str = legacy.clone();
        std::thread::spawn(move || {
            while !stop_t.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        hits_t.fetch_add(1, Ordering::SeqCst);
                        let mut line = String::new();
                        let mut reader = BufReader::new(stream.try_clone().expect("clone"));
                        let _ = reader.read_line(&mut line);
                        let req: Value = serde_json::from_str(&line).unwrap_or(Value::Null);
                        let ok = req["token"].as_str() == Some("legacy-tok")
                            && req["command"].as_str() == Some("status");
                        let reply = if ok {
                            json!({"version": 1, "result": {"service": true, "runtime": "rt-legacy", "data_directory": legacy_dir_str}})
                        } else {
                            json!({"version": 1, "error": {"code": "unauthorized"}})
                        };
                        let _ = stream.write_all(format!("{reply}\n").as_bytes());
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        std::fs::write(legacy_dir.path().join(GUEST_LEGACY_TOKEN_FILE), b"legacy-tok\n").expect("tok");
        std::fs::write(
            legacy_dir.path().join(GUEST_LEGACY_ENDPOINT_FILE),
            serde_json::to_vec(&json!({
                "address": legacy_addr.to_string(),
                "token_file": format!("{legacy}/{GUEST_LEGACY_TOKEN_FILE}"),
                "runtime": "rt-legacy",
                "contract": "c1",
                "data_directory": legacy,
            }))
            .expect("json"),
        )
        .expect("write");

        let conn = read_conn_in_roots(primary_dir.path(), &primary, legacy_dir.path(), &legacy)
            .expect("missing primary must fall back to live legacy");
        assert_eq!(conn.address, legacy_addr);
        assert_eq!(conn.runtime, "rt-legacy");
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // 3. Descriptor corrupto en danil-host falla cerrado (0 hits adicionales al legado).
        std::fs::write(primary_dir.path().join(GUEST_ENDPOINT_FILE), b"{roto").expect("corrupt");
        let err = read_conn_in_roots(primary_dir.path(), &primary, legacy_dir.path(), &legacy)
            .err()
            .expect("corrupt primary must fail closed");
        assert_eq!(err["code"], "endpoint_untrusted");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
        stop.store(true, Ordering::SeqCst);
    }
}
