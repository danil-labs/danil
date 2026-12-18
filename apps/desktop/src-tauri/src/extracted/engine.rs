//! Sin `--external-host`, la ventana usa el motor que viaja con ella: reutiliza
//! uno vivo sobre su carpeta de datos o lanza `danil-engine` junto al
//! ejecutable. Un release abre la raíz de `ai.danil.desktop`; el
//! laboratorio usa `ai.danil.desktop.dev` y nunca esa raíz. Un candado evita que
//! dos ventanas arranquen dos motores. Ver `docs/engine-client.md`.
use danil_engine_protocol::{Error, Result, Selection, VERSION};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};

pub const PRODUCTION: &str = "ai.danil.desktop";
pub const LAB_IDENTITY: &str = "ai.danil.desktop.dev";
/// El binario del motor que viaja empaquetado junto a la ventana.
/// `scripts/guards/engine-names.mjs` lo compara con `tauri.conf.json`, `engine.mjs` y `desktop-release-verify.mjs`.
pub const BUNDLED_ENGINE: &str = "danil-engine";
/// El motor junto a la ventana y su nombre heredado de versiones <= 0.3.6 para fallback y
/// limpieza al actualizar (`windows/hooks.nsh`, `update.rs`, `legacy.rs`).
pub const ENGINE_NAMES: [&str; 2] = ["danil-engine", "seldon-runtime"];
// Un motor que rechaza o muere sale enseguida por `try_wait`; este plazo solo corta a uno vivo y lento.
const START_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct Paths {
    pub identity: String,
    pub root: PathBuf,
    pub data: PathBuf,
    pub resources: PathBuf,
    pub window: PathBuf,
    selection: PathBuf,
    pub launch_log: PathBuf,
}

/// Con la identidad de producción los datos viven en `ai.danil.desktop` y lo de la
/// ventana vive al lado, en `ai.danil.desktop-window`: dentro no se admite.
pub fn paths() -> Result<Paths> {
    let base = dirs::data_local_dir().ok_or_else(|| Error::new("invalid_request"))?;
    let Some((identity, root)) = lab(&base) else {
        let root = base.join(format!("{PRODUCTION}-window"));
        return Ok(Paths {
            identity: PRODUCTION.into(),
            data: base.join(PRODUCTION),
            resources: installed_resources(&root)?,
            window: root.join("window"),
            selection: root.join("selection.json"),
            launch_log: root.join("engine-launch.log"),
            root,
        });
    };
    Ok(Paths {
        identity,
        data: root.join("engine"),
        resources: installed_resources(&root)?,
        window: root.join("window"),
        selection: root.join("selection.json"),
        launch_log: root.join("engine-launch.log"),
        root,
    })
}

/// El laboratorio: `DANIL_LAB_ROOT` o `TERMINUS_LAB_IDENTITY` en cualquier build, o
/// un build de desarrollo. Nunca con la identidad de producción.
fn lab(base: &Path) -> Option<(String, PathBuf)> {
    let identity = std::env::var("TERMINUS_LAB_IDENTITY")
        .ok()
        .filter(|i| !i.is_empty() && i != PRODUCTION);
    let root = std::env::var_os("DANIL_LAB_ROOT")
        .map(PathBuf::from)
        .filter(|root| root.is_absolute());
    if identity.is_none() && root.is_none() && !cfg!(debug_assertions) {
        return None;
    }
    let identity = identity.unwrap_or_else(|| LAB_IDENTITY.into());
    let root = root.unwrap_or_else(|| base.join(&identity));
    Some((identity, root))
}

/// Los recursos de la instalación (`lenguas/`, `work-tools/`), los mismos que `resource_dir()` de Tauri.
/// Dentro de un AppImage el montaje desaparece con la ventana: se copian a `<root>/resource-versions/<clave>`.
fn installed_resources(root: &Path) -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or_else(|| Error::new("invalid_request"))?;
    if cfg!(target_os = "macos") && dir.ends_with("Contents/MacOS") {
        return Ok(dir.join("../Resources").canonicalize()?);
    }
    #[cfg(target_os = "linux")]
    if let Some(appdir) =
        std::env::var_os("APPDIR").filter(|_| std::env::var_os("APPIMAGE").is_some())
    {
        let appdir = PathBuf::from(appdir);
        // `work-tools.py` deja ahí los recursos con su inventario, fuera del alcance de linuxdeploy.
        // Carpeta y productName coinciden; `scripts/guards/product-name.mjs` lo exige.
        let prepared = appdir.join("usr/share/Danil");
        if prepared.join(super::resources::INVENTORY).is_file() {
            return Ok(super::resources::materialize(&prepared, root)?);
        }
        // productName de tauri.conf.json: el bundle de Linux pone ahí los recursos.
        let mounted = appdir.join("usr/lib/Danil");
        let copy = root.join("resources");
        super::legacy::mirror(&mounted, &copy)?;
        return Ok(copy);
    }
    let _ = root;
    Ok(dir.to_path_buf())
}

/// Las carpetas de la ventana, antes de abrirla aunque el motor todavía no exista.
pub fn prepare(paths: &Paths) -> Result<()> {
    for dir in [&paths.root, &paths.window] {
        private_dir(dir)?;
    }
    Ok(())
}

