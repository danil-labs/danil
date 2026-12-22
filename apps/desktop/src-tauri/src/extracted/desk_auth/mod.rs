//! Login de Desk por el navegador del sistema contra `identity` (S1, decisión
//! `desk-auth` y contrato `mvp-v1` en `terminus-workspace`):
//! PKCE S256, retorno por loopback, canje en `POST /v1/identity/desk/token`,
//! refresh en el llavero y Bearer al borde. La webview recibe perfil y estado,
//! nunca tokens. Cada familia conserva su propia renovación y sus contextos.

mod context_role;
mod engine_session;
mod families;
mod login_browser;
pub(crate) mod pkce;
pub(crate) mod plugin_proxy;
pub(crate) mod session;
pub(crate) mod sse;
#[cfg(test)]
mod tests;

pub(super) use sse::SseManager;

use serde_json::{json, Value};
#[cfg(test)]
use session::Desk;
use session::{Fail, Stored, Vault};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

/// La única puerta: el borde `/v1`.
const EDGE: &str = "https://edge.danil.ai";
const LOGIN_WAIT: Duration = Duration::from_secs(600);
const LOGIN_POLL: Duration = Duration::from_millis(250);
const CANCEL_GRACE: Duration = Duration::from_secs(3);
const KEYCHAIN_ACCOUNT: &str = "danil";

/// `DANIL_EDGE_URL` cambia el borde solo en builds de depuración.
fn edge() -> String {
    #[cfg(debug_assertions)]
    if let Some(value) = std::env::var("DANIL_EDGE_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_owned())
        .filter(|v| v.starts_with("https://") || v.starts_with("http://127.0.0.1:"))
    {
        return value;
    }
    EDGE.to_owned()
}

/// El llavero del sistema, con la ACL del usuario. Sin llavero: solo memoria.
#[derive(Clone)]
struct Keychain {
    service: String,
    account: String,
}

impl Keychain {
    fn entry(&self) -> Option<keyring::Entry> {
        if std::env::var_os("DANIL_DESK_SESSION_MEMORY").is_some() {
            return None;
        }
        keyring::Entry::new(&self.service, &self.account).ok()
    }
}

impl Vault for Keychain {
    fn load(&self) -> Option<Stored> {
        Stored::from_record(&self.entry()?.get_password().ok()?)
    }
    fn save(&self, stored: &Stored) -> bool {
        self.entry()
            .is_some_and(|e| e.set_password(&stored.to_record()).is_ok())
    }
    fn clear(&self) {
        if let Some(e) = self.entry() {
            let _ = e.delete_credential();
        }
    }
}

impl families::FamilyVault for Keychain {
    fn family(&self, id: &str) -> Self {
        Self {
            service: self.service.clone(),
            account: format!("session:{id}"),
        }
    }
    fn index(&self) -> Option<String> {
        Self {
            service: self.service.clone(),
            account: "sessions-index".into(),
        }
        .entry()?
        .get_password()
        .ok()
    }
    fn save_index(&self, index: &str) -> bool {
        Self {
            service: self.service.clone(),
            account: "sessions-index".into(),
        }
        .entry()
        .is_some_and(|e| e.set_password(index).is_ok())
    }
}

fn desk(app: &tauri::AppHandle) -> &'static families::Families<Keychain> {
    static DESK: OnceLock<families::Families<Keychain>> = OnceLock::new();
    DESK.get_or_init(|| {
        let app = app.clone();
        let service = format!("{}.desk-session", app.config().identifier);
        migrate_legacy_desk_session(&service);
        families::Families::new(
            edge(),
            Keychain {
                service,
                account: KEYCHAIN_ACCOUNT.into(),
            },
            move || {
                let app = app.clone();
                std::thread::spawn(move || {
                    let value = desk(&app).status();
                    announce(&app, &value);
                });
            },
        )
    })
}

/// Migra la sesión Desk del servicio heredado (`<LEGACY_IDENTITY>.desk-session`) al nuevo
/// verificando lectura byte-a-byte antes de borrar el legado (rollback limpio si falla).
fn migrate_legacy_desk_session(target_service: &str) {
    if std::env::var_os("DANIL_DESK_SESSION_MEMORY").is_some() {
        return;
    }
    let legacy_service = format!("{}.desk-session", super::update::LEGACY_IDENTITY);
    if target_service == legacy_service {
        return;
    }
    let read = |service: &str, account: &str| -> Option<String> {
        keyring::Entry::new(service, account)
            .ok()?
            .get_password()
            .ok()
    };
    let write = |service: &str, account: &str, secret: &str| -> bool {
        keyring::Entry::new(service, account).is_ok_and(|e| e.set_password(secret).is_ok())
    };
    let delete = |service: &str, account: &str| {
        if let Ok(entry) = keyring::Entry::new(service, account) {
            let _ = entry.delete_credential();
        }
    };
    migrate_legacy_keychain_entries(
        |acc| read(&legacy_service, acc),
        |acc| read(target_service, acc),
        |acc, secret| write(target_service, acc, secret),
        |acc| delete(target_service, acc),
        |acc| delete(&legacy_service, acc),
    );
}

