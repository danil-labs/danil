//! Cliente RPC1 sin arranque ni dependencia del motor. `probe` pregunta por un
//! descriptor conocido; la selección fija host, build y datos, y un cambio
//! requiere seleccionarlo de nuevo.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    fs::File,
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
mod link;
pub mod push;
#[cfg(windows)]
mod windows;
use danil_engine_protocol::{
    Endpoint, Error, Request, Response, Result, Selection, MAX_FRAME, PRODUCT, PUSH_STREAM_FEATURE,
    VERSION,
};
use link::{Failure, Link, Pushes};

// Una conexión con más peticiones en vuelo que esto abre otra: pasadas 32 el
// motor deja de leer y una orden lenta frenaría a las demás.
const PER_LINK: usize = 16;
const MAX_LINKS: usize = 4;
// El motor cierra a los 120 s una conexión sin nada en vuelo ni suscripciones.
const LINK_IDLE: Duration = Duration::from_secs(90);
const RECHECK: Duration = Duration::from_secs(5);

pub const ENDPOINT_FILE: &str = "danil-endpoint.json";
pub const LEGACY_ENDPOINT_FILE: &str = "seldon-endpoint.json";
pub const CAPABILITIES_FILE: &str = "danil-endpoint.capabilities.json";
pub const LEGACY_CAPABILITIES_FILE: &str = "seldon-endpoint.capabilities.json";
pub const TOKEN_FILE: &str = "danil-token";
pub const LEGACY_TOKEN_FILE: &str = "seldon-token";
pub const RUNTIME_LOCK_FILE: &str = "danil-runtime.lock";
pub const LEGACY_RUNTIME_LOCK_FILE: &str = "seldon-runtime.lock";

#[derive(Clone, Debug)]
pub struct ProbedEndpoint {
    pub path: PathBuf,
    pub endpoint: Endpoint,
    pub status: Value,
}

/// Sidecar de capacidades emparejado con el descriptor elegido; nunca mezcla nombres.
pub fn capabilities_path_for(endpoint_path: &Path) -> Option<PathBuf> {
    match endpoint_path.file_name().and_then(OsStr::to_str) {
        Some(ENDPOINT_FILE) => Some(endpoint_path.with_file_name(CAPABILITIES_FILE)),
        Some(LEGACY_ENDPOINT_FILE) => Some(endpoint_path.with_file_name(LEGACY_CAPABILITIES_FILE)),
        _ => None,
    }
}

pub fn contract() -> String {
    format!(
        "{:x}",
        Sha256::digest(danil_engine_protocol::MANIFEST.as_bytes())
    )
}

struct Snapshot {
    path: PathBuf,
    bytes: Vec<u8>,
    device: u64,
    inode: u64,
}

fn open_private_optional(path: &Path) -> Result<Option<(File, u64, u64)>> {
    if !path.is_absolute() {
        return Err(Error::new("invalid_token"));
    }
    let before = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(Error::new("invalid_token")),
    };
    if !before.is_file() || before.file_type().is_symlink() {
        return Err(Error::new("invalid_token"));
    }
    #[cfg(unix)]
    {
        use std::{
            fs::OpenOptions,
            os::unix::fs::{MetadataExt, OpenOptionsExt},
        };
        if before.uid() != unsafe { libc::geteuid() }
            || before.mode() & 0o077 != 0
            || before.nlink() != 1
        {
            return Err(Error::new("invalid_token"));
        }
        let mut options = OpenOptions::new();
        options.read(true).custom_flags(libc::O_NOFOLLOW);
        let file = match options.open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Error::new("invalid_token")),
        };
        let after = file.metadata().map_err(|_| Error::new("invalid_token"))?;
        if !after.is_file()
            || before.dev() != after.dev()
            || before.ino() != after.ino()
            || after.uid() != unsafe { libc::geteuid() }
            || after.mode() & 0o077 != 0
            || after.nlink() != 1
        {
            return Err(Error::new("invalid_token"));
        }
        Ok(Some((file, after.dev(), after.ino())))
    }
    #[cfg(windows)]
    {
        let _ = before;
        let file = match windows::open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Error::new("invalid_token")),
        };
        let after = windows::identity(&file).ok_or_else(|| Error::new("invalid_token"))?;
        if after.directory || after.links != 1 || !windows::owned_exclusively(&file) {
            return Err(Error::new("invalid_token"));
        }
        Ok(Some((file, after.device, after.inode)))
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = before;
        Err(Error::new("unsupported"))
    }
}

fn read_private_optional(path: &Path) -> Result<Option<Snapshot>> {
    let Some((file, device, inode)) = open_private_optional(path)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(MAX_FRAME + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Error::new("invalid_token"))?;
    if bytes.len() as u64 > MAX_FRAME {
        return Err(Error::new("invalid_token"));
    }
    Ok(Some(Snapshot {
        path: path.to_owned(),
        bytes,
        device,
        inode,
    }))
}