/// La selección del motor de esta ventana: el vivo sobre la raíz o uno recién lanzado.
pub fn ensure(paths: &Paths) -> Result<PathBuf> {
    if super::engine_profile::managed(&paths.data)? {
        return attach_managed(paths, START_TIMEOUT);
    }
    prepare(paths)?;
    // La raíz de producción la crea y valida el motor.
    if paths.identity != PRODUCTION {
        private_dir(&paths.data)?;
    }
    let lock = File::create(paths.root.join("launch.lock"))?;
    lock.lock()?;
    // El CLI arranca bajo este mismo candado; sin él, el de la raíz evita igual un segundo motor.
    let _starting = super::engine_profile::start_lock(&paths.data, START_TIMEOUT);
    let patience = Instant::now() + START_TIMEOUT;
    let mut waited = false;
    // Una ventana apartada por el instalador sigue con el motor de su versión y nunca toma el nuevo.
    let aside = super::legacy::set_aside(std::process::id());
    loop {
        // Cualquier contrato: la ventana tolera un motor que hable otro, como con las máquinas remotas.
        let probed = previous(&paths.data);
        if let Some(probed) = probed
            .as_ref()
            .ok()
            .filter(|probed| ours(paths, &probed.endpoint))
        {
            let found = &probed.endpoint;
            let status = &probed.status;
            if other_version(paths, &found.contract) {
                if aside {
                    return Err(Error::new("window_replaced"));
                }
                // Tras actualizar el motor es de la versión anterior: se para en cuanto quede libre.
                if working(&status["busy"]) || !retire(&probed.path, found.pid) {
                    return Err(Error {
                        detail: serde_json::json!({"turns": status["busy"]["turns"], "pid": found.pid}),
                        ..Error::new("previous_engine_busy")
                    });
                }
            } else if aside
                // Uno que trabaja sigue con su versión; la nueva entra cuando lo dejen parar.
                || !replaced(found.pid, true)
                || !retire(&probed.path, found.pid)
            {
                if waited {
                    log::info!("[engine] answered after waiting: pid={}", found.pid);
                }
                return selected(paths, &probed.path, found, status);
            }
        }
        // Un descriptor envenenado o no privado aborta de inmediato sin arrancar ni caer al respaldo.
        if let Err(error) = &probed {
            if error.code == "invalid_token" {
                return Err(error.clone());
            }
        }
        // El candado de la raíz es la prueba de vida: un motor que arranca, se cierra o está saturado lo retiene.
        if !root_held(&paths.data)? {
            break;
        }
        if let Err(error) = &probed {
            if !waited {
                log::info!("[engine] root held, {}: waiting", error.code);
            }
        }
        if Instant::now() >= patience {
            return Err(Error {
                detail: serde_json::json!({"reason": "root_locked"}),
                ..Error::new("service_busy")
            });
        }
        waited = true;
        std::thread::sleep(Duration::from_millis(500));
    }
    if aside {
        return Err(Error::new("window_replaced"));
    }
    let offset = std::fs::metadata(&paths.launch_log).map_or(0, |m| m.len());
    let mut child = spawn(paths)?;
    let deadline = Instant::now() + START_TIMEOUT;
    while Instant::now() < deadline {
        if child.try_wait()?.is_some() {
            return Err(failed(paths, offset));
        }
        // El que acaba de lanzar es el motor empaquetado, hable el contrato que hable.
        match previous(&paths.data) {
            Ok(probed) if probed.endpoint.pid == child.id() => {
                remember_bundled_contract(paths, &probed.endpoint.contract);
                return selected(paths, &probed.path, &probed.endpoint, &probed.status);
            }
            Err(error) if error.code == "invalid_token" => return Err(error),
            _ => {}
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err(failed(paths, offset))
}

/// Un supervisor administra esta raíz: se espera su descriptor, sin arrancar ni adoptar.
fn attach_managed(paths: &Paths, within: Duration) -> Result<PathBuf> {
    prepare(paths)?;
    let deadline = Instant::now() + within;
    loop {
        match managed_endpoint(&paths.data) {
            Ok(probed) => {
                return write_selection(paths, &probed.path, &probed.endpoint, &probed.status);
            }
            Err(error)
                if error.code == "managed_service_unavailable" && Instant::now() < deadline =>
            {
                std::thread::sleep(Duration::from_millis(500));
            }
            Err(error) => return Err(error),
        }
    }
}

fn managed_endpoint(data: &Path) -> Result<danil_engine_client::ProbedEndpoint> {
    let probed =
        danil_engine_client::probe_data_dir(data).map_err(|error| match error.code.as_str() {
            "io" | "app_unavailable" => Error::new("managed_service_unavailable"),
            _ => error,
        })?;
    if super::engine_profile::canonical(&probed.endpoint.data_directory)
        != super::engine_profile::canonical(data)
    {
        return Err(Error::new("invalid_token"));
    }
    Ok(probed)
}

/// Recupera sólo el cliente del servicio; cada nuevo descriptor y token se validan de nuevo.
pub fn reconnect_managed(
    current: &danil_engine_client::Client,
) -> Result<danil_engine_client::Client> {
    let previous = current.selection();
    let probed = managed_endpoint(&previous.data_directory)?;
    let file = previous.window_data.join("managed-selection.json");
    write_selection_at(
        &previous.window_data,
        &file,
        &probed.path,
        &probed.endpoint,
        &probed.status,
    )?;
    danil_engine_client::Client::select(&file)
}

/// Un descriptor dentro de la raíz que nombra otra (una raíz copiada) no es de esta ventana.
fn ours(paths: &Paths, found: &danil_engine_protocol::Endpoint) -> bool {
    use super::engine_profile::canonical;
    canonical(&found.data_directory) == canonical(&paths.data)
}

/// Sondea ambos candados (`danil-runtime.lock` y `seldon-runtime.lock`) sin seguir enlaces;
/// falla cerrado si cualquiera está manipulado.
fn root_held(data: &Path) -> Result<bool> {
    danil_engine_client::runtime_lock_held(data)
}

/// La selección, y `engine.json` para el CLI; un fallo de este no impide abrir la ventana.
fn selected(
    paths: &Paths,
    endpoint: &Path,
    found: &danil_engine_protocol::Endpoint,
    status: &serde_json::Value,
) -> Result<PathBuf> {
    let selection = write_selection(paths, endpoint, found, status)?;
    let engine = match bundled_engine() {
        Ok(bundled) => installed_engine(paths, bundled),
        Err(error) => {
            log::warn!("[engine] engine.json not written: {}", error.code);
            return Ok(selection);
        }
    };
    let production = paths.identity == PRODUCTION;
    let profile = super::engine_profile::Profile {
        name: if production {
            super::engine_profile::DESKTOP
        } else {
            super::engine_profile::LAB
        },
        engine: &engine,
        data: &paths.data,
        resources: &paths.resources,
        identity: &paths.identity,
        production,
    };
    match super::engine_profile::publish(&profile, &paths.root.join("engine-mark.json")) {
        Ok(written) => log::info!(
            "[engine] engine.json profile={} written={written}",
            profile.name
        ),
        Err(error) => log::warn!("[engine] engine.json not written: {error}"),
    }
    Ok(selection)
}

pub enum Stopped {
    /// Aceptó y salió.
    Done,
    /// Se negó con `task_busy` por trabajo: turnos, descargas u operaciones.
    Busy,
    /// No contestó, no salió, o solo lo retienen observadores: el instalador lo para.
    Unanswered,
}

/// Para el instalador: pide `service stop` al motor de esta raíz, que se niega si trabaja.
pub fn stop() -> Stopped {
    let Ok(paths) = paths() else {
        return Stopped::Unanswered;
    };
    if !matches!(super::engine_profile::managed(&paths.data), Ok(false)) {
        return Stopped::Busy;
    }
    let Ok(probed) = previous(&paths.data) else {
        return Stopped::Unanswered;
    };
    let endpoint = probed.path;
    // Una orden de una ventana que se acaba de cerrar termina sola; un turno o una descarga, no.
    let settle = Instant::now() + Duration::from_secs(20);
    loop {
        match danil_engine_client::request_any_contract(
            &endpoint,
            "service stop",
            Duration::from_secs(5),
        ) {
            Ok((found, _)) => {
                let deadline = Instant::now() + Duration::from_secs(30);
                while Instant::now() < deadline {
                    if !super::legacy::alive(found.pid) {
                        return Stopped::Done;
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                return Stopped::Unanswered;
            }
            Err(error) if error.code == "task_busy" && working(&error.detail) => {
                if !only_operations(&error.detail) || Instant::now() >= settle {
                    return Stopped::Busy;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            Err(_) => return Stopped::Unanswered,
        }
    }
}

/// Con otra versión instalada, el motor viejo se para en cuanto queda sin trabajo;
/// la ventana arranca el nuevo en su siguiente sondeo, como tras cualquier caída.
/// Una ventana apartada no lo para: sigue con él hasta que se reinicie.
pub fn retire_if_replaced(paths: &Paths) {
    if !matches!(super::engine_profile::managed(&paths.data), Ok(false))
        || super::legacy::set_aside(std::process::id())
    {
        return;
    }
    let Ok(probed) = previous(&paths.data) else {
        return;
    };
    if replaced(probed.endpoint.pid, false) && !working(&probed.status["busy"]) {
        retire(&probed.path, probed.endpoint.pid);
    }
}

/// «Detener y entrar ya» con el motor anterior trabajando: corta sus turnos y apunta sus
/// tareas para que el nuevo las retome. Uno sin esa orden se niega y se termina su proceso.
pub fn force_previous(paths: &Paths) -> Result<()> {
    if super::engine_profile::managed(&paths.data)? {
        return Err(Error::new("managed_service_unavailable"));
    }
    let probed = previous(&paths.data)?;
    let asked = danil_engine_client::force_stop_any_contract(&probed.path, Duration::from_secs(5));
    log::info!(
        "[engine] update now: previous pid={} force_stop={}",
        probed.endpoint.pid,
        asked.is_ok()
    );
    if asked.is_err() {
        super::legacy::terminate(probed.endpoint.pid);
    }
    // El motor corta los turnos con hasta 10 s para guardar cada transcripción.
    let deadline = Instant::now() + Duration::from_secs(60);
    while Instant::now() < deadline {
        if !super::legacy::alive(probed.endpoint.pid) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    super::legacy::terminate(probed.endpoint.pid);
    Err(Error::new("service_busy"))
}

/// El motor vivo sobre la raíz aunque sea de otro contrato, con su `status`.
fn previous(data: &Path) -> Result<danil_engine_client::ProbedEndpoint> {
    danil_engine_client::probe_data_dir_any_contract(data)
}

/// Otra versión del motor: no habla el contrato del que viaja con la ventana. Hasta que la
/// ventana lo lance una vez no lo sabe y compara con el suyo, como antes de tolerar otros.
fn other_version(paths: &Paths, contract: &str) -> bool {
    differs(
        contract,
        bundled_contract(paths).as_deref(),
        &danil_engine_client::contract(),
    )
}

fn differs(running: &str, bundled: Option<&str>, window: &str) -> bool {
    running != bundled.unwrap_or(window)
}

fn bundled_contract_file(paths: &Paths) -> PathBuf {
    paths.root.join("bundled-contract.json")
}

/// Tamaño y fechas del binario: si cambian, se instaló otro y su contrato se aprende de nuevo.
fn engine_stamp() -> Option<serde_json::Value> {
    let engine = bundled_engine().ok()?;
    let meta = std::fs::metadata(&engine).ok()?;
    let nanos = |time: std::io::Result<std::time::SystemTime>| {
        time.ok()
            .and_then(|time| time.duration_since(std::time::SystemTime::UNIX_EPOCH).ok())
            .map(|elapsed| elapsed.as_nanos().to_string())
    };
    Some(serde_json::json!({
        "engine": engine,
        "len": meta.len(),
        "modified": nanos(meta.modified()),
        "created": nanos(meta.created()),
    }))
}

/// El contrato del motor empaquetado, el que contestó la última vez que esta ventana lo lanzó.
fn bundled_contract(paths: &Paths) -> Option<String> {
    let saved: serde_json::Value =
        serde_json::from_slice(&std::fs::read(bundled_contract_file(paths)).ok()?).ok()?;
    if saved["stamp"] != engine_stamp()? {
        return None;
    }
    saved["contract"].as_str().map(str::to_owned)
}

fn remember_bundled_contract(paths: &Paths, contract: &str) {
    let window = danil_engine_client::contract();
    if contract != window {
        log::warn!(
            "[engine] bundled engine speaks contract {contract}, window {window}: tolerated"
        );
    }
    let Some(stamp) = engine_stamp() else {
        return;
    };
    let bytes = serde_json::json!({"stamp": stamp, "contract": contract}).to_string();
    let file = bundled_contract_file(paths);
    let temporary = file.with_extension("json.tmp");
    let _ = std::fs::remove_file(&temporary);
    let written = private_file(&temporary)
        .and_then(|mut output| Ok(output.write_all(bytes.as_bytes())?))
        .and_then(|()| Ok(std::fs::rename(&temporary, &file)?));
    if let Err(error) = written {
        log::warn!("[engine] bundled contract not saved: {}", error.code);
    }
}

/// Una sola petición: al abrir la ventana no se espera a que acaben las órdenes.
fn retire(endpoint: &Path, pid: u32) -> bool {
    let stopped =
        danil_engine_client::request_any_contract(endpoint, "service stop", Duration::from_secs(5));
    log::info!(
        "[engine] replaced engine pid={pid} stop={}",
        stopped.is_ok()
    );
    if stopped.is_err() {
        return false;
    }
    let deadline = Instant::now() + Duration::from_secs(30);
    while Instant::now() < deadline {
        if !super::legacy::alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    false
}

fn only_operations(busy: &serde_json::Value) -> bool {
    busy.is_object() && busy["turns"].as_u64().unwrap_or(0) == 0 && busy["downloading"] != true
}

// Un `watch_task_tree` de una ventana cerrada a la fuerza no caduca y retiene al motor; no es trabajo.
fn working(busy: &serde_json::Value) -> bool {
    !busy.is_object()
        || busy["turns"].as_u64().unwrap_or(0) > 0
        || busy["downloading"] == true
        || busy["operations"].as_array().is_some_and(|operations| {
            operations.iter().any(|operation| {
                !matches!(
                    operation["command"].as_str(),
                    Some("watch_task_tree" | "list_session_git")
                )
            })
        })
}

/// El motor junto al ejecutable de la ventana: `danil-engine` y, si falta, el alias.
fn bundled_engine() -> Result<PathBuf> {
    let exe = std::env::current_exe()?;
    beside(&exe).ok_or_else(|| Error {
        detail: serde_json::json!(engine_file(&exe, ENGINE_NAMES[0])),
        ..Error::new("engine_missing")
    })
}

/// El primero de `ENGINE_NAMES` que existe junto a `exe`.
pub fn beside(exe: &Path) -> Option<PathBuf> {
    ENGINE_NAMES
        .iter()
        .map(|name| engine_file(exe, name))
        .find(|path| path.is_file())
}

fn engine_file(exe: &Path, name: &str) -> PathBuf {
    exe.with_file_name(format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

/// El motor vivo no corre del binario que lanzaría esta ventana: otra versión lo dejó.
fn replaced(pid: u32, deep: bool) -> bool {
    bundled_engine().is_ok_and(|bundled| super::legacy::engine_replaced(pid, &bundled, deep))
}

/// El binario que arranca la ventana: en un AppImage, la copia estable que deja `stable_engine`.
fn engine_root(paths: &Paths) -> PathBuf {
    if paths.data == paths.root.join("engine") {
        paths.root.join("sidecar")
    } else {
        paths.root.clone()
    }
}

fn installed_engine(paths: &Paths, bundled: PathBuf) -> PathBuf {
    let Some(name) = bundled.file_name() else {
        return bundled;
    };
    let copy = engine_root(paths).join("engine").join(name);
    if cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some() && copy.is_file() {
        return copy;
    }
    bundled
}

/// Binario hermano `danil-auth` junto al motor empaquetado (perfil Desk).
#[cfg_attr(not(unix), allow(dead_code))]
pub const AUTH_SIDECAR_NAME: &str = "danil-auth";
const DANIL_AUTH_SOCKET_ENV: &str = "DANIL_AUTH_SOCKET";
const DANIL_AUTH_TOKEN_ENV: &str = "DANIL_AUTH_TOKEN";
/// Tope seguro para `sockaddr_un.sun_path` (104 B en macOS, 108 B en Linux).
#[cfg(any(unix, test))]
const MAX_UNIX_SOCKET_BYTES: usize = 96;

/// Busca el binario `danil-auth` junto al motor empaquetado.
#[cfg_attr(not(unix), allow(dead_code))]
pub fn bundled_auth_beside(engine_exe: &Path) -> Option<PathBuf> {
    let candidate = engine_file(engine_exe, AUTH_SIDECAR_NAME);
    candidate.is_file().then_some(candidate)
}

/// Calcula un directorio corto para el socket de `danil-auth` garantizando
/// `sock_path.as_os_str().len() <= MAX_UNIX_SOCKET_BYTES` (seguro para `SUN_LEN`).
#[cfg(any(unix, test))]
fn auth_socket_dir(paths: &Paths) -> PathBuf {
    use sha2::{Digest, Sha256};

    let candidate_dir = paths.root.join("da");
    let candidate_sock = candidate_dir.join("a.sock");
    if candidate_sock.as_os_str().len() <= MAX_UNIX_SOCKET_BYTES {
        return candidate_dir;
    }
    let mut hasher = Sha256::new();
    hasher.update(paths.root.to_string_lossy().as_bytes());
    let digest = hasher.finalize();
    let tag: String = digest.iter().take(6).map(|b| format!("{b:02x}")).collect();
    if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR").filter(|v| !v.is_empty()) {
        let dir = PathBuf::from(runtime).join(format!("da-{tag}"));
        if dir.join("a.sock").as_os_str().len() <= MAX_UNIX_SOCKET_BYTES {
            return dir;
        }
    }
    PathBuf::from("/tmp").join(format!("da-{tag}"))
}

/// Copia estable fuera del montaje FUSE cuando corre dentro de un AppImage en Linux.
#[cfg(target_os = "linux")]
fn stable_auth_binary(bundled: &Path, root: &Path) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    if std::env::var_os("APPIMAGE").is_none() {
        return Ok(bundled.to_path_buf());
    }
    let folder = root.join("engine");
    let target = folder.join(AUTH_SIDECAR_NAME);
    let bytes = std::fs::read(bundled)?;
    if !std::fs::read(&target).is_ok_and(|current| current == bytes) {
        std::fs::create_dir_all(&folder)?;
        let staged = folder.join(format!("{AUTH_SIDECAR_NAME}.next"));
        std::fs::write(&staged, &bytes)?;
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o700))?;
        std::fs::rename(&staged, &target)?;
    }
    Ok(target)
}

#[cfg(all(unix, not(target_os = "linux")))]
fn stable_auth_binary(bundled: &Path, _root: &Path) -> std::io::Result<PathBuf> {
    Ok(bundled.to_path_buf())
}

/// Valida o crea atómicamente el archivo `0600` de token de par sin seguir symlinks.
#[cfg(unix)]
fn ensure_peer_token_file(token_path: &Path) -> std::result::Result<(), String> {
    use std::os::unix::fs::MetadataExt;

    match std::fs::symlink_metadata(token_path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.file_type().is_file() {
                return Err("peer.token no es un archivo regular propio".into());
            }
            if (meta.mode() & 0o777) != 0o600 {
                return Err(format!(
                    "peer.token tiene permisos {:o} != 0600",
                    meta.mode() & 0o777
                ));
            }
            if meta.len() > 0 {
                return Ok(());
            }
            let _ = std::fs::remove_file(token_path);
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(format!("stat peer.token: {err}")),
    }

    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let tmp = token_path.with_extension(format!("tmp.{}", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    let write_res = (|| -> std::io::Result<()> {
        let mut file = private_file(&tmp).map_err(|e| std::io::Error::other(e.code))?;
        file.write_all(token.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, token_path)?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("escritura atómica de peer.token: {err}"));
    }
    Ok(())
}

/// Si `danil-auth` viaja junto al motor en Unix, garantiza que esté corriendo en perfil Desk
/// (reutilizando un socket vivo o lanzándolo en segundo plano con token de par `0600`) y
/// devuelve `(socket_path, token_file_path)` para pasarlos al motor.
#[cfg(unix)]
fn ensure_desk_auth_sidecar(
    engine_exe: &Path,
    paths: &Paths,
    log: &mut File,
) -> Option<(PathBuf, PathBuf)> {
    use std::os::unix::net::UnixStream;

    let bundled_auth = bundled_auth_beside(engine_exe)
        .or_else(|| bundled_engine().ok().and_then(|b| bundled_auth_beside(&b)))?;
    let auth_bin = match stable_auth_binary(&bundled_auth, &engine_root(paths)) {
        Ok(p) => p,
        Err(err) => {
            log::warn!("[danil-auth] copia estable falló: {err}");
            return None;
        }
    };
    let run_dir = auth_socket_dir(paths);
    if let Err(err) = private_dir(&run_dir) {
        log::warn!(
            "[danil-auth] directorio privado {} inválido: {}",
            run_dir.display(),
            err.code
        );
        return None;
    }
    let sock_path = run_dir.join("a.sock");
    let token_path = run_dir.join("peer.token");
    if let Err(err) = ensure_peer_token_file(&token_path) {
        log::warn!("[danil-auth] {err}");
        return None;
    }

    if UnixStream::connect(&sock_path).is_ok() {
        return Some((sock_path, token_path));
    }

    // Guarda datos de danil-auth bajo `paths.root` sin crear ni tocar `paths.data` antes del motor.
    let auth_data = paths.root.join("danil-auth");
    if let Err(err) = private_dir(&auth_data) {
        log::warn!(
            "[danil-auth] directorio de datos {} inválido: {}",
            auth_data.display(),
            err.code
        );
        return None;
    }

    // proceso largo: a propósito. danil-auth sobrevive a la ventana igual que el motor.
    let mut cmd = Command::new(&auth_bin);
    #[cfg(target_os = "linux")]
    if let Err(err) = super::linux_engine::prepare(&mut cmd, &paths.root) {
        log::warn!("[danil-auth] linux_engine::prepare falló: {err}");
        return None;
    }
    crate::util::no_console_window(&mut cmd)
        .arg("--profile")
        .arg("desk")
        .arg("--socket")
        .arg(&sock_path)
        .arg("--data-dir")
        .arg(&auth_data)
        .arg("--peer-token-file")
        .arg(&token_path)
        .stdin(Stdio::null());
    if let Ok(stdout) = log.try_clone() {
        cmd.stdout(stdout);
    } else {
        cmd.stdout(Stdio::null());
    }
    if let Ok(stderr) = log.try_clone() {
        cmd.stderr(stderr);
    } else {
        cmd.stderr(Stdio::null());
    }

    let mut child = match spawn_detached(&mut cmd) {
        Ok((child, _)) => {
            let _ = writeln!(log, "window: launched danil-auth pid={}", child.id());
            child
        }
        Err(err) => {
            log::warn!(
                "[danil-auth] no se pudo arrancar {}: {err}",
                auth_bin.display()
            );
            return None;
        }
    };

    let deadline = Instant::now() + Duration::from_millis(2500);
    while Instant::now() < deadline {
        if UnixStream::connect(&sock_path).is_ok() {
            return Some((sock_path, token_path));
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                log::warn!(
                    "[danil-auth] terminó al arrancar ({status}); el motor continúa sin sidecar"
                );
                return None;
            }
            Ok(None) => {}
            Err(err) => {
                log::warn!("[danil-auth] error consultando estado del hijo: {err}");
                return None;
            }
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    log::warn!(
        "[danil-auth] el socket {} no respondió a tiempo; el motor continúa sin sidecar externo",
        sock_path.display()
    );
    None
}

#[cfg(not(unix))]
fn ensure_desk_auth_sidecar(
    _engine_exe: &Path,
    _paths: &Paths,
    _log: &mut File,
) -> Option<(PathBuf, PathBuf)> {
    None
}

fn spawn(paths: &Paths) -> Result<Child> {
    if super::engine_profile::managed(&paths.data)? {
        return Err(Error::new("managed_service_unavailable"));
    }
    let exe = super::legacy::stable_engine(&bundled_engine()?, &engine_root(paths))?;
    let mut log = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&paths.launch_log)?;
    let auth_sidecar = ensure_desk_auth_sidecar(&exe, paths, &mut log);
    // proceso largo: a propósito. El motor sobrevive a la ventana y se apaga solo sin clientes.
    let mut command = Command::new(&exe);
    #[cfg(target_os = "linux")]
    super::linux_engine::prepare(&mut command, &paths.root)?;
    if let Some((sock, token)) = auth_sidecar {
        command
            .env(DANIL_AUTH_SOCKET_ENV, sock)
            .env(DANIL_AUTH_TOKEN_ENV, token);
    } else {
        command
            .env_remove(DANIL_AUTH_SOCKET_ENV)
            .env_remove(DANIL_AUTH_TOKEN_ENV);
    }
    crate::util::no_console_window(&mut command)
        .arg("--data-dir")
        .arg(&paths.data)
        .arg("--resource-dir")
        .arg(&paths.resources)
        .arg("--identity")
        .arg(&paths.identity)
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log.try_clone()?);
    if paths.identity == PRODUCTION {
        command.arg("--production-identity");
    }
    #[cfg(target_os = "macos")]
    let master_pipe = super::master_handoff::prepare(&exe, &paths.identity, &mut command);
    log::info!("[engine] starting identity={}", paths.identity);
    let (child, outside) = spawn_detached(&mut command)?;
    #[cfg(target_os = "macos")]
    drop(master_pipe);
    let _ = writeln!(
        log,
        "window: launched pid={}{}",
        child.id(),
        launch_note(&child, outside)
    );
    Ok(child)
}

// Sale del job de quien lanzó la ventana para sobrevivirla; si ese job no lo permite, queda dentro.
#[cfg(windows)]
pub(super) fn spawn_detached(command: &mut Command) -> std::io::Result<(Child, bool)> {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let flags = CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW;
    command.creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB);
    match command.spawn() {
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
            command.creation_flags(flags);
            Ok((command.spawn()?, false))
        }
        other => Ok((other?, true)),
    }
}

/// Si la ventana y el motor quedaron en un Job Object: un job que mata al cerrarse se lleva al motor.
#[cfg(windows)]
fn launch_note(child: &Child, outside: bool) -> String {
    use std::os::windows::io::AsRawHandle;
    let window = in_job(unsafe { windows_sys::Win32::System::Threading::GetCurrentProcess() });
    let breakaway = if outside { "accepted" } else { "refused" };
    let engine = in_job(child.as_raw_handle() as _);
    format!(" window_in_job={window} breakaway={breakaway} engine_in_job={engine}")
}

#[cfg(windows)]
fn in_job(process: windows_sys::Win32::Foundation::HANDLE) -> &'static str {
    let mut result = 0;
    let ok = unsafe {
        windows_sys::Win32::System::JobObjects::IsProcessInJob(
            process,
            std::ptr::null_mut(),
            &mut result,
        )
    };
    match (ok != 0, result != 0) {
        (false, _) => "unknown",
        (true, true) => "yes",
        (true, false) => "no",
    }
}

#[cfg(unix)]
fn launch_note(_child: &Child, _outside: bool) -> String {
    " process_group=own".into()
}

#[cfg(unix)]
pub(super) fn spawn_detached(command: &mut Command) -> std::io::Result<(Child, bool)> {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
    Ok((command.spawn()?, true))
}

/// La clave con que el motor rechazó el arranque, de lo que escribió en esta corrida.
fn failed(paths: &Paths, offset: u64) -> Error {
    let written = std::fs::read(&paths.launch_log).unwrap_or_default();
    let tail = String::from_utf8_lossy(written.get(offset as usize..).unwrap_or_default());
    let code = tail
        .rsplit_once("cli.error.")
        .map(|(_, rest)| {
            rest.chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect::<String>()
        })
        .filter(|code| {
            matches!(
                code.as_str(),
                "service_busy" | "authority_incompatible" | "master_handoff_invalid"
            )
        })
        .unwrap_or_else(|| "engine_start_failed".into());
    Error {
        detail: serde_json::json!(paths.launch_log),
        ..Error::new(&code)
    }
}

fn write_selection(
    paths: &Paths,
    endpoint: &Path,
    found: &danil_engine_protocol::Endpoint,
    status: &serde_json::Value,
) -> Result<PathBuf> {
    write_selection_at(&paths.window, &paths.selection, endpoint, found, status)
}

fn write_selection_at(
    window: &Path,
    file: &Path,
    endpoint: &Path,
    found: &danil_engine_protocol::Endpoint,
    status: &serde_json::Value,
) -> Result<PathBuf> {
    let selection = Selection {
        version: VERSION,
        endpoint: endpoint.to_path_buf(),
        credential: found.token_file.clone(),
        runtime: found.runtime.clone(),
        data_directory: found.data_directory.clone(),
        contract: found.contract.clone(),
        service_build: status["service_build"]
            .as_str()
            .unwrap_or_default()
            .to_owned(),
        window_data: window.to_path_buf(),
    };
    let bytes = serde_json::to_vec(&selection)?;
    // Reescribirla igual invalidaría el cliente de las otras ventanas sobre el mismo motor.
    if std::fs::read(file).is_ok_and(|current| current == bytes) {
        return Ok(file.to_path_buf());
    }
    let temporary = file.with_extension("json.tmp");
    let _ = std::fs::remove_file(&temporary);
    let mut output = private_file(&temporary)?;
    output.write_all(&bytes)?;
    output.sync_all()?;
    drop(output);
    std::fs::rename(&temporary, file)?;
    Ok(file.to_path_buf())
}

fn private_dir(dir: &Path) -> Result<()> {
    danil_engine_client::make_private_directory(dir)
}

fn private_file(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    Ok(options.open(path)?)
}

#[cfg(test)]
mod tests {
    use super::{
        beside, differs, failed, only_operations, working, Paths, BUNDLED_ENGINE, ENGINE_NAMES,
    };
    use serde_json::json;

    #[test]
    fn the_window_launches_danil_engine_and_falls_back_to_the_alias() {
        let folder = tempfile::tempdir().unwrap();
        let exe = folder.path().join("terminus");
        let file = |name: &str| {
            folder
                .path()
                .join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
        };
        assert_eq!(beside(&exe), None);
        std::fs::write(file("seldon-runtime"), b"engine").unwrap();
        assert_eq!(beside(&exe), Some(file("seldon-runtime")));
        std::fs::write(file("danil-engine"), b"engine").unwrap();
        assert_eq!(beside(&exe), Some(file("danil-engine")));
        assert_eq!(BUNDLED_ENGINE, "danil-engine");
        assert_eq!(ENGINE_NAMES, [BUNDLED_ENGINE, "seldon-runtime"]);
    }

    #[test]
    fn an_engine_of_another_contract_is_old_only_against_the_bundled_one() {
        // El empaquetado habla otro contrato que la ventana: es el suyo, no uno viejo.
        assert!(!differs("old", Some("old"), "new"));
        // Tras actualizar, el que sigue vivo no habla el del empaquetado: es de la versión anterior.
        assert!(differs("old", Some("new"), "new"));
        // Sin haberlo lanzado nunca, se compara con el de la ventana, como antes.
        assert!(differs("old", None, "new"));
        assert!(!differs("new", None, "new"));
    }

    #[test]
    fn only_turns_downloads_and_real_operations_keep_the_installer_out() {
        let watchers = json!({"turns": null, "downloading": false, "operations": [
            {"command": "watch_task_tree", "since": 1}, {"command": "list_session_git", "since": 2}]});
        assert!(!working(&watchers));
        assert!(working(
            &json!({"turns": 1, "downloading": false, "operations": []})
        ));
        assert!(working(
            &json!({"turns": null, "downloading": true, "operations": []})
        ));
        assert!(working(
            &json!({"turns": null, "downloading": false, "operations": [
            {"command": "watch_task_tree"}, {"command": "clone_project"}]})
        ));
        assert!(working(&json!(null)));
        assert!(only_operations(
            &json!({"turns": null, "downloading": false, "operations": [{"command": "add_project"}]})
        ));
        assert!(!only_operations(
            &json!({"turns": 2, "downloading": false, "operations": []})
        ));
        assert!(!only_operations(
            &json!({"turns": null, "downloading": true, "operations": []})
        ));
    }

    #[test]
    fn failed_parses_active_engine_codes_and_ignores_retired_adoption_required() {
        let folder = tempfile::tempdir().unwrap();
        let launch_log = folder.path().join("engine-launch.log");
        let paths = Paths {
            identity: "ai.danil.desktop.dev".into(),
            root: folder.path().to_path_buf(),
            data: folder.path().join("engine"),
            resources: folder.path().to_path_buf(),
            window: folder.path().join("window"),
            selection: folder.path().join("selection.json"),
            launch_log: launch_log.clone(),
        };
        for (line, expected) in [
            (
                "authority: bad_owner\ncli.error.authority_incompatible\n",
                "authority_incompatible",
            ),
            ("cli.error.service_busy\n", "service_busy"),
            (
                "cli.error.master_handoff_invalid\n",
                "master_handoff_invalid",
            ),
            ("cli.error.adoption_required\n", "engine_start_failed"),
            ("unexpected crash\n", "engine_start_failed"),
        ] {
            std::fs::write(&launch_log, line).unwrap();
            let err = failed(&paths, 0);
            assert_eq!(err.code, expected);
        }
    }

    #[cfg(unix)]
    #[test]
    fn root_held_detects_both_locks_and_fails_closed_on_symlink() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).expect("mode");
        assert!(!super::root_held(dir.path()).expect("empty"));

        let danil_lock = dir.path().join(danil_engine_client::RUNTIME_LOCK_FILE);
        std::fs::write(&danil_lock, b"").expect("write danil lock");
        std::fs::set_permissions(&danil_lock, std::fs::Permissions::from_mode(0o600))
            .expect("mode");
        let held = std::fs::File::open(&danil_lock).expect("open");
        held.lock().expect("lock danil");
        assert!(super::root_held(dir.path()).expect("danil held"));
        drop(held);
        assert!(!super::root_held(dir.path()).expect("danil released"));

        let legacy_lock = dir
            .path()
            .join(danil_engine_client::LEGACY_RUNTIME_LOCK_FILE);
        std::fs::write(&legacy_lock, b"").expect("write legacy lock");
        std::fs::set_permissions(&legacy_lock, std::fs::Permissions::from_mode(0o600))
            .expect("mode");
        let held = std::fs::File::open(&legacy_lock).expect("open");
        held.lock().expect("lock legacy");
        assert!(super::root_held(dir.path()).expect("legacy held"));
        drop(held);

        std::fs::remove_file(&danil_lock).expect("rm danil lock");
        symlink(&legacy_lock, &danil_lock).expect("symlink danil lock");
        let err = super::root_held(dir.path()).expect_err("symlink danil lock must fail closed");
        assert_eq!(err.code, "invalid_token");

        std::fs::remove_file(&danil_lock).expect("rm symlink");
        std::fs::remove_file(&legacy_lock).expect("rm legacy lock");
        std::fs::write(&danil_lock, b"").expect("write danil lock");
        std::fs::set_permissions(&danil_lock, std::fs::Permissions::from_mode(0o600))
            .expect("mode");
        symlink(&danil_lock, &legacy_lock).expect("symlink legacy lock");
        let err = super::root_held(dir.path()).expect_err("symlink legacy lock must fail closed");
        assert_eq!(err.code, "invalid_token");
    }

    #[cfg(unix)]
    #[test]
    fn managed_endpoint_dual_reads_and_fails_closed_on_poisoned_primary() {
        use std::{
            io::{BufRead, BufReader, Write},
            net::TcpListener,
            os::unix::fs::{symlink, PermissionsExt},
        };

        let dir = tempfile::tempdir().expect("tempdir");
        let data = dunce::canonicalize(dir.path()).expect("canonical");
        std::fs::set_permissions(&data, std::fs::Permissions::from_mode(0o700)).expect("mode");
        let contract = danil_engine_client::contract();

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let served_dir = data.clone();
        let served_contract = contract.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut reader = BufReader::new(stream.try_clone().expect("clone"));
                let mut line = Vec::new();
                if reader.read_until(b'\n', &mut line).unwrap_or(0) == 0 {
                    continue;
                }
                let req: serde_json::Value = serde_json::from_slice(&line).expect("req");
                let id = req["request_id"].as_str().expect("id");
                let resp = json!({
                    "version": super::VERSION,
                    "request_id": id,
                    "result": {
                        "runtime": "rt-legacy",
                        "product": "plan-seldon-existing-runtime",
                        "contract": served_contract,
                        "service": true,
                        "protocol_version": super::VERSION,
                        "service_build": "b1",
                        "data_directory": served_dir,
                    },
                    "error": null,
                });
                let mut bytes = serde_json::to_vec(&resp).expect("resp");
                bytes.push(b'\n');
                let mut writer = stream;
                let _ = writer.write_all(&bytes);
            }
        });

        let legacy_token = data.join(danil_engine_client::LEGACY_TOKEN_FILE);
        std::fs::write(&legacy_token, b"tok-legacy").expect("token");
        std::fs::set_permissions(&legacy_token, std::fs::Permissions::from_mode(0o600))
            .expect("mode");
        let legacy_ep = data.join(danil_engine_client::LEGACY_ENDPOINT_FILE);
        std::fs::write(
            &legacy_ep,
            serde_json::to_vec(&json!({
                "version": super::VERSION,
                "product": "plan-seldon-existing-runtime",
                "runtime": "rt-legacy",
                "pid": std::process::id(),
                "executable": "/bin/true",
                "address": addr,
                "contract": contract,
                "data_directory": data,
                "token_file": legacy_token,
            }))
            .expect("ep"),
        )
        .expect("write");
        std::fs::set_permissions(&legacy_ep, std::fs::Permissions::from_mode(0o600)).expect("mode");

        let probed = super::managed_endpoint(&data).expect("fallback to legacy");
        assert_eq!(probed.path, legacy_ep);

        let danil_ep = data.join(danil_engine_client::ENDPOINT_FILE);
        symlink(&legacy_ep, &danil_ep).expect("symlink");
        let err = super::managed_endpoint(&data).expect_err("poisoned primary must fail closed");
        assert_eq!(err.code, "invalid_token");
    }

    #[test]
    fn bundled_auth_beside_finds_sibling_and_socket_dir_respects_sun_len() {
        let folder = tempfile::tempdir().unwrap();
        let engine_bin = folder
            .path()
            .join(format!("danil-engine{}", std::env::consts::EXE_SUFFIX));
        assert_eq!(super::bundled_auth_beside(&engine_bin), None);
        let auth_bin = folder
            .path()
            .join(format!("danil-auth{}", std::env::consts::EXE_SUFFIX));
        std::fs::write(&auth_bin, b"auth").unwrap();
        assert_eq!(super::bundled_auth_beside(&engine_bin), Some(auth_bin));

        let long_root = folder
            .path()
            .join("a_very_long_directory_name_exceeding_macos_sun_len_limit_segment_one")
            .join("segment_two_still_exceeding_one_hundred_bytes");
        let paths = Paths {
            identity: super::LAB_IDENTITY.into(),
            root: long_root.clone(),
            data: long_root.join("engine"),
            resources: long_root.join("res"),
            window: long_root.join("win"),
            selection: long_root.join("selection.json"),
            launch_log: long_root.join("launch.log"),
        };
        let sock_path = super::auth_socket_dir(&paths).join("a.sock");
        assert!(
            sock_path.as_os_str().len() <= super::MAX_UNIX_SOCKET_BYTES,
            "socket path too long ({}): {}",
            sock_path.as_os_str().len(),
            sock_path.display()
        );
    }

    #[cfg(unix)]
    #[test]
    fn desk_auth_peer_token_is_atomic_0600_and_rejects_symlinks_and_early_exit_does_not_stall() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let folder = tempfile::tempdir().unwrap();
        let tok = folder.path().join("peer.token");
        super::ensure_peer_token_file(&tok).unwrap();
        let meta = std::fs::symlink_metadata(&tok).unwrap();
        assert!(!meta.file_type().is_symlink());
        assert_eq!(meta.permissions().mode() & 0o777, 0o600);
        let first_val = std::fs::read_to_string(&tok).unwrap();
        assert_eq!(first_val.len(), 64);

        // Idempotente cuando ya es válido.
        super::ensure_peer_token_file(&tok).unwrap();
        assert_eq!(std::fs::read_to_string(&tok).unwrap(), first_val);

        // Rechaza permisos abiertos.
        std::fs::set_permissions(&tok, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(super::ensure_peer_token_file(&tok).is_err());

        // Rechaza symlink.
        let link = folder.path().join("link.token");
        symlink(&tok, &link).unwrap();
        assert!(super::ensure_peer_token_file(&link).is_err());

        // Hijo que termina con error no bloquea 2.5 s ni crea paths.data.
        let bin_dir = folder.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let engine_bin = bin_dir.join("danil-engine");
        let auth_bin = bin_dir.join("danil-auth");
        std::fs::write(&engine_bin, b"#!/bin/sh\nexit 0\n").unwrap();
        std::fs::write(&auth_bin, b"#!/bin/sh\nexit 1\n").unwrap();
        std::fs::set_permissions(&auth_bin, std::fs::Permissions::from_mode(0o755)).unwrap();

        let root = folder.path().join("root");
        std::fs::create_dir_all(&root).unwrap();
        let data = folder.path().join("never-created-data");
        let log_path = root.join("launch.log");
        let mut log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .unwrap();
        let paths = Paths {
            identity: super::LAB_IDENTITY.into(),
            root: root.clone(),
            data: data.clone(),
            resources: root.join("res"),
            window: root.join("win"),
            selection: root.join("selection.json"),
            launch_log: log_path,
        };
        let started = std::time::Instant::now();
        let res = super::ensure_desk_auth_sidecar(&engine_bin, &paths, &mut log);
        assert!(res.is_none());
        assert!(
            started.elapsed() < std::time::Duration::from_millis(1500),
            "no debe agotar el timeout de 2.5s si el hijo ya salió"
        );
        assert!(
            !data.exists(),
            "no debe pre-crear paths.data antes del motor"
        );
    }
}