fn compiled_bundle_identifier() -> String {
    serde_json::from_str::<Value>(include_str!("../../../tauri.conf.json"))
        .ok()
        .and_then(|v| {
            v.get("identifier")
                .and_then(Value::as_str)
                .map(str::to_owned)
        })
        .expect("tauri.conf.json must declare a bundle identifier")
}

/// `--check-desk-session [archivo]`: ejecuta las migraciones de arranque del
/// llavero (`migrate_legacy_desk_session` + `Families::new`) contra el
/// `identifier` real de `tauri.conf.json` y comprueba fuera de línea que el
/// binario lee la sesión, sin llamadas de red, correos ni tokens. No ejecutar
/// en paralelo con una ventana abierta. Devuelve 0 si leyó al menos una sesión
/// válida, 2 si no hay sesión, 1 si falló escribir el informe.
pub(super) fn check_desk_session(out_path: Option<&std::ffi::OsStr>) -> i32 {
    let identifier = compiled_bundle_identifier();
    let service = format!("{identifier}.desk-session");
    migrate_legacy_desk_session(&service);
    let families = families::Families::new(
        edge(),
        Keychain {
            service: service.clone(),
            account: KEYCHAIN_ACCOUNT.into(),
        },
        || {},
    );
    let mut report = families.stored_summary();
    if let Some(obj) = report.as_object_mut() {
        obj.insert("identifier".into(), json!(identifier));
        obj.insert("service".into(), json!(service));
    }
    let payload = serde_json::to_string(&report).unwrap_or_else(|_| "{}".into());
    if let Some(path) = out_path {
        if let Err(err) = std::fs::write(path, format!("{payload}\n")) {
            eprintln!("check-desk-session: {err}");
            return 1;
        }
    } else {
        println!("{payload}");
    }
    if report["has_stored_session"].as_bool() == Some(true) {
        0
    } else {
        2
    }
}

/// Las cuentas del servicio heredado `<LEGACY_IDENTITY>.desk-session`: una por familia del
/// índice (`session:<id>`), la sesión única (`danil`) y, al final, el índice.
fn legacy_desk_accounts(read_legacy: &impl Fn(&str) -> Option<String>) -> Vec<String> {
    let mut accounts = Vec::<String>::new();
    let legacy_index = read_legacy("sessions-index");
    if let Some(raw_index) = &legacy_index {
        if let Ok(parsed) = serde_json::from_str::<Value>(raw_index) {
            if let Some(items) = parsed.get("items").and_then(Value::as_array) {
                for item in items {
                    if let Some(id) = item.get("family").and_then(Value::as_str) {
                        if !id.is_empty() {
                            accounts.push(format!("session:{id}"));
                        }
                    }
                }
            }
        }
    }
    if read_legacy(KEYCHAIN_ACCOUNT).is_some() {
        accounts.push(KEYCHAIN_ACCOUNT.to_owned());
    }
    // `sessions-index` va al final para que solo exista en destino cuando todas las
    // credenciales de familia ya se copiaron y verificaron.
    if legacy_index.is_some() {
        accounts.push("sessions-index".to_owned());
    }
    accounts
}

/// Borra la sesión Desk heredada completa (familias, sesión única e índice). Sin esto, una
/// sesión revocada podría volver: si al migrar falló `delete_legacy`, la siguiente migración
/// la copiaría de nuevo al servicio actual.
fn forget_legacy_desk_entries(
    read_legacy: impl Fn(&str) -> Option<String>,
    mut delete_legacy: impl FnMut(&str),
) {
    for account in legacy_desk_accounts(&read_legacy) {
        delete_legacy(&account);
    }
}

fn migrate_legacy_keychain_entries<RL, RT, WT, DT, DL>(
    read_legacy: RL,
    read_target: RT,
    mut write_target: WT,
    mut delete_target: DT,
    mut delete_legacy: DL,
) where
    RL: Fn(&str) -> Option<String>,
    RT: Fn(&str) -> Option<String>,
    WT: FnMut(&str, &str) -> bool,
    DT: FnMut(&str),
    DL: FnMut(&str),
{
    // Si el servicio nuevo ya tiene sesión o índice propio, nunca pisar encima.
    if read_target("sessions-index").is_some() || read_target(KEYCHAIN_ACCOUNT).is_some() {
        return;
    }
    let accounts = legacy_desk_accounts(&read_legacy);
    if accounts.is_empty() {
        return;
    }

    let mut verified = Vec::<String>::new();
    for account in &accounts {
        let Some(secret) = read_legacy(account) else {
            continue;
        };
        if !write_target(account, &secret) {
            log::warn!("[desk_auth] legacy keychain migration write failed; rolling back target and keeping legacy entries");
            for written in verified.into_iter().rev() {
                delete_target(&written);
            }
            return;
        }
        if read_target(account).as_deref() != Some(secret.as_str()) {
            log::warn!("[desk_auth] legacy keychain migration read-back mismatch; rolling back target and keeping legacy entries");
            delete_target(account);
            for written in verified.into_iter().rev() {
                delete_target(&written);
            }
            return;
        }
        verified.push(account.clone());
    }
    // Solo tras verificar todas las entradas en destino retiramos el servicio heredado.
    for account in verified {
        delete_legacy(&account);
    }
}