fn private_file(path: &Path) -> Result<Snapshot> {
    if !path.is_absolute() {
        return Err(Error::new("invalid_request"));
    }
    read_private_optional(path)?.ok_or_else(|| Error::new("io"))
}
pub fn private_directory(path: &Path) -> Result<()> {
    let meta = std::fs::symlink_metadata(path)?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(Error::new("invalid_request"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
            return Err(Error::new("invalid_request"));
        }
    }
    #[cfg(windows)]
    {
        let directory = windows::open(path)?;
        let opened = windows::identity(&directory).ok_or_else(|| Error::new("invalid_request"))?;
        if !opened.directory || !windows::owned_exclusively(&directory) {
            return Err(Error::new("invalid_request"));
        }
    }
    #[cfg(not(any(unix, windows)))]
    return Err(Error::new("unsupported"));
    Ok(())
}
/// Crea la carpeta si falta y la deja solo al usuario: `0700` en Unix; en Windows,
/// sin la herencia del perfil (`%LOCALAPPDATA%` puede conceder acceso a otros).
pub fn make_private_directory(path: &Path) -> Result<()> {
    std::fs::create_dir_all(path)?;
    let meta = std::fs::symlink_metadata(path)?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(Error::new("invalid_request"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(windows)]
    if private_directory(path).is_err() {
        windows::make_private(path)?;
    }
    private_directory(path)
}
fn unchanged(snapshot: &Snapshot) -> Result<()> {
    let current = private_file(&snapshot.path)?;
    if current.device != snapshot.device
        || current.inode != snapshot.inode
        || current.bytes != snapshot.bytes
    {
        return Err(Error::new("invalid_token"));
    }
    Ok(())
}

fn exchange(
    address: &std::net::SocketAddr,
    request: &Request,
    timeout: Duration,
) -> Result<Response> {
    let mut socket = TcpStream::connect_timeout(address, timeout.min(Duration::from_secs(3)))
        .map_err(|_| Error::new("app_unavailable"))?;
    socket.set_read_timeout(Some(timeout))?;
    socket.set_write_timeout(Some(timeout))?;
    let mut body = serde_json::to_vec(request)?;
    if body.len() as u64 >= MAX_FRAME {
        return Err(Error::new("invalid_request"));
    }
    body.push(b'\n');
    socket.write_all(&body).map_err(|_| Error::new("io"))?;
    let mut line = Vec::new();
    BufReader::new(socket.take(MAX_FRAME + 1)).read_until(b'\n', &mut line)?;
    if line.len() as u64 > MAX_FRAME {
        return Err(Error::new("response_too_large"));
    }
    let response: Response = serde_json::from_slice(&line)?;
    if response.version != VERSION || response.request_id != request.request_id {
        return Err(Error::new("version_mismatch"));
    }
    Ok(response)
}
fn announces_push(status: &Value) -> bool {
    status["service_features"]
        .as_array()
        .is_some_and(|features| features.iter().any(|f| f == PUSH_STREAM_FEATURE))
}
fn reply(response: Response) -> Result<Value> {
    match (response.result, response.error) {
        (Some(value), None) => Ok(value),
        (None, Some(error)) => Err(error),
        _ => Err(Error::new("invalid_request")),
    }
}

/// Una petición RPC1 suelta a una dirección local con su token, sin selección:
/// los servicios de 0.2.74 guardan el token dentro de su `endpoint.json`.
pub fn call(
    address: std::net::SocketAddr,
    token: &str,
    command: &str,
    args: Value,
    timeout: Duration,
) -> Result<Value> {
    if !address.ip().is_loopback() {
        return Err(Error::new("invalid_request"));
    }
    let request = Request {
        version: VERSION,
        token: token.to_owned(),
        workspace: None,
        folder: None,
        command: command.to_owned(),
        args,
        request_id: uuid::Uuid::new_v4().to_string(),
    };
    reply(exchange(&address, &request, timeout)?)
}

fn validate_private_dir(path: &Path, missing_ok: bool) -> Result<bool> {
    if !path.is_absolute() {
        return Err(Error::new("invalid_request"));
    }
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return if missing_ok {
                Ok(false)
            } else {
                Err(Error::new("io"))
            };
        }
        Err(_) => return Err(Error::new("invalid_token")),
    };
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(Error::new("invalid_token"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.uid() != unsafe { libc::geteuid() } || meta.mode() & 0o077 != 0 {
            return Err(Error::new("invalid_token"));
        }
    }
    #[cfg(windows)]
    {
        let directory = match windows::open(path) {
            Ok(directory) => directory,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return if missing_ok {
                    Ok(false)
                } else {
                    Err(Error::new("io"))
                };
            }
            Err(_) => return Err(Error::new("invalid_token")),
        };
        let opened = windows::identity(&directory).ok_or_else(|| Error::new("invalid_token"))?;
        if !opened.directory || !windows::owned_exclusively(&directory) {
            return Err(Error::new("invalid_token"));
        }
    }
    #[cfg(not(any(unix, windows)))]
    return Err(Error::new("unsupported"));
    Ok(true)
}

/// Comprueba ambos candados (`danil-runtime.lock` y `seldon-runtime.lock`) sin seguir
/// symlinks ni reparse points; falla cerrado si cualquiera está manipulado.
pub fn runtime_lock_held(data_dir: &Path) -> Result<bool> {
    if !validate_private_dir(data_dir, true)? {
        return Ok(false);
    }
    let mut held = false;
    for name in [RUNTIME_LOCK_FILE, LEGACY_RUNTIME_LOCK_FILE] {
        let Some((file, _, _)) = open_private_optional(&data_dir.join(name))? else {
            continue;
        };
        match file.try_lock() {
            Ok(()) => {}
            Err(std::fs::TryLockError::WouldBlock) => held = true,
            Err(std::fs::TryLockError::Error(_)) => return Err(Error::new("invalid_token")),
        }
    }
    Ok(held)
}

fn has_dot_components(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::ParentDir | Component::CurDir))
}

fn expected_token_for(endpoint_path: &Path) -> Option<&'static str> {
    match endpoint_path.file_name().and_then(OsStr::to_str) {
        Some(ENDPOINT_FILE) => Some(TOKEN_FILE),
        Some(LEGACY_ENDPOINT_FILE) => Some(LEGACY_TOKEN_FILE),
        _ => None,
    }
}

fn canonical_data_dir(data_dir: &Path) -> Result<PathBuf> {
    validate_private_dir(data_dir, false)?;
    std::fs::canonicalize(data_dir).map_err(|_| Error::new("invalid_token"))
}

struct ValidatedCandidate {
    path: PathBuf,
    endpoint: Endpoint,
    token: String,
}