fn disconnected() -> Value {
    json!({ "state": "disconnected" })
}

fn error(fail: &Fail) -> Value {
    let code = fail.code();
    let mut value = json!({ "what": { "clave": format!("danil.error.{code}") }, "detail": code });
    if let Some(wait) = fail.retry_after() {
        value["retry_after_ms"] = json!(wait.as_millis() as u64);
    }
    value
}

fn coded(code: &str) -> Value {
    json!({ "what": { "clave": format!("danil.error.{code}") }, "detail": code })
}

/// La forma de `DanilConnectStatus` que el front ya pinta (`danil-account.ts`).
pub(crate) fn status_from(me: Option<&Value>, persisted: bool) -> Value {
    let Some(me) = me else {
        return json!({ "state": "connected", "online": false, "storage": storage(persisted) });
    };
    // `me` puede venir plano (`{id, name, …}`) o con `user` (borrador); se tolera.
    let user = if me["user"].is_object() {
        &me["user"]
    } else {
        me
    };
    let text = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned);
    json!({
        "state": "connected",
        "online": true,
        "account": text(&user["id"]),
        "email": text(&user["email"]),
        "account_name": text(&user["name"]),
        "storage": storage(persisted),
    })
}

fn storage(persisted: bool) -> &'static str {
    if persisted {
        "keychain"
    } else {
        "memory"
    }
}

fn announce(app: &tauri::AppHandle, value: &Value) {
    let _ = app.emit("danil-connect", value.clone());
}

/// El Bearer vigente, para otros módulos de la ventana que llaman al borde.
#[allow(dead_code)]
pub(crate) fn bearer(app: &tauri::AppHandle) -> Result<(String, String), Value> {
    let d = desk(app);
    let live = d.access().map_err(|f| error(&f))?;
    Ok((d.edge().to_owned(), live.access_token))
}

/// El motor de esta ventana, para `engine_session`.
struct WindowEngine<'a>(&'a tauri::AppHandle);

impl engine_session::Engine for WindowEngine<'_> {
    fn features(&self) -> Value {
        super::proxy::engine_features(self.0)
    }
    fn call(&self, command: &str, args: Value) -> Result<Value, Value> {
        super::proxy::engine_call(self.0, command, args)
    }
}

fn owner_ready(app: &tauri::AppHandle) -> Result<engine_session::Owner<WindowEngine<'_>>, Value> {
    match engine_session::resolve(super::proxy::engine_attached(app), Some(WindowEngine(app))) {
        engine_session::Resolved::Engine(engine) => Ok(engine_session::Owner::Engine(engine)),
        engine_session::Resolved::Desk => Ok(engine_session::Owner::Desk),
        engine_session::Resolved::Waiting => Err(super::proxy::engine_down()),
    }
}

#[tauri::command(async)]
pub(super) fn danil_session_status(app: tauri::AppHandle) -> Result<Value, Value> {
    match owner_ready(&app)? {
        engine_session::Owner::Engine(engine) => Ok(engine_session::status(&engine)),
        engine_session::Owner::Desk => Ok(desk(&app).status()),
    }
}