fn validate_contained_token(
    endpoint: &Endpoint,
    canonical_dir: &Path,
    expected_token_name: &str,
) -> Result<String> {
    if !endpoint.data_directory.is_absolute() || has_dot_components(&endpoint.data_directory) {
        return Err(Error::new("invalid_token"));
    }
    let data_meta = std::fs::symlink_metadata(&endpoint.data_directory)
        .map_err(|_| Error::new("invalid_token"))?;
    if !data_meta.is_dir() || data_meta.file_type().is_symlink() {
        return Err(Error::new("invalid_token"));
    }
    let endpoint_dir =
        std::fs::canonicalize(&endpoint.data_directory).map_err(|_| Error::new("invalid_token"))?;
    if endpoint_dir != canonical_dir {
        return Err(Error::new("invalid_token"));
    }
    if !endpoint.token_file.is_absolute()
        || has_dot_components(&endpoint.token_file)
        || endpoint.token_file.file_name() != Some(OsStr::new(expected_token_name))
    {
        return Err(Error::new("invalid_token"));
    }
    let parent = endpoint
        .token_file
        .parent()
        .ok_or_else(|| Error::new("invalid_token"))?;
    let parent_meta = std::fs::symlink_metadata(parent).map_err(|_| Error::new("invalid_token"))?;
    if !parent_meta.is_dir() || parent_meta.file_type().is_symlink() {
        return Err(Error::new("invalid_token"));
    }
    let canonical_parent =
        std::fs::canonicalize(parent).map_err(|_| Error::new("invalid_token"))?;
    if canonical_parent != canonical_dir {
        return Err(Error::new("invalid_token"));
    }
    let credential =
        read_private_optional(&endpoint.token_file)?.ok_or_else(|| Error::new("invalid_token"))?;
    parse_token(&credential.bytes)
}

fn parse_token(bytes: &[u8]) -> Result<String> {
    let token = std::str::from_utf8(bytes)
        .map_err(|_| Error::new("invalid_token"))?
        .trim()
        .to_owned();
    if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_whitespace) {
        return Err(Error::new("invalid_token"));
    }
    Ok(token)
}

fn load_candidate(
    data_dir: &Path,
    canonical_dir: &Path,
    endpoint_name: &str,
    expected_token_name: &str,
    same_contract: bool,
) -> Result<Option<ValidatedCandidate>> {
    let path = data_dir.join(endpoint_name);
    let Some(descriptor) = read_private_optional(&path)? else {
        return Ok(None);
    };
    let endpoint: Endpoint =
        serde_json::from_slice(&descriptor.bytes).map_err(|_| Error::new("invalid_token"))?;
    if !endpoint.address.ip().is_loopback() {
        return Err(Error::new("invalid_token"));
    }
    let token = validate_contained_token(&endpoint, canonical_dir, expected_token_name)?;
    if endpoint.version != VERSION
        || endpoint.product != PRODUCT
        || (same_contract && endpoint.contract != contract())
    {
        return Err(Error::new("version_mismatch"));
    }
    Ok(Some(ValidatedCandidate {
        path,
        endpoint,
        token,
    }))
}

fn send_candidate(
    candidate: &ValidatedCandidate,
    command: &str,
    args: Value,
    timeout: Duration,
) -> Result<Value> {
    let request = Request {
        version: VERSION,
        token: candidate.token.clone(),
        workspace: None,
        folder: None,
        command: command.into(),
        args,
        request_id: uuid::Uuid::new_v4().to_string(),
    };
    reply(exchange(&candidate.endpoint.address, &request, timeout)?)
}

fn probe_candidate(
    candidate: &ValidatedCandidate,
    canonical_dir: &Path,
    timeout: Duration,
) -> Result<Value> {
    let status = send_candidate(candidate, "status", json!({}), timeout)?;
    let status_dir = status["data_directory"]
        .as_str()
        .map(Path::new)
        .filter(|path| path.is_absolute() && !has_dot_components(path))
        .and_then(|path| std::fs::canonicalize(path).ok());
    if status["runtime"] != candidate.endpoint.runtime.as_str()
        || status["service"] != true
        || status_dir.as_deref() != Some(canonical_dir)
    {
        return Err(Error::new("version_mismatch"));
    }
    Ok(status)
}

fn probe_data_dir_inner(
    data_dir: &Path,
    same_contract: bool,
    timeout: Duration,
) -> Result<ProbedEndpoint> {
    let canonical_dir = canonical_data_dir(data_dir)?;
    let primary_err = match load_candidate(
        data_dir,
        &canonical_dir,
        ENDPOINT_FILE,
        TOKEN_FILE,
        same_contract,
    )? {
        Some(primary) => match probe_candidate(&primary, &canonical_dir, timeout) {
            Ok(status) => {
                return Ok(ProbedEndpoint {
                    path: primary.path,
                    endpoint: primary.endpoint,
                    status,
                });
            }
            Err(error) if error.code == "app_unavailable" => error,
            Err(error) => return Err(error),
        },
        None => Error::new("io"),
    };
    let Some(legacy) = load_candidate(
        data_dir,
        &canonical_dir,
        LEGACY_ENDPOINT_FILE,
        LEGACY_TOKEN_FILE,
        same_contract,
    )?
    else {
        return Err(primary_err);
    };
    let status = probe_candidate(&legacy, &canonical_dir, timeout)?;
    Ok(ProbedEndpoint {
        path: legacy.path,
        endpoint: legacy.endpoint,
        status,
    })
}

/// Lectura dual (`danil-endpoint.json` → `seldon-endpoint.json`) con precedencia fail-closed.
pub fn probe_data_dir(data_dir: &Path) -> Result<ProbedEndpoint> {
    probe_data_dir_inner(data_dir, true, Duration::from_secs(3))
}

/// Igual que `probe_data_dir`, tolerando un motor con otro contrato de comandos.
pub fn probe_data_dir_any_contract(data_dir: &Path) -> Result<ProbedEndpoint> {
    probe_data_dir_inner(data_dir, false, Duration::from_secs(3))
}

/// El descriptor y el `status` del motor que lo escribió, con las mismas
/// comprobaciones de archivo privado que la selección. `app_unavailable` si nadie escucha.
pub fn probe(endpoint_path: &Path) -> Result<(Endpoint, Value)> {
    let (endpoint, status) = request_endpoint(endpoint_path, "status", Duration::from_secs(3))?;
    if status["runtime"] != endpoint.runtime.as_str() || status["service"] != true {
        return Err(Error::new("version_mismatch"));
    }
    Ok((endpoint, status))
}

/// Una orden sin argumentos al motor que escribió el descriptor, con las comprobaciones de `probe`.
pub fn request_endpoint(
    endpoint_path: &Path,
    command: &str,
    timeout: Duration,
) -> Result<(Endpoint, Value)> {
    request(endpoint_path, command, json!({}), timeout, true)
}

/// Lo mismo a un motor de otro contrato, el de la versión anterior tras actualizar:
/// solo para `status` y `service stop`, que no cambian entre contratos.
pub fn request_any_contract(
    endpoint_path: &Path,
    command: &str,
    timeout: Duration,
) -> Result<(Endpoint, Value)> {
    request(endpoint_path, command, json!({}), timeout, false)
}

/// «Actualizar ya»: `service stop` con `force` corta los turnos del motor anterior.
/// Uno anterior a la orden ignora el argumento y se niega con `task_busy`.
pub fn force_stop_any_contract(
    endpoint_path: &Path,
    timeout: Duration,
) -> Result<(Endpoint, Value)> {
    request(
        endpoint_path,
        "service stop",
        json!({"force": true}),
        timeout,
        false,
    )
}

fn request(
    endpoint_path: &Path,
    command: &str,
    args: Value,
    timeout: Duration,
    same_contract: bool,
) -> Result<(Endpoint, Value)> {
    let descriptor = private_file(endpoint_path)?;
    let endpoint: Endpoint =
        serde_json::from_slice(&descriptor.bytes).map_err(|_| Error::new("invalid_token"))?;
    if !endpoint.address.ip().is_loopback() {
        return Err(Error::new("invalid_token"));
    }
    let token = if let Some(expected_token_name) = expected_token_for(endpoint_path) {
        let parent = endpoint_path
            .parent()
            .ok_or_else(|| Error::new("invalid_token"))?;
        let canonical_dir = canonical_data_dir(parent)?;
        validate_contained_token(&endpoint, &canonical_dir, expected_token_name)?
    } else {
        let credential = private_file(&endpoint.token_file)?;
        parse_token(&credential.bytes)?
    };
    if endpoint.version != VERSION
        || endpoint.product != PRODUCT
        || (same_contract && endpoint.contract != contract())
    {
        return Err(Error::new("version_mismatch"));
    }
    let request = Request {
        version: VERSION,
        token,
        workspace: None,
        folder: None,
        command: command.into(),
        args,
        request_id: uuid::Uuid::new_v4().to_string(),
    };
    let value = reply(exchange(&endpoint.address, &request, timeout)?)?;
    Ok((endpoint, value))
}

pub struct Client {
    selection: Selection,
    endpoint: Endpoint,
    selection_file: Snapshot,
    descriptor: Snapshot,
    credential: Snapshot,
    token: String,
    status: Value,
    push: bool,
    links: Mutex<Links>,
}

#[derive(Default)]
struct Links {
    pool: Vec<Arc<Link>>,
    backoff: Backoff,
    checked: Option<Instant>,
}