/// Abre el navegador del sistema en `identity`, espera la vuelta por loopback y
/// canjea el código. `name` (el de la computadora) ya no se usa: se acepta para
/// no romper al front que lo manda.
#[tauri::command(async)]
pub(super) fn danil_sign_in(
    app: tauri::AppHandle,
    name: Option<String>,
    mode: Option<String>,
) -> Result<Value, Value> {
    let _ = name;
    if mode.as_deref().is_some_and(|m| m != "add") {
        return Err(coded("invalid_request"));
    }
    let add = mode.as_deref() == Some("add");
    if let engine_session::Owner::Engine(engine) = owner_ready(&app)? {
        return engine_sign_in(&app, &engine, add);
    }
    let d = desk(&app);
    let attempt = d.begin_sign_in();
    if d.capabilities()
        .announces(session::capability_of("/v1/identity/desk/authorize"))
        == Some(false)
    {
        return Err(coded("not_available_yet"));
    }
    let pkce = pkce::Pkce::open().ok_or_else(|| coded("unavailable"))?;
    let redirect_uri = pkce.redirect_uri();
    let url = d.authorize_url(&pkce.challenge, &pkce.state, &redirect_uri, add);
    let url = d.prepare_authorize(url, add).map_err(|fail| error(&fail))?;
    let mut browser = LiveBrowser::open(&app, url, add)?;
    let deadline = Instant::now() + LOGIN_WAIT;
    let mut cancelled_at: Option<Instant> = None;
    let code = loop {
        match pkce.poll().map_err(|_| coded("unavailable"))? {
            Some(pkce::Returned::Code(code)) => break code,
            Some(pkce::Returned::Denied(_)) => return Err(coded("access_denied")),
            None => {}
        }
        if !d.is_signing_in(attempt) {
            return Err(coded("cancelled"));
        }
        if browser.failed() {
            browser.fallback_to_system()?;
            cancelled_at = None;
        } else if browser.cancelled() {
            let since = *cancelled_at.get_or_insert_with(Instant::now);
            if since.elapsed() >= CANCEL_GRACE {
                return Err(coded("cancelled"));
            }
        }
        if Instant::now() > deadline {
            return Err(coded("timeout"));
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    drop(browser);
    let verifier = pkce.verifier.clone();
    drop(pkce);
    d.exchange(attempt, &code, &verifier, &redirect_uri, add)
        .map_err(|f| error(&f))?;
    forget_legacy_session(&app);
    let value = d.status();
    announce(&app, &value);
    Ok(value)
}

trait SignInBrowser {
    fn cancelled(&self) -> bool;
    fn failed(&self) -> bool;
    fn fallback_to_system(&mut self) -> Result<(), Value>;
}

struct LiveBrowser {
    browser: login_browser::LoginBrowser,
    url: String,
    fell_back: bool,
}

impl LiveBrowser {
    fn open(app: &tauri::AppHandle, url: String, add: bool) -> Result<Self, Value> {
        let browser = login_browser::LoginBrowser::open(app, url.clone(), add)?;
        let fell_back = matches!(browser, login_browser::LoginBrowser::System);
        Ok(Self {
            browser,
            url,
            fell_back,
        })
    }
}

impl SignInBrowser for LiveBrowser {
    fn cancelled(&self) -> bool {
        self.browser.cancelled()
    }
    fn failed(&self) -> bool {
        self.browser.failed()
    }
    fn fallback_to_system(&mut self) -> Result<(), Value> {
        if self.fell_back {
            return Err(coded("browser"));
        }
        self.fell_back = true;
        log::warn!(
            "desk_auth: sesión privada falló de forma asíncrona; cambiando al navegador del sistema"
        );
        let previous = std::mem::replace(&mut self.browser, login_browser::LoginBrowser::System);
        drop(previous);
        self.browser = login_browser::LoginBrowser::open_system(self.url.clone())?;
        Ok(())
    }
}

fn wait_engine_sign_in<E: engine_session::Engine, B: SignInBrowser>(
    engine: &E,
    browser: &mut B,
    wait: Duration,
    poll: Duration,
    cancel_grace: Duration,
) -> Result<Value, Value> {
    let deadline = Instant::now() + wait;
    let mut cancelled_at: Option<Instant> = None;
    loop {
        let value = engine_session::status(engine);
        match engine_session::login_outcome(&value) {
            Some(Ok(())) => return Ok(value),
            Some(Err(fail)) => return Err(fail),
            None => {}
        }
        if browser.failed() {
            browser.fallback_to_system()?;
            cancelled_at = None;
        } else if browser.cancelled() {
            let pending = value["login"]["state"].as_str() == Some("pending");
            if !pending {
                return Err(coded("cancelled"));
            }
            let since = *cancelled_at.get_or_insert_with(Instant::now);
            if since.elapsed() >= cancel_grace {
                return Err(coded("cancelled"));
            }
        }
        if Instant::now() > deadline {
            return Err(coded("timeout"));
        }
        std::thread::sleep(poll);
    }
}

/// El motor da la liga y recibe la vuelta en su loopback; aquí solo se abre y se espera.
fn engine_sign_in(
    app: &tauri::AppHandle,
    engine: &WindowEngine<'_>,
    add: bool,
) -> Result<Value, Value> {
    let url = engine_session::start_login(engine, add)?;
    let mut browser = LiveBrowser::open(app, url, add)?;
    let value = wait_engine_sign_in(engine, &mut browser, LOGIN_WAIT, LOGIN_POLL, CANCEL_GRACE)?;
    drop(browser);
    announce(app, &value);
    Ok(value)
}

/// La dirección o el código que la persona pegó cuando la vuelta no llegó al loopback del
/// motor. Solo con la sesión en el motor.
#[tauri::command(async)]
pub(super) fn danil_sign_in_complete(
    app: tauri::AppHandle,
    pasted: String,
) -> Result<Value, Value> {
    let engine_session::Owner::Engine(engine) = owner_ready(&app)? else {
        return Err(coded("not_available_yet"));
    };
    engine_session::complete_login(&engine, &pasted)?;
    let value = engine_session::status(&engine);
    announce(&app, &value);
    Ok(value)
}

/// Cierra la sesión de esta instalación en `identity` y la borra del llavero.
#[tauri::command(async)]
pub(super) fn danil_sign_out(
    app: tauri::AppHandle,
    family: Option<String>,
    context: Option<String>,
) -> Result<Value, Value> {
    if let Some(mgr) = app.try_state::<sse::SseManager>() {
        mgr.cancel_all();
    }
    if let engine_session::Owner::Engine(engine) = owner_ready(&app)? {
        let value = engine_session::sign_out(&engine, family.as_deref(), context.as_deref())?;
        announce(&app, &value);
        return Ok(value);
    }
    let d = desk(&app);
    let key = pkce::random(18).ok_or_else(|| coded("unavailable"))?;
    d.sign_out(family.as_deref(), context.as_deref(), &key)
        .map_err(|e| error(&e))?;
    if family.is_none() && context.is_none() {
        forget_legacy_session(&app);
        // La cuenta del motor tampoco queda conectada; un motor sin la orden no impide salir.
        let _ = super::proxy::engine_call(&app, "danil_disconnect", json!({}));
    }
    let value = d.status();
    announce(&app, &value);
    Ok(value)
}

struct BoundedLenWriter {
    len: usize,
    limit: usize,
}

impl std::io::Write for BoundedLenWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.len = self.len.saturating_add(buf.len());
        if self.len > self.limit {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "payload_too_large",
            ));
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub(super) fn validate_edge_fetch(
    method: &str,
    path: &str,
    body: Option<&Value>,
    idempotency_key: Option<String>,
    context: Option<&str>,
    workspace_id: Option<&str>,
) -> Result<(String, String), Value> {
    let method = method.to_ascii_uppercase();
    if !session::allowed(&method, path) {
        return Err(coded("invalid_request"));
    }
    let is_plugin_proxy = plugin_proxy::is_plugin_proxy_path(path);
    if is_plugin_proxy {
        if !context.is_some_and(session::opaque_id) {
            return Err(coded("invalid_request"));
        }
        if (method == "GET" || method == "DELETE") && body.is_some() {
            return Err(coded("invalid_request"));
        }
        if let Some(value) = body {
            let mut counter = BoundedLenWriter {
                len: 0,
                limit: session::MAX_BODY as usize,
            };
            if serde_json::to_writer(&mut counter, value).is_err() {
                if counter.len > counter.limit {
                    return Err(coded("payload_too_large"));
                }
                return Err(coded("invalid_request"));
            }
        }
    }
    if let Some(ws) = workspace_id {
        if !is_plugin_proxy || !session::numeric_id(ws) {
            return Err(coded("invalid_request"));
        }
    }
    let key = match idempotency_key {
        Some(k) if (1..=128).contains(&k.len()) && k.bytes().all(|b| b.is_ascii_graphic()) => k,
        Some(_) => return Err(coded("invalid_request")),
        None if session::requires_caller_key(&method, path) => {
            return Err(coded("invalid_request"))
        }
        None => pkce::random(18).ok_or_else(|| coded("unavailable"))?,
    };
    Ok((method, key))
}

/// Una llamada al borde con el Bearer de Desk, solo a la lista cerrada de
/// `session::allowed`. Contesta `{status, body, location?, idempotency_key,
/// retry_after_ms?}` con el status del borde tal cual: un 404 o un 501 no es un
/// error de sesión, y el front reintenta solo. `Err` solo sin sesión, con una
/// ruta fuera de la lista o sin red.
#[tauri::command(async)]
pub(super) fn danil_edge_fetch(
    app: tauri::AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
    idempotency_key: Option<String>,
    context: Option<String>,
    workspace_id: Option<String>,
) -> Result<Value, Value> {
    let (method, key) = validate_edge_fetch(
        &method,
        &path,
        body.as_ref(),
        idempotency_key,
        context.as_deref(),
        workspace_id.as_deref(),
    )?;
    if let engine_session::Owner::Engine(engine) = owner_ready(&app)? {
        return engine_session::fetch(
            &engine,
            &method,
            &path,
            body.as_ref(),
            &key,
            context.as_deref(),
            workspace_id.as_deref(),
        );
    }
    desk(&app)
        .fetch_with_workspace(
            &method,
            &path,
            body.as_ref(),
            &key,
            context.as_deref(),
            workspace_id.as_deref(),
        )
        .map(|reply| edge_reply(&method, &reply, &key))
        .map_err(|fail| error(&fail))
}

pub(super) fn validate_sse_open(
    context: &str,
    workspace_id: Option<&str>,
    channel_id: Option<&str>,
    last_event_id: Option<&str>,
) -> Result<(), Value> {
    if !session::opaque_id(context) {
        return Err(coded("invalid_request"));
    }
    if workspace_id.is_some_and(|ws| !session::numeric_id(ws)) {
        return Err(coded("invalid_request"));
    }
    if channel_id.is_some_and(|ch| !session::opaque_id(ch)) {
        return Err(coded("invalid_request"));
    }
    if last_event_id.is_some_and(|id| !plugin_proxy::valid_last_event_id(id)) {
        return Err(coded("invalid_request"));
    }
    Ok(())
}

pub(super) fn validate_sse_close(subscription_id: Option<&str>) -> Result<(), Value> {
    if subscription_id.is_some_and(|id| !session::opaque_id(id)) {
        return Err(coded("invalid_request"));
    }
    Ok(())
}

/// Abre o reemplaza la suscripción SSE de mensajería para el plugin de Desk.
/// Nunca devuelve tokens a la webview; los marcos llegan por `"person-session-sse"`.
#[tauri::command(async)]
pub(super) fn danil_plugin_sse_open(
    app: tauri::AppHandle,
    context: String,
    workspace_id: Option<String>,
    channel_id: Option<String>,
    last_event_id: Option<String>,
) -> Result<Value, Value> {
    validate_sse_open(
        &context,
        workspace_id.as_deref(),
        channel_id.as_deref(),
        last_event_id.as_deref(),
    )?;
    if let engine_session::Owner::Engine(engine) = owner_ready(&app)? {
        return engine_session::sse_open(
            &engine,
            &context,
            workspace_id.as_deref(),
            channel_id.as_deref(),
            last_event_id.as_deref(),
        );
    }
    let d = desk(&app);
    let target = d.desk_for_context(&context).map_err(|fail| error(&fail))?;
    let mgr = app
        .try_state::<sse::SseManager>()
        .ok_or_else(|| coded("unavailable"))?;
    let emit_app = app.clone();
    let emit: Arc<dyn Fn(Value) + Send + Sync> = Arc::new(move |payload| {
        let _ = emit_app.emit("person-session-sse", payload);
    });
    let subscription_id = mgr.open(
        sse::OpenRequest {
            context,
            workspace_id,
            channel_id,
            last_event_id,
        },
        sse::DeskTokenSource::new(d.edge().to_owned(), target),
        emit,
        sse::SseConfig::default(),
    )?;
    Ok(json!({ "subscriptionId": subscription_id }))
}

/// Cierra la suscripción SSE activa del plugin de Desk.
#[tauri::command(async)]
pub(super) fn danil_plugin_sse_close(
    app: tauri::AppHandle,
    subscription_id: Option<String>,
) -> Result<Value, Value> {
    validate_sse_close(subscription_id.as_deref())?;
    if let engine_session::Owner::Engine(engine) = owner_ready(&app)? {
        return engine_session::sse_close(&engine, subscription_id.as_deref());
    }
    let closed = app
        .try_state::<sse::SseManager>()
        .is_some_and(|mgr| mgr.close(subscription_id.as_deref()));
    Ok(json!({ "closed": closed }))
}

#[cfg(test)]
fn edge_fetch<V: Vault>(
    desk: &Desk<V>,
    method: &str,
    path: &str,
    body: Option<&Value>,
    key: &str,
) -> Result<Value, Value> {
    desk.fetch(method, path, body, key)
        .map(|reply| edge_reply(method, &reply, key))
        .map_err(|fail| error(&fail))
}

pub(crate) fn edge_reply(method: &str, reply: &session::Reply, key: &str) -> Value {
    let mut value = json!({ "status": reply.status, "body": reply.body });
    if reply.body.is_null() {
        if let Some(code) = &reply.rejection_code {
            value["body"] = json!({"code":code});
        }
    }
    if let Some(reason) = reply.empty_reason {
        value["empty_reason"] = json!(reason);
    }
    if let Some(location) = &reply.location {
        value["location"] = json!(location);
    }
    if method == "POST" {
        value["idempotency_key"] = json!(key);
    }
    if let Some(wait) = reply.retry_after {
        value["retry_after_ms"] = json!(wait.as_millis() as u64);
    }
    value
}

/// Borra la entrada de la sesión anterior cuando Desk entra o sale del borde.
fn forget_legacy_session(app: &tauri::AppHandle) {
    let service = format!("{}.agents-session", app.config().identifier);
    if let Ok(entry) = keyring::Entry::new(&service, "default") {
        let _ = entry.delete_credential();
    }
    let old_agents = format!("{}.agents-session", super::update::LEGACY_IDENTITY);
    if let Ok(entry) = keyring::Entry::new(&old_agents, "default") {
        let _ = entry.delete_credential();
    }
    if std::env::var_os("DANIL_DESK_SESSION_MEMORY").is_some() {
        return;
    }
    let old_desk = format!("{}.desk-session", super::update::LEGACY_IDENTITY);
    if old_desk == format!("{}.desk-session", app.config().identifier) {
        return;
    }
    forget_legacy_desk_entries(
        |account| {
            keyring::Entry::new(&old_desk, account)
                .ok()?
                .get_password()
                .ok()
        },
        |account| {
            if let Ok(entry) = keyring::Entry::new(&old_desk, account) {
                let _ = entry.delete_credential();
            }
        },
    );
}

#[cfg(test)]
mod legacy_keychain_migration_tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    #[test]
    fn migrates_index_families_and_single_entry_then_removes_legacy() {
        let legacy = RefCell::new(BTreeMap::from([
            (
                "sessions-index".to_owned(),
                r#"{"version":1,"items":[{"family":"fam1"}]}"#.to_owned(),
            ),
            ("session:fam1".to_owned(), "tok-fam1".to_owned()),
            ("danil".to_owned(), "tok-default".to_owned()),
        ]));
        let target = RefCell::new(BTreeMap::<String, String>::new());

        migrate_legacy_keychain_entries(
            |acc| legacy.borrow().get(acc).cloned(),
            |acc| target.borrow().get(acc).cloned(),
            |acc, val| {
                target.borrow_mut().insert(acc.to_owned(), val.to_owned());
                true
            },
            |acc| {
                target.borrow_mut().remove(acc);
            },
            |acc| {
                legacy.borrow_mut().remove(acc);
            },
        );

        assert!(legacy.borrow().is_empty());
        assert_eq!(
            target.borrow().get("session:fam1").map(String::as_str),
            Some("tok-fam1")
        );
        assert_eq!(
            target.borrow().get("danil").map(String::as_str),
            Some("tok-default")
        );
        assert!(target.borrow().contains_key("sessions-index"));
    }

    #[test]
    fn rolls_back_target_entries_if_mid_migration_write_fails() {
        let legacy = RefCell::new(BTreeMap::from([
            (
                "sessions-index".to_owned(),
                r#"{"version":1,"items":[{"family":"fam1"},{"family":"fam2"}]}"#.to_owned(),
            ),
            ("session:fam1".to_owned(), "tok-fam1".to_owned()),
            ("session:fam2".to_owned(), "tok-fam2".to_owned()),
            ("danil".to_owned(), "tok-default".to_owned()),
        ]));
        let target = RefCell::new(BTreeMap::<String, String>::new());

        migrate_legacy_keychain_entries(
            |acc| legacy.borrow().get(acc).cloned(),
            |acc| target.borrow().get(acc).cloned(),
            |acc, val| {
                if acc == "danil" {
                    return false;
                }
                target.borrow_mut().insert(acc.to_owned(), val.to_owned());
                true
            },
            |acc| {
                target.borrow_mut().remove(acc);
            },
            |acc| {
                legacy.borrow_mut().remove(acc);
            },
        );

        // Rollback completo: destino limpio (reintento futuro habilitado) y legado intacto.
        assert!(target.borrow().is_empty());
        assert_eq!(legacy.borrow().len(), 4);
    }

    #[test]
    fn skips_migration_when_target_already_has_session() {
        let legacy = RefCell::new(BTreeMap::from([("danil".to_owned(), "tok-old".to_owned())]));
        let target = RefCell::new(BTreeMap::from([("danil".to_owned(), "tok-new".to_owned())]));

        migrate_legacy_keychain_entries(
            |acc| legacy.borrow().get(acc).cloned(),
            |acc| target.borrow().get(acc).cloned(),
            |acc, val| {
                target.borrow_mut().insert(acc.to_owned(), val.to_owned());
                true
            },
            |acc| {
                target.borrow_mut().remove(acc);
            },
            |acc| {
                legacy.borrow_mut().remove(acc);
            },
        );

        assert_eq!(
            target.borrow().get("danil").map(String::as_str),
            Some("tok-new")
        );
        assert_eq!(
            legacy.borrow().get("danil").map(String::as_str),
            Some("tok-old")
        );
    }

    #[test]
    fn forgetting_the_legacy_session_removes_families_single_entry_and_index() {
        let index = r#"{"items":[{"family":"f1"},{"family":"f2"}]}"#;
        let legacy = RefCell::new(BTreeMap::from([
            ("sessions-index".to_owned(), index.to_owned()),
            ("session:f1".to_owned(), "a".to_owned()),
            ("session:f2".to_owned(), "b".to_owned()),
            ("danil".to_owned(), "tok".to_owned()),
            ("otra-cosa".to_owned(), "ajena".to_owned()),
        ]));
        forget_legacy_desk_entries(
            |acc| legacy.borrow().get(acc).cloned(),
            |acc| {
                legacy.borrow_mut().remove(acc);
            },
        );
        assert_eq!(legacy.borrow().keys().collect::<Vec<_>>(), ["otra-cosa"]);
    }

    #[test]
    fn compiled_bundle_identifier_matches_desk_session_service() {
        assert_eq!(compiled_bundle_identifier(), "ai.danil.desktop");
    }

    #[test]
    fn stored_summary_reads_seeded_family_without_exposing_tokens() {
        #[derive(Clone)]
        struct MemVault {
            store: Arc<std::sync::Mutex<BTreeMap<String, String>>>,
            account: String,
        }
        impl Vault for MemVault {
            fn load(&self) -> Option<Stored> {
                let raw = self.store.lock().unwrap().get(&self.account).cloned()?;
                Stored::from_record(&raw)
            }
            fn save(&self, stored: &Stored) -> bool {
                self.store
                    .lock()
                    .unwrap()
                    .insert(self.account.clone(), stored.to_record());
                true
            }
            fn clear(&self) {
                self.store.lock().unwrap().remove(&self.account);
            }
        }
        impl families::FamilyVault for MemVault {
            fn family(&self, id: &str) -> Self {
                Self {
                    store: self.store.clone(),
                    account: format!("session:{id}"),
                }
            }
            fn index(&self) -> Option<String> {
                self.store.lock().unwrap().get("sessions-index").cloned()
            }
            fn save_index(&self, index: &str) -> bool {
                self.store
                    .lock()
                    .unwrap()
                    .insert("sessions-index".into(), index.to_owned());
                true
            }
        }

        let secret = "synthetic-refresh-never-printed";
        let store = Arc::new(std::sync::Mutex::new(BTreeMap::from([
            (
                "sessions-index".to_owned(),
                json!({
                    "version": 1,
                    "items": [{
                        "family": "fam_upgrade_1",
                        "email": "prueba@acme.example",
                        "contexts": []
                    }],
                    "default_family": "fam_upgrade_1"
                })
                .to_string(),
            ),
            (
                "session:fam_upgrade_1".to_owned(),
                Stored {
                    refresh_token: secret.to_owned(),
                    sid: "sid_upgrade_1".to_owned(),
                }
                .to_record(),
            ),
        ])));
        let families = families::Families::new(
            EDGE.into(),
            MemVault {
                store,
                account: KEYCHAIN_ACCOUNT.into(),
            },
            || {},
        );
        let summary = families.stored_summary();
        let serialized = summary.to_string();
        assert_eq!(summary["has_stored_session"], true);
        assert_eq!(summary["default_family"], "fam_upgrade_1");
        assert_eq!(summary["families"][0]["family"], "fam_upgrade_1");
        assert_eq!(summary["families"][0]["has_stored_session"], true);
        assert!(!serialized.contains(secret));
        assert!(!serialized.contains("sid_upgrade_1"));
        assert!(!serialized.contains("prueba@acme.example"));
    }
}