/// Espera entre conexiones fallidas: 100 ms que se doblan hasta 2 s.
#[derive(Default)]
pub(crate) struct Backoff {
    failures: u32,
    until: Option<Instant>,
}
impl Backoff {
    pub(crate) fn delay(&self) -> Duration {
        if self.failures == 0 {
            return Duration::ZERO;
        }
        Duration::from_millis(100 << self.failures.min(5).saturating_sub(1))
            .min(Duration::from_secs(2))
    }
    fn waiting(&self) -> bool {
        self.until.is_some_and(|until| Instant::now() < until)
    }
    pub(crate) fn fail(&mut self) {
        self.failures = self.failures.saturating_add(1);
        self.until = Some(Instant::now() + self.delay());
    }
    pub(crate) fn reset(&mut self) {
        *self = Self::default();
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        for link in self
            .links
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .pool
            .drain(..)
        {
            link.close();
        }
    }
}
impl Client {
    pub fn select(path: &Path) -> Result<Self> {
        let selection_file = private_file(path)?;
        let selection: Selection = serde_json::from_slice(&selection_file.bytes)?;
        let descriptor = private_file(&selection.endpoint)?;
        let endpoint: Endpoint = serde_json::from_slice(&descriptor.bytes)?;
        if selection.version != VERSION
            || endpoint.version != VERSION
            || endpoint.product != PRODUCT
            // El contrato del motor puede ser otro que el de la ventana: los cambios son aditivos.
            || endpoint.contract != selection.contract
            || endpoint.runtime != selection.runtime
            || endpoint.data_directory != selection.data_directory
            || endpoint.token_file != selection.credential
            || !endpoint.address.ip().is_loopback()
            || selection.runtime.is_empty()
            || selection.service_build.is_empty()
            || !selection.data_directory.is_absolute()
            || !selection.window_data.is_absolute()
            || selection.window_data == selection.data_directory
        {
            return Err(Error::new("version_mismatch"));
        }
        if let Some(expected_token_name) = expected_token_for(&selection.endpoint) {
            let canonical_dir = canonical_data_dir(&selection.data_directory)?;
            if has_dot_components(&selection.endpoint) {
                return Err(Error::new("invalid_token"));
            }
            let endpoint_parent = selection
                .endpoint
                .parent()
                .ok_or_else(|| Error::new("invalid_token"))?;
            let canonical_parent = canonical_data_dir(endpoint_parent)?;
            if canonical_parent != canonical_dir {
                return Err(Error::new("invalid_token"));
            }
            validate_contained_token(&endpoint, &canonical_dir, expected_token_name)?;
        }
        let credential = private_file(&selection.credential)?;
        let token = std::str::from_utf8(&credential.bytes)
            .map_err(|_| Error::new("invalid_token"))?
            .trim()
            .to_owned();
        if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_whitespace) {
            return Err(Error::new("invalid_token"));
        }
        let mut client = Self {
            selection,
            endpoint,
            selection_file,
            descriptor,
            credential,
            token,
            status: Value::Null,
            push: false,
            links: Mutex::default(),
        };
        let status = client.request("status", None, json!({}), Duration::from_secs(3))?;
        if !client.selected_engine(&status) {
            return Err(Error::new("version_mismatch"));
        }
        client.push = announces_push(&status);
        client.status = status;
        Ok(client)
    }
    fn selected_engine(&self, status: &Value) -> bool {
        status["runtime"] == self.selection.runtime
            && status["product"] == PRODUCT
            && status["contract"] == self.selection.contract
            && status["service"] == true
            && status["protocol_version"] == VERSION
            && status["service_build"] == self.selection.service_build
            && status["data_directory"] == self.selection.data_directory.to_string_lossy().as_ref()
    }
    /// Si el motor anunció `push_stream_v1`: conexión persistente, `service subscribe` y
    /// `service history`. Sin la marca, una conexión por petición como siempre.
    pub fn push_stream(&self) -> bool {
        self.push
    }
    pub fn status(&self) -> &Value {
        &self.status
    }
    pub fn runtime(&self) -> &str {
        &self.endpoint.runtime
    }
    pub fn selection(&self) -> &Selection {
        &self.selection
    }
    pub fn check_selection(&self) -> Result<()> {
        unchanged(&self.selection_file)?;
        unchanged(&self.descriptor)?;
        unchanged(&self.credential)
    }
    pub fn request(
        &self,
        command: &str,
        workspace: Option<String>,
        args: Value,
        timeout: Duration,
    ) -> Result<Value> {
        self.request_scoped(command, workspace, None, args, timeout)
    }
    pub fn request_scoped(
        &self,
        command: &str,
        workspace: Option<String>,
        folder: Option<String>,
        args: Value,
        timeout: Duration,
    ) -> Result<Value> {
        let request = Request {
            version: VERSION,
            token: self.token.clone(),
            workspace,
            folder,
            command: command.to_owned(),
            args,
            request_id: uuid::Uuid::new_v4().to_string(),
        };
        self.request_exact(&request, timeout)
    }
    pub fn request_exact(&self, request: &Request, timeout: Duration) -> Result<Value> {
        if self.push {
            return self.linked(request, timeout);
        }
        self.check_selection()?;
        if request.token != self.token || request.version != VERSION {
            return Err(Error::new("invalid_token"));
        }
        let response = exchange(&self.endpoint.address, request, timeout)?;
        self.check_selection().map_err(|_| Error::new("io"))?;
        reply(response)
    }

    /// Por una conexión ya validada. El par de un socket abierto no cambia: la
    /// selección se comprueba al abrir cada conexión y, como mucho, cada `RECHECK`.
    fn linked(&self, request: &Request, timeout: Duration) -> Result<Value> {
        if request.token != self.token || request.version != VERSION {
            return Err(Error::new("invalid_token"));
        }
        self.recheck()?;
        let mut retried = false;
        loop {
            let link = self.pooled()?;
            match link.call(request, timeout) {
                Ok(response) => return reply(response),
                // Lo que no llegó a salir se manda una vez más por otra conexión.
                Err(Failure::Unsent(_)) if !retried => {
                    link.close();
                    retried = true;
                }
                Err(Failure::Unsent(error) | Failure::Lost(error)) => return Err(error),
            }
        }
    }
    fn recheck(&self) -> Result<()> {
        let mut links = self.links.lock().unwrap_or_else(|p| p.into_inner());
        if links.checked.is_some_and(|at| at.elapsed() < RECHECK) {
            return Ok(());
        }
        if let Err(error) = self.check_selection() {
            for link in links.pool.drain(..) {
                link.close();
            }
            return Err(error);
        }
        links.checked = Some(Instant::now());
        Ok(())
    }
    fn pooled(&self) -> Result<Arc<Link>> {
        let mut links = self.links.lock().unwrap_or_else(|p| p.into_inner());
        links.pool.retain(|link| {
            let keep = link.is_open() && !(link.in_flight() == 0 && link.idle_for() > LINK_IDLE);
            if !keep {
                link.close();
            }
            keep
        });
        if let Some(link) = links.pool.iter().find(|link| link.in_flight() < PER_LINK) {
            return Ok(link.clone());
        }
        if links.pool.len() >= MAX_LINKS {
            if let Some(link) = links.pool.iter().min_by_key(|link| link.in_flight()) {
                return Ok(link.clone());
            }
        }
        if links.backoff.waiting() {
            return Err(Error::new("app_unavailable"));
        }
        match self.open_link(None) {
            Ok(link) => {
                links.backoff.reset();
                links.checked = Some(Instant::now());
                links.pool.push(link.clone());
                Ok(link)
            }
            Err(error) => {
                links.backoff.fail();
                Err(error)
            }
        }
    }
    /// Una conexión nueva al motor seleccionado: la selección sin cambios antes
    /// de mandar el token, y un `status` por ese socket que sea el mismo motor.
    pub(crate) fn open_link(&self, pushes: Option<Pushes>) -> Result<Arc<Link>> {
        self.check_selection()?;
        let link = Link::connect(&self.endpoint.address, pushes)?;
        let status = self.call_on(&link, "status", json!({}), Duration::from_secs(3));
        match status {
            Ok(status) if self.selected_engine(&status) && announces_push(&status) => Ok(link),
            Ok(_) => {
                link.close();
                Err(Error::new("version_mismatch"))
            }
            Err(error) => {
                link.close();
                Err(error)
            }
        }
    }
    pub(crate) fn call_on(
        &self,
        link: &Link,
        command: &str,
        args: Value,
        timeout: Duration,
    ) -> Result<Value> {
        let request = Request {
            version: VERSION,
            token: self.token.clone(),
            workspace: None,
            folder: None,
            command: command.to_owned(),
            args,
            request_id: uuid::Uuid::new_v4().to_string(),
        };
        match link.call(&request, timeout) {
            Ok(response) => reply(response),
            Err(Failure::Unsent(error) | Failure::Lost(error)) => Err(error),
        }
    }
    pub fn invoke(
        &self,
        command: &str,
        workspace: Option<String>,
        arguments: Value,
    ) -> Result<Value> {
        self.invoke_with_timeout(command, workspace, arguments, Duration::from_secs(3600))
    }

    pub fn invoke_with_timeout(
        &self,
        command: &str,
        workspace: Option<String>,
        arguments: Value,
        timeout: Duration,
    ) -> Result<Value> {
        let args = json!({"command":command,"arguments":arguments});
        let request = Request {
            version: VERSION,
            token: self.token.clone(),
            workspace,
            folder: None,
            command: "service invoke".into(),
            args,
            request_id: uuid::Uuid::new_v4().to_string(),
        };
        let started = Instant::now();
        let deadline = started + timeout;
        let per_request_cap = timeout.min(Duration::from_secs(30));
        // Por una conexión abierta preguntar cuesta poco: se empieza pronto y se espacia.
        let mut wait = Duration::from_millis(if self.push { 25 } else { 200 });
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(Error::new("io"));
            }
            let value = self.request_exact(&request, remaining.min(per_request_cap))?;
            if value["pending"] == true {
                if Instant::now() >= deadline {
                    return Err(Error::new("io"));
                }
                let sleep_for = wait.min(deadline.saturating_duration_since(Instant::now()));
                if !sleep_for.is_zero() {
                    std::thread::sleep(sleep_for);
                }
                wait = (wait * 2).min(Duration::from_millis(200));
                continue;
            }
            return Ok(value);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        net::{SocketAddr, TcpListener},
        sync::atomic::{AtomicUsize, Ordering},
    };

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir()
                .join(format!("danil-ec-{tag}-{}", uuid::Uuid::new_v4().simple()));
            make_private_directory(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn write_private(path: &Path, bytes: &[u8]) {
        std::fs::write(path, bytes).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).unwrap();
        }
        #[cfg(windows)]
        {
            windows::make_private(path).unwrap();
        }
    }

    fn spawn_status_server(
        expected_token: &str,
        runtime: &str,
        data_dir: &Path,
        contract_hash: &str,
    ) -> (SocketAddr, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_bg = hits.clone();
        let expected_token = expected_token.to_owned();
        let runtime = runtime.to_owned();
        let data_dir = data_dir.to_path_buf();
        let contract_hash = contract_hash.to_owned();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                hits_bg.fetch_add(1, Ordering::SeqCst);
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = Vec::new();
                if reader.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
                    continue;
                }
                let req: Request = serde_json::from_slice(&line).unwrap();
                let resp = if req.token != expected_token {
                    Response::new(req.request_id, Err(Error::new("invalid_token")))
                } else {
                    Response::new(
                        req.request_id,
                        Ok(json!({
                            "runtime": runtime,
                            "product": PRODUCT,
                            "contract": contract_hash,
                            "service": true,
                            "protocol_version": VERSION,
                            "service_build": "b1",
                            "data_directory": data_dir,
                        })),
                    )
                };
                let mut out = serde_json::to_vec(&resp).unwrap();
                out.push(b'\n');
                let mut writer = stream;
                let _ = writer.write_all(&out);
            }
        });
        (addr, hits)
    }

    fn endpoint_json(
        addr: SocketAddr,
        runtime: &str,
        data_dir: &Path,
        token_file: &Path,
        contract_hash: &str,
    ) -> Vec<u8> {
        serde_json::to_vec(&json!({
            "version": VERSION,
            "product": PRODUCT,
            "runtime": runtime,
            "pid": std::process::id(),
            "executable": "/bin/true",
            "address": addr,
            "contract": contract_hash,
            "data_directory": data_dir,
            "token_file": token_file,
        }))
        .unwrap()
    }

    fn dead_addr() -> SocketAddr {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        drop(listener);
        addr
    }

    fn setup_valid_legacy(data_dir: &Path) -> (SocketAddr, Arc<AtomicUsize>) {
        let hash = contract();
        let token_path = data_dir.join(LEGACY_TOKEN_FILE);
        write_private(&token_path, b"legacy-secret");
        let (addr, hits) = spawn_status_server("legacy-secret", "rt-legacy", data_dir, &hash);
        write_private(
            &data_dir.join(LEGACY_ENDPOINT_FILE),
            &endpoint_json(addr, "rt-legacy", data_dir, &token_path, &hash),
        );
        (addr, hits)
    }

    #[test]
    fn prefers_danil_endpoint_and_pairs_capabilities() {
        let dir = TempDir::new("prefer-primary");
        let hash = contract();
        let (_, legacy_hits) = setup_valid_legacy(dir.path());
        let token_path = dir.path().join(TOKEN_FILE);
        write_private(&token_path, b"danil-secret");
        let (addr, primary_hits) =
            spawn_status_server("danil-secret", "rt-danil", dir.path(), &hash);
        write_private(
            &dir.path().join(ENDPOINT_FILE),
            &endpoint_json(addr, "rt-danil", dir.path(), &token_path, &hash),
        );

        let probed = probe_data_dir(dir.path()).unwrap();
        assert_eq!(probed.path, dir.path().join(ENDPOINT_FILE));
        assert_eq!(probed.endpoint.runtime, "rt-danil");
        assert_eq!(
            capabilities_path_for(&probed.path),
            Some(dir.path().join(CAPABILITIES_FILE))
        );
        assert_eq!(primary_hits.load(Ordering::SeqCst), 1);
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn falls_back_to_legacy_only_when_primary_missing() {
        let dir = TempDir::new("fallback-enoent");
        let (_, legacy_hits) = setup_valid_legacy(dir.path());

        let probed = probe_data_dir(dir.path()).unwrap();
        assert_eq!(probed.path, dir.path().join(LEGACY_ENDPOINT_FILE));
        assert_eq!(probed.endpoint.runtime, "rt-legacy");
        assert_eq!(
            capabilities_path_for(&probed.path),
            Some(dir.path().join(LEGACY_CAPABILITIES_FILE))
        );
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn falls_back_to_live_legacy_when_valid_primary_is_dead() {
        let dir = TempDir::new("fallback-dead");
        let hash = contract();
        let (_, legacy_hits) = setup_valid_legacy(dir.path());
        let token_path = dir.path().join(TOKEN_FILE);
        write_private(&token_path, b"danil-secret");
        write_private(
            &dir.path().join(ENDPOINT_FILE),
            &endpoint_json(dead_addr(), "rt-dead", dir.path(), &token_path, &hash),
        );

        let probed = probe_data_dir(dir.path()).unwrap();
        assert_eq!(probed.path, dir.path().join(LEGACY_ENDPOINT_FILE));
        assert_eq!(probed.endpoint.runtime, "rt-legacy");
        assert_eq!(legacy_hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn rejects_legacy_fallback_when_status_data_directory_mismatches() {
        let dir = TempDir::new("legacy-status-mismatch");
        let other = TempDir::new("legacy-other-dir");
        let hash = contract();
        let token_path = dir.path().join(LEGACY_TOKEN_FILE);
        write_private(&token_path, b"legacy-secret");
        let (addr, _) = spawn_status_server("legacy-secret", "rt-legacy", other.path(), &hash);
        write_private(
            &dir.path().join(LEGACY_ENDPOINT_FILE),
            &endpoint_json(addr, "rt-legacy", dir.path(), &token_path, &hash),
        );

        let err = probe_data_dir(dir.path()).unwrap_err();
        assert_eq!(err.code, "version_mismatch");
    }

    #[test]
    fn poisoned_primary_portable_vectors_fail_closed_without_touching_valid_legacy() {
        let hash = contract();

        // 1. JSON malformado en danil-endpoint.json
        {
            let dir = TempDir::new("poison-json");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            write_private(&dir.path().join(ENDPOINT_FILE), b"{broken");
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 2. IP no loopback en danil-endpoint.json
        {
            let dir = TempDir::new("poison-ip");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let token_path = dir.path().join(TOKEN_FILE);
            write_private(&token_path, b"danil-secret");
            let remote: SocketAddr = "192.0.2.10:4242".parse().unwrap();
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(remote, "rt-danil", dir.path(), &token_path, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 3. token_file fuera de data_dir
        {
            let dir = TempDir::new("poison-token-outside");
            let outside = TempDir::new("poison-outside-dir");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let foreign_token = outside.path().join(TOKEN_FILE);
            write_private(&foreign_token, b"foreign-secret");
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(dead_addr(), "rt-danil", dir.path(), &foreign_token, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 4. token_file con traversal `..`
        {
            let dir = TempDir::new("poison-token-dotdot");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            write_private(&dir.path().join(TOKEN_FILE), b"danil-secret");
            let traversal = dir
                .path()
                .join("..")
                .join(dir.path().file_name().unwrap())
                .join(TOKEN_FILE);
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(dead_addr(), "rt-danil", dir.path(), &traversal, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 5. token_file cruzado (danil-endpoint.json -> seldon-token)
        {
            let dir = TempDir::new("poison-token-cross");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let crossed = dir.path().join(LEGACY_TOKEN_FILE);
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(dead_addr(), "rt-danil", dir.path(), &crossed, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 6. data_directory distinto de canonical(data_dir)
        {
            let dir = TempDir::new("poison-data-dir");
            let other = TempDir::new("poison-data-dir-other");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let token_path = dir.path().join(TOKEN_FILE);
            write_private(&token_path, b"danil-secret");
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(dead_addr(), "rt-danil", other.path(), &token_path, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 7. danil-endpoint.json mayor a MAX_FRAME
        {
            let dir = TempDir::new("poison-too-large");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let primary = dir.path().join(ENDPOINT_FILE);
            let file = File::create(&primary).unwrap();
            file.set_len(MAX_FRAME + 1).unwrap();
            drop(file);
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&primary, std::fs::Permissions::from_mode(0o600)).unwrap();
            }
            #[cfg(windows)]
            {
                windows::make_private(&primary).unwrap();
            }
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 8. Hardlink (nlink == 2) en danil-endpoint.json
        {
            let dir = TempDir::new("poison-nlink");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let token_path = dir.path().join(TOKEN_FILE);
            write_private(&token_path, b"danil-secret");
            let primary = dir.path().join(ENDPOINT_FILE);
            write_private(
                &primary,
                &endpoint_json(dead_addr(), "rt-danil", dir.path(), &token_path, &hash),
            );
            std::fs::hard_link(&primary, dir.path().join("alias.json")).unwrap();
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }
    }

    #[cfg(unix)]
    #[test]
    fn poisoned_primary_unix_vectors_fail_closed_without_touching_valid_legacy() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let hash = contract();

        // 1. Symlink en danil-endpoint.json
        {
            let dir = TempDir::new("poison-symlink");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            symlink(
                dir.path().join(LEGACY_ENDPOINT_FILE),
                dir.path().join(ENDPOINT_FILE),
            )
            .unwrap();
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 2. Permisos 0644 en danil-endpoint.json
        {
            let dir = TempDir::new("poison-mode");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let token_path = dir.path().join(TOKEN_FILE);
            write_private(&token_path, b"danil-secret");
            let primary = dir.path().join(ENDPOINT_FILE);
            std::fs::write(
                &primary,
                endpoint_json(dead_addr(), "rt-danil", dir.path(), &token_path, &hash),
            )
            .unwrap();
            std::fs::set_permissions(&primary, std::fs::Permissions::from_mode(0o644)).unwrap();
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 3. danil-token es symlink a seldon-token
        {
            let dir = TempDir::new("poison-token-symlink");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            let token_path = dir.path().join(TOKEN_FILE);
            symlink(dir.path().join(LEGACY_TOKEN_FILE), &token_path).unwrap();
            write_private(
                &dir.path().join(ENDPOINT_FILE),
                &endpoint_json(dead_addr(), "rt-danil", dir.path(), &token_path, &hash),
            );
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
        }

        // 4. data_dir con permisos 0755 -> falla cerrado
        {
            let dir = TempDir::new("poison-dir-mode");
            let (_, legacy_hits) = setup_valid_legacy(dir.path());
            std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
            let err = probe_data_dir(dir.path()).unwrap_err();
            assert_eq!(err.code, "invalid_token");
            assert_eq!(legacy_hits.load(Ordering::SeqCst), 0);
            std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        }
    }

    #[test]
    fn client_select_rejects_uncontained_or_crossed_token_for_canonical_endpoints() {
        let dir = TempDir::new("select-containment");
        let window = TempDir::new("select-window");
        let outside = TempDir::new("select-outside");
        let hash = contract();
        let (addr, hits) = spawn_status_server("danil-secret", "rt-danil", dir.path(), &hash);

        // Caso A: danil-endpoint.json apuntando a seldon-token (cruzado)
        let crossed_token = dir.path().join(LEGACY_TOKEN_FILE);
        write_private(&crossed_token, b"danil-secret");
        let ep_path = dir.path().join(ENDPOINT_FILE);
        write_private(
            &ep_path,
            &endpoint_json(addr, "rt-danil", dir.path(), &crossed_token, &hash),
        );
        let sel_path = window.path().join("selection-crossed.json");
        write_private(
            &sel_path,
            &serde_json::to_vec(&json!({
                "version": VERSION,
                "endpoint": ep_path,
                "credential": crossed_token,
                "runtime": "rt-danil",
                "data_directory": dir.path(),
                "contract": hash,
                "service_build": "b1",
                "window_data": window.path(),
            }))
            .unwrap(),
        );
        assert_eq!(
            Client::select(&sel_path).err().unwrap().code,
            "invalid_token"
        );

        // Caso B: danil-endpoint.json ubicado fuera de selection.data_directory
        let valid_token = dir.path().join(TOKEN_FILE);
        write_private(&valid_token, b"danil-secret");
        let displaced_ep = outside.path().join(ENDPOINT_FILE);
        write_private(
            &displaced_ep,
            &endpoint_json(addr, "rt-danil", dir.path(), &valid_token, &hash),
        );
        let sel_displaced = window.path().join("selection-displaced.json");
        write_private(
            &sel_displaced,
            &serde_json::to_vec(&json!({
                "version": VERSION,
                "endpoint": displaced_ep,
                "credential": valid_token,
                "runtime": "rt-danil",
                "data_directory": dir.path(),
                "contract": hash,
                "service_build": "b1",
                "window_data": window.path(),
            }))
            .unwrap(),
        );
        assert_eq!(
            Client::select(&sel_displaced).err().unwrap().code,
            "invalid_token"
        );
        assert_eq!(hits.load(Ordering::SeqCst), 0);

        // Caso C: par canónico válido -> Client::select acepta y autentica
        write_private(
            &ep_path,
            &endpoint_json(addr, "rt-danil", dir.path(), &valid_token, &hash),
        );
        let sel_ok = window.path().join("selection-ok.json");
        write_private(
            &sel_ok,
            &serde_json::to_vec(&json!({
                "version": VERSION,
                "endpoint": ep_path,
                "credential": valid_token,
                "runtime": "rt-danil",
                "data_directory": dir.path(),
                "contract": hash,
                "service_build": "b1",
                "window_data": window.path(),
            }))
            .unwrap(),
        );
        let client = Client::select(&sel_ok).unwrap();
        assert_eq!(client.runtime(), "rt-danil");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn runtime_lock_held_detects_both_locks() {
        let dir = TempDir::new("locks-portable");
        assert!(!runtime_lock_held(dir.path()).unwrap());

        let danil_lock = dir.path().join(RUNTIME_LOCK_FILE);
        write_private(&danil_lock, b"");
        let held_danil = File::open(&danil_lock).unwrap();
        held_danil.lock().unwrap();
        assert!(runtime_lock_held(dir.path()).unwrap());
        drop(held_danil);
        assert!(!runtime_lock_held(dir.path()).unwrap());

        let legacy_lock = dir.path().join(LEGACY_RUNTIME_LOCK_FILE);
        write_private(&legacy_lock, b"");
        let held_legacy = File::open(&legacy_lock).unwrap();
        held_legacy.lock().unwrap();
        assert!(runtime_lock_held(dir.path()).unwrap());
        drop(held_legacy);
    }

    #[cfg(unix)]
    #[test]
    fn runtime_lock_held_fails_closed_on_unix_tampering() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = TempDir::new("locks-unix");

        let danil_lock = dir.path().join(RUNTIME_LOCK_FILE);
        write_private(&danil_lock, b"");
        let held_danil = File::open(&danil_lock).unwrap();
        held_danil.lock().unwrap();

        // Incluso con danil-runtime.lock retenido, un seldon-runtime.lock symlink falla cerrado.
        let legacy_lock = dir.path().join(LEGACY_RUNTIME_LOCK_FILE);
        symlink(&danil_lock, &legacy_lock).unwrap();
        assert_eq!(
            runtime_lock_held(dir.path()).unwrap_err().code,
            "invalid_token"
        );
        std::fs::remove_file(&legacy_lock).unwrap();
        drop(held_danil);

        // Permisos inseguros (0644) en cualquiera de los dos candados fallan cerrado.
        std::fs::set_permissions(&danil_lock, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(
            runtime_lock_held(dir.path()).unwrap_err().code,
            "invalid_token"
        );
        std::fs::set_permissions(&danil_lock, std::fs::Permissions::from_mode(0o600)).unwrap();

        // Permisos inseguros (0755) en data_dir fallan cerrado.
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            runtime_lock_held(dir.path()).unwrap_err().code,
            "invalid_token"
        );
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
    }
}