#[cfg(test)]
mod sign_in_tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;

    struct SequenceEngine {
        replies: RefCell<VecDeque<Value>>,
        last: Value,
    }

    impl SequenceEngine {
        fn new(replies: Vec<Value>) -> Self {
            let last = replies
                .last()
                .cloned()
                .unwrap_or_else(|| json!({"state": "disconnected"}));
            Self {
                replies: RefCell::new(replies.into()),
                last,
            }
        }
    }

    impl engine_session::Engine for SequenceEngine {
        fn features(&self) -> Value {
            json!([engine_session::FEATURE])
        }
        fn call(&self, _command: &str, _args: Value) -> Result<Value, Value> {
            Ok(self
                .replies
                .borrow_mut()
                .pop_front()
                .unwrap_or_else(|| self.last.clone()))
        }
    }

    struct FakeBrowser {
        cancelled: bool,
        failed: bool,
        fallbacks: usize,
        fallback_ok: bool,
    }

    impl SignInBrowser for FakeBrowser {
        fn cancelled(&self) -> bool {
            self.cancelled
        }
        fn failed(&self) -> bool {
            self.failed
        }
        fn fallback_to_system(&mut self) -> Result<(), Value> {
            self.fallbacks += 1;
            if self.fallback_ok {
                self.failed = false;
                Ok(())
            } else {
                Err(coded("browser"))
            }
        }
    }

    #[test]
    fn done_outcome_wins_even_if_browser_already_reported_cancelled() {
        let engine = SequenceEngine::new(vec![json!({
            "state": "connected",
            "login": { "state": "done" }
        })]);
        let mut browser = FakeBrowser {
            cancelled: true,
            failed: false,
            fallbacks: 0,
            fallback_ok: true,
        };
        let result = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(50),
        );
        assert!(result.is_ok());
        assert_eq!(result.unwrap()["state"], "connected");
    }

    #[test]
    fn pending_login_completes_during_cancel_grace_window() {
        let engine = SequenceEngine::new(vec![
            json!({"state": "connected", "login": {"state": "pending"}}),
            json!({"state": "connected", "login": {"state": "pending"}}),
            json!({"state": "connected", "login": {"state": "done"}}),
        ]);
        let mut browser = FakeBrowser {
            cancelled: true,
            failed: false,
            fallbacks: 0,
            fallback_ok: true,
        };
        let result = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(200),
        );
        assert!(result.is_ok());
    }

    #[test]
    fn pending_login_returns_cancelled_after_grace_expires() {
        let engine = SequenceEngine::new(vec![json!({
            "state": "connected",
            "login": { "state": "pending" }
        })]);
        let mut browser = FakeBrowser {
            cancelled: true,
            failed: false,
            fallbacks: 0,
            fallback_ok: true,
        };
        let err = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(25),
        )
        .unwrap_err();
        assert_eq!(err["detail"], "cancelled");
    }

    #[test]
    fn pending_login_surfaces_engine_error_during_cancel_grace() {
        let engine = SequenceEngine::new(vec![
            json!({"state": "connected", "login": {"state": "pending"}}),
            json!({"state": "connected", "login": {"state": "error", "error": "too_many_contexts"}}),
        ]);
        let mut browser = FakeBrowser {
            cancelled: true,
            failed: false,
            fallbacks: 0,
            fallback_ok: true,
        };
        let err = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert_eq!(err["detail"], "too_many_contexts");
    }

    #[test]
    fn async_private_browser_failure_falls_back_once_and_completes() {
        let engine = SequenceEngine::new(vec![
            json!({"state": "connected", "login": {"state": "pending"}}),
            json!({"state": "connected", "login": {"state": "done"}}),
        ]);
        let mut browser = FakeBrowser {
            cancelled: false,
            failed: true,
            fallbacks: 0,
            fallback_ok: true,
        };
        let result = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(50),
        );
        assert!(result.is_ok());
        assert_eq!(browser.fallbacks, 1);
    }

    #[test]
    fn async_private_browser_failure_returns_browser_error_when_fallback_fails() {
        let engine = SequenceEngine::new(vec![json!({
            "state": "connected",
            "login": { "state": "pending" }
        })]);
        let mut browser = FakeBrowser {
            cancelled: false,
            failed: true,
            fallbacks: 0,
            fallback_ok: false,
        };
        let err = wait_engine_sign_in(
            &engine,
            &mut browser,
            Duration::from_secs(1),
            Duration::from_millis(5),
            Duration::from_millis(50),
        )
        .unwrap_err();
        assert_eq!(err["detail"], "browser");
        assert_eq!(browser.fallbacks, 1);
    }
}
