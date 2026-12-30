//! El login de Desk contra un borde simulado: canje, refresco de uno en uno,
//! llavero, reintentos de 404/501 guiados por `/v1/capabilities` y logout.

use super::pkce::{self, challenge_of, parse_request_line, Pkce, Returned};
use super::session::{self, allowed, backoff, Capabilities, Desk, Fail, Stored, Vault};
use super::status_from;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

#[derive(Clone, Debug)]
struct Req {
    method: String,
    path: String,
    authorization: Option<String>,
    idempotency_key: Option<String>,
    context: Option<String>,
    workspace: Option<String>,
    body: Value,
}

type Handler = dyn Fn(&Req, usize) -> (u16, Value) + Send + Sync;

/// Un borde de mentira: cada petición pasa por `handler(petición, n de esa ruta)`.
fn serve(handler: Arc<Handler>) -> (String, Arc<Mutex<Vec<Req>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let log: Arc<Mutex<Vec<Req>>> = Arc::default();
    let seen = log.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else { continue };
            let handler = handler.clone();
            let seen = seen.clone();
            std::thread::spawn(move || answer(stream, &*handler, &seen));
        }
    });
    (base, log)
}

fn answer(mut stream: TcpStream, handler: &Handler, seen: &Mutex<Vec<Req>>) {
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    let head_end = loop {
        let n = stream.read(&mut buf).unwrap_or(0);
        if n == 0 {
            return;
        }
        raw.extend_from_slice(&buf[..n]);
        if let Some(i) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
    };
    let head = String::from_utf8_lossy(&raw[..head_end]).to_string();
    let mut lines = head.lines();
    let mut first = lines.next().unwrap_or_default().split(' ');
    let method = first.next().unwrap_or_default().to_owned();
    let path = first.next().unwrap_or_default().to_owned();
    let mut length = 0usize;
    let mut authorization = None;
    let mut idempotency_key = None;
    let mut context = None;
    let mut workspace = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            match k.trim().to_ascii_lowercase().as_str() {
                "x-danil-session" => context = Some(v.trim().to_owned()),
                "x-danil-workspace" => workspace = Some(v.trim().to_owned()),
                "content-length" => length = v.trim().parse().unwrap_or(0),
                "authorization" => authorization = Some(v.trim().to_owned()),
                "idempotency-key" => idempotency_key = Some(v.trim().to_owned()),
                _ => {}
            }
        }
    }
    while raw.len() < head_end + length {
        let n = stream.read(&mut buf).unwrap_or(0);
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&buf[..n]);
    }
    let body = serde_json::from_slice(&raw[head_end..]).unwrap_or(Value::Null);
    let req = Req {
        method,
        path,
        authorization,
        idempotency_key,
        context,
        workspace,
        body,
    };
    let n = {
        let mut seen = seen.lock().unwrap();
        let n = seen.iter().filter(|r| r.path == req.path).count();
        seen.push(req.clone());
        n
    };
    let (status, mut value) = handler(&req, n);
    if status == 0 {
        return;
    }
    // `__location` en la respuesta simulada sale como cabecera `Location`.
    let location = value
        .as_object_mut()
        .and_then(|o| o.remove("__location"))
        .and_then(|v| v.as_str().map(|l| format!("Location: {l}\r\n")))
        .unwrap_or_default();
    let echo = value
        .as_object_mut()
        .and_then(|o| o.remove("__echo"))
        .and_then(|v| {
            v.as_str()
                .map(|s| format!("X-Danil-Session-Applied: {s}\r\n"))
        })
        .unwrap_or_default();
    let empty_reason = value
        .as_object_mut()
        .and_then(|o| o.remove("__empty_reason"))
        .and_then(|v| v.as_str().map(|s| format!("X-Danil-Empty-Reason: {s}\r\n")))
        .unwrap_or_default();
    let retry_after = value
        .as_object_mut()
        .and_then(|o| o.remove("__retry_after"))
        .and_then(|v| v.as_str().map(|s| format!("Retry-After: {s}\r\n")))
        .unwrap_or_default();
    let text = if value.is_null() {
        String::new()
    } else {
        value.to_string()
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{location}{echo}{empty_reason}{retry_after}Content-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
}

#[derive(Default, Clone)]
struct MemoryVault(Arc<Mutex<Option<String>>>);

impl Vault for MemoryVault {
    fn load(&self) -> Option<Stored> {
        Stored::from_record(self.0.lock().unwrap().as_deref()?)
    }
    fn save(&self, stored: &Stored) -> bool {
        *self.0.lock().unwrap() = Some(stored.to_record());
        true
    }
    fn clear(&self) {
        *self.0.lock().unwrap() = None;
    }
}

fn issued(n: usize, expires_in: i64) -> Value {
    json!({ "access_token": format!("acc_{n}"), "token_type": "Bearer", "expires_in": expires_in, "refresh_token": format!("ref_{n}"), "sid": "sid_1" })
}

/// Como `examples/edge/capabilities.200.json` del contrato `mvp-v1`.
fn capabilities(names: &[&str]) -> Value {
    let mut items: Vec<Value> = names
        .iter()
        .map(|n| json!({"name": n, "version": 1, "status": "available"}))
        .collect();
    items.push(json!({"name": "machines.session.renew", "version": 1, "status": "unavailable"}));
    json!({ "contract": "mvp-v1", "items": items, "next_cursor": null })
}

fn count(log: &Mutex<Vec<Req>>, path: &str) -> usize {
    log.lock()
        .unwrap()
        .iter()
        .filter(|r| r.path == path)
        .count()
}

#[test]
fn the_challenge_is_s256_of_the_verifier() {
    // BASE64URL(SHA-256(verifier)) sin relleno, calculado aparte
    // (python3: base64.urlsafe_b64encode(hashlib.sha256(v).digest()).rstrip(b"=")).
    assert_eq!(
        challenge_of("dBjftJeZ4CVP-mJ92K9ehhuMssnbr7N2kOcIvPFXTB0"),
        "6EhL8aDaDRAetTnW_uF8x9E1NrUD4RpnZzEMlHEds1Y"
    );
    assert_eq!(challenge_of("x").len(), 43);
}

#[test]
fn the_browser_brings_back_code_or_error_with_state() {
    assert_eq!(
        parse_request_line("GET /callback?code=c%2B1&state=s HTTP/1.1\r\n"),
        Some((Returned::Code("c+1".into()), "s".into()))
    );
    assert_eq!(
        parse_request_line("GET /callback?error=access_denied&state=s HTTP/1.1\r\n"),
        Some((Returned::Denied("access_denied".into()), "s".into()))
    );
    assert_eq!(parse_request_line("GET /favicon.ico HTTP/1.1\r\n"), None);
    assert_eq!(
        parse_request_line("POST /callback?code=c&state=s HTTP/1.1\r\n"),
        None
    );
    assert_eq!(
        parse_request_line("GET /callback?code=c HTTP/1.1\r\n"),
        None
    );
}

#[test]
fn the_loopback_only_accepts_its_own_state() {
    let pkce = Pkce::open().expect("listener");
    assert!(pkce.redirect_uri().starts_with("http://127.0.0.1:"));
    assert!(pkce.redirect_uri().ends_with("/callback"));
    let send = |target: String| {
        let mut s = TcpStream::connect(("127.0.0.1", pkce.port)).unwrap();
        write!(s, "GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        s
    };
    let poll = || {
        for _ in 0..50 {
            if let Some(r) = pkce.poll().unwrap() {
                return Some(r);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        None
    };
    let _other = send("/callback?code=stolen&state=other".into());
    assert_eq!(poll(), None, "otro state no cierra el flujo");
    let _good = send(format!("/callback?code=abc&state={}", pkce.state));
    assert_eq!(poll(), Some(Returned::Code("abc".into())));
}

#[test]
fn authorize_goes_to_identity_with_pkce_and_loopback() {
    let desk = Desk::new("https://edge.danil.ai/", MemoryVault::default(), || {});
    let url = desk.authorize_url("chal", "st", "http://127.0.0.1:4321/callback");
    assert_eq!(
        url,
        "https://edge.danil.ai/v1/identity/desk/authorize?client_id=danil-desktop&redirect_uri=http%3A%2F%2F127.0.0.1%3A4321%2Fcallback&code_challenge=chal&code_challenge_method=S256&state=st"
    );
    assert!(
        !url.contains("authkit"),
        "el cliente no construye la URL de AuthKit"
    );
    assert_eq!(pkce::encode("a b/+"), "a%20b%2F%2B");
}

#[test]
fn exchange_keeps_refresh_in_the_vault_and_access_in_memory() {
    let (base, log) = serve(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/token" => (200, issued(1, 300)),
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    let desk = Desk::new(base, vault.clone(), || {});
    let live = desk
        .exchange(
            desk.begin_sign_in(),
            "code_1",
            "verifier_1",
            "http://127.0.0.1:9/callback",
        )
        .unwrap();
    assert_eq!(live.access_token, "acc_1");
    let sent = log.lock().unwrap()[0].clone();
    assert_eq!(sent.method, "POST");
    assert_eq!(
        sent.body,
        json!({"grant_type":"authorization_code","code":"code_1","code_verifier":"verifier_1","redirect_uri":"http://127.0.0.1:9/callback","client_id":"danil-desktop"})
    );
    let record = vault.0.lock().unwrap().clone().unwrap();
    assert!(record.contains("ref_1"));
    assert!(!record.contains("acc_1"), "el access no va al llavero");
    // El access vigente se usa sin otra llamada.
    assert_eq!(desk.access().unwrap().access_token, "acc_1");
    assert_eq!(log.lock().unwrap().len(), 1);
}

#[test]
fn a_bad_code_is_refused_without_a_session() {
    let (base, _) = serve(Arc::new(|_: &Req, _| {
        (
            400,
            json!({"type":"x","title":"x","status":400,"code":"invalid_grant"}),
        )
    }));
    let desk = Desk::new(base, MemoryVault::default(), || {});
    let got = desk
        .exchange(
            desk.begin_sign_in(),
            "c",
            "v",
            "http://127.0.0.1:9/callback",
        )
        .unwrap_err();
    assert_eq!(got.code(), "invalid_grant");
    assert!(!desk.has_session());
}

#[test]
fn concurrent_callers_refresh_once() {
    let refreshes = Arc::new(AtomicUsize::new(0));
    let counter = refreshes.clone();
    let (base, _) = serve(Arc::new(move |r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/refresh" => {
            let n = counter.fetch_add(1, Ordering::SeqCst) + 2;
            std::thread::sleep(Duration::from_millis(100));
            (200, issued(n, 300))
        }
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "sid_1".into(),
    });
    let desk = Arc::new(Desk::new(base, vault.clone(), || {}));
    let threads: Vec<_> = (0..8)
        .map(|_| {
            let desk = desk.clone();
            std::thread::spawn(move || desk.access().map(|l| l.access_token))
        })
        .collect();
    for t in threads {
        assert_eq!(t.join().unwrap().unwrap(), "acc_2");
    }
    assert_eq!(
        refreshes.load(Ordering::SeqCst),
        1,
        "un refresh rotado se usa una sola vez"
    );
    assert!(vault.0.lock().unwrap().clone().unwrap().contains("ref_2"));
}

#[test]
fn a_rejected_refresh_forgets_the_session() {
    let (base, _) = serve(Arc::new(|_: &Req, _| {
        (
            400,
            json!({"type":"x","title":"x","status":400,"code":"invalid_grant"}),
        )
    }));
    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "s".into(),
    });
    let desk = Desk::new(base, vault.clone(), || {});
    assert_eq!(desk.access().unwrap_err(), Fail::NoSession);
    assert!(vault.load().is_none());
}

#[test]
fn identity_down_keeps_the_refresh() {
    let (base, _) = serve(Arc::new(|_: &Req, _| {
        (
            503,
            json!({"type":"x","title":"x","status":503,"code":"identity_unavailable"}),
        )
    }));
    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "s".into(),
    });
    let desk = Desk::new(base, vault.clone(), || {});
    assert!(matches!(desk.access(), Err(Fail::Unavailable { .. })));
    assert!(vault.load().is_some());
}

/// Una sesión viva sin pasar por el navegador.
fn signed_in(handler: Arc<Handler>) -> (Desk<MemoryVault>, Arc<Mutex<Vec<Req>>>, MemoryVault) {
    let inner = handler.clone();
    let (base, log) = serve(Arc::new(move |r: &Req, n| match r.path.as_str() {
        "/v1/identity/desk/token" => (200, issued(1, 300)),
        _ => inner(r, n),
    }));
    let vault = MemoryVault::default();
    let desk = Desk::new(base, vault.clone(), || {});
    desk.exchange(
        desk.begin_sign_in(),
        "c",
        "v",
        "http://127.0.0.1:9/callback",
    )
    .unwrap();
    (desk, log, vault)
}

#[test]
fn a_missing_route_is_retried_until_it_appears() {
    let (desk, log, _) = signed_in(Arc::new(|r: &Req, n| match r.path.as_str() {
        "/v1/capabilities" => (200, capabilities(&["identity.desk", "workspaces"])),
        "/v1/identity/me" if n < 2 => (501, Value::Null),
        "/v1/identity/me" => {
            assert_eq!(r.authorization.as_deref(), Some("Bearer acc_1"));
            (
                200,
                json!({"id":"user_1","name":"Ana","email":"ana@example.com","organizations":[]}),
            )
        }
        _ => (404, Value::Null),
    }));
    let me = desk
        .call(
            desk.generation(),
            "GET",
            "/v1/identity/me",
            None,
            Duration::from_secs(10),
        )
        .unwrap();
    assert_eq!(me["id"], "user_1");
    assert_eq!(count(&log, "/v1/identity/me"), 3);
}

#[test]
fn a_route_the_edge_does_not_announce_is_not_hammered() {
    let (desk, log, _) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/capabilities" => (200, capabilities(&["identity.desk"])),
        _ => (404, Value::Null),
    }));
    let got = desk
        .call(
            desk.generation(),
            "GET",
            "/v1/workspaces",
            None,
            Duration::from_secs(10),
        )
        .unwrap_err();
    assert_eq!(got.code(), "not_available_yet");
    assert!(got.retry_after().unwrap() >= Duration::from_secs(30));
    assert_eq!(count(&log, "/v1/workspaces"), 1);
}

#[test]
fn without_capabilities_a_missing_route_gives_up_within_budget() {
    let (desk, log, _) = signed_in(Arc::new(|_: &Req, _| (404, Value::Null)));
    let started = std::time::Instant::now();
    let got = desk
        .call(
            desk.generation(),
            "GET",
            "/v1/identity/organizations",
            None,
            Duration::from_secs(3),
        )
        .unwrap_err();
    assert_eq!(got.code(), "not_available_yet");
    assert!(started.elapsed() < Duration::from_secs(4));
    assert!(
        count(&log, "/v1/identity/organizations") >= 2,
        "se reintentó"
    );
}

#[test]
fn an_expired_access_is_renewed_once_and_repeated() {
    let (desk, log, _) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/capabilities" => (404, Value::Null),
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/workspaces" if r.authorization.as_deref() == Some("Bearer acc_1") => (
            401,
            json!({"type":"x","title":"x","status":401,"code":"invalid_session"}),
        ),
        "/v1/workspaces" => (
            200,
            json!({"items":[{"id":"ws_1","name":"General"}],"next_cursor":null}),
        ),
        _ => (404, Value::Null),
    }));
    let got = desk
        .call(
            desk.generation(),
            "GET",
            "/v1/workspaces",
            None,
            Duration::from_secs(5),
        )
        .unwrap();
    assert_eq!(got["items"][0]["id"], "ws_1");
    assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1);
}

#[test]
fn a_revoked_session_ends_after_one_renewal() {
    let (desk, _, vault) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        _ => (
            401,
            json!({"type":"x","title":"x","status":401,"code":"invalid_session"}),
        ),
    }));
    assert_eq!(
        desk.call(
            desk.generation(),
            "GET",
            "/v1/identity/me",
            None,
            Duration::from_secs(5)
        )
        .unwrap_err(),
        Fail::NoSession
    );
    assert!(vault.load().is_none());
    assert!(!desk.has_session());
}

#[test]
fn sign_out_revokes_in_identity_and_forgets() {
    let (desk, log, vault) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/logout" => (204, Value::Null),
        _ => (404, Value::Null),
    }));
    assert!(desk.sign_out().is_some());
    let sent = log.lock().unwrap().clone();
    let desk_logout = sent
        .iter()
        .find(|r| r.path == "/v1/identity/desk/logout")
        .unwrap();
    assert_eq!(desk_logout.method, "POST");
    assert_eq!(desk_logout.authorization.as_deref(), Some("Bearer acc_1"));
    assert_eq!(
        desk_logout.body,
        json!({}),
        "cuerpo vacío: el refresh no viaja"
    );
    assert!(
        !sent.iter().any(|r| r.path == "/v1/identity/logout"),
        "el logout web exige CSRF"
    );
    assert!(vault.load().is_none());
    assert!(!desk.has_session());
}

#[test]
fn sign_out_after_a_restart_renews_to_revoke() {
    let (base, log) = serve(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/identity/desk/logout" => (204, Value::Null),
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "s".into(),
    });
    let desk = Desk::new(base, vault.clone(), || {});
    assert!(desk.sign_out().is_some());
    let logout = log
        .lock()
        .unwrap()
        .iter()
        .find(|r| r.path == "/v1/identity/desk/logout")
        .cloned()
        .unwrap();
    assert_eq!(logout.authorization.as_deref(), Some("Bearer acc_2"));
    assert!(vault.load().is_none());
}

#[test]
fn writes_carry_an_idempotency_key() {
    let (desk, log, _) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/capabilities" => (
            200,
            capabilities(&["identity.desk", "identity.organizations", "workspaces"]),
        ),
        "/v1/workspaces/select" => (
            200,
            json!({"workspace":{"id":"1","org":"org_1","name":"Danil","role":"owner"}}),
        ),
        _ => (404, Value::Null),
    }));
    let got = desk
        .call(
            desk.generation(),
            "POST",
            "/v1/workspaces/select",
            Some(&json!({"workspace":"1"})),
            Duration::from_secs(5),
        )
        .unwrap();
    assert_eq!(got["workspace"]["id"], "1");
    let sent = log
        .lock()
        .unwrap()
        .iter()
        .find(|r| r.path == "/v1/workspaces/select")
        .cloned()
        .unwrap();
    assert!(sent
        .idempotency_key
        .as_deref()
        .is_some_and(|k| (1..=128).contains(&k.len())));
    assert_eq!(sent.body, json!({"workspace":"1"}));
}

#[test]
fn creating_and_adopting_require_the_callers_key() {
    use super::session::requires_caller_key;
    assert!(requires_caller_key("POST", "/v1/workspaces"));
    assert!(requires_caller_key("POST", "/v1/workspaces/adopt"));
    assert!(!requires_caller_key("POST", "/v1/workspaces/select"));
    // Los dos pasos del traspaso se repiten con la misma llave.
    assert!(requires_caller_key("POST", "/v1/workspaces/42/transfers"));
    assert!(requires_caller_key(
        "POST",
        "/v1/workspaces/transfers/8e32f46e-1111-2222-3333-444444444444/accept"
    ));
    assert!(!requires_caller_key("GET", "/v1/workspaces/42/transfers"));
    // Cada reto es nuevo: no se repite con la llave de quien llama.
    assert!(!requires_caller_key(
        "POST",
        "/v1/workspaces/adopt/challenge"
    ));
    assert!(!requires_caller_key("GET", "/v1/workspaces"));
}

#[test]
fn only_the_mvp_routes_are_callable() {
    for (m, p) in [
        ("GET", "/v1/capabilities"),
        ("GET", "/v1/identity/me"),
        ("GET", "/v1/identity/organizations"),
        ("POST", "/v1/identity/organizations/select"),
        ("GET", "/v1/workspaces"),
        ("GET", "/v1/credits/balance"),
        ("POST", "/v1/workspaces/select"),
        ("POST", "/v1/workspaces"),
        ("POST", "/v1/workspaces/adopt"),
        ("POST", "/v1/workspaces/adopt/challenge"),
        ("GET", "/v1/workspaces/42/spaces"),
        ("POST", "/v1/workspaces/42/spaces"),
        ("POST", "/v1/workspaces/42/transfers"),
        (
            "POST",
            "/v1/workspaces/transfers/8e32f46e-1111-2222-3333-444444444444/accept",
        ),
        ("GET", "/v1/workspaces/ws_1/agents/files"),
        ("POST", "/v1/workspaces/ws_1/agents/seed"),
        (
            "GET",
            "/v1/workspaces/ws_1/agents/file?path=.agents%2Fpaquetes.json",
        ),
        (
            "GET",
            "/v1/workspaces/ws_1/agents/file?path=.agents%2Fagents%2Fventas%2Fagent.md",
        ),
        ("GET", "/v1/machines"),
        ("GET", "/v1/machines/cmp_lvskjsw4bermfyqioznk5derth"),
        ("POST", "/v1/machines/cmp_1/start"),
        ("POST", "/v1/machines/cmp_1/tickets"),
        ("GET", "/v1/operations/op_01JD7Q3W4E5R6T7Y8U9I0O1P2A"),
        ("GET", "/v1/billing/organization"),
    ] {
        assert!(allowed(m, p), "{m} {p}");
    }
    for (m, p) in [
        ("POST", "/v1/billing/organization"),
        ("PUT", "/v1/billing/organization"),
        ("PATCH", "/v1/billing/organization"),
        ("DELETE", "/v1/billing/organization"),
        ("GET", "/v1/billing/organization/"),
        ("GET", "/v1/billing/organization/plan"),
        ("GET", "/v1/billing/organization?org=org_other"),
        ("GET", "/v1/billing/catalog"),
        ("POST", "/v1/billing/checkout-sessions"),
        ("DELETE", "/v1/workspaces/42/spaces"),
        ("PUT", "/v1/workspaces/ws_1/agents/file"),
        ("DELETE", "/v1/workspaces/ws_1/agents/file"),
        ("POST", "/v1/workspaces/ws_1/agents/token"),
        ("GET", "/v1/workspaces/ws_1/agents/log"),
        ("GET", "/v1/workspaces/ws_1/agents/file?path=memory%2Fx.md"),
        (
            "GET",
            "/v1/workspaces/ws_1/agents/file?path=.agents%2F..%2Fx",
        ),
        (
            "GET",
            "/v1/workspaces/ws_1/agents/file?path=.agents%2F%2E%2E%2Fx",
        ),
        (
            "GET",
            "/v1/workspaces/ws_1/agents/file?path=.agents%2Fx&ref=dev",
        ),
        ("GET", "/v1/messaging/events"),
        ("POST", "/v1/credits/balance"),
        ("GET", "/v1/credits/balance?organization=org_other"),
        ("POST", "/v1/credits/inference"),
        ("GET", "/api/inbox/x"),
        ("POST", "/v1/identity/desk/confirm"),
        ("POST", "/v1/identity/desk/token"),
        ("POST", "/v1/identity/me"),
        ("GET", "/v1/workspaces/../identity/me"),
        ("DELETE", "/v1/workspaces"),
        ("PUT", "/v1/workspaces"),
        ("GET", "/v1/workspaces/adopt"),
        ("POST", "/v1/workspaces/adopt/x"),
        ("GET", "/v1/workspaces/adopt/challenge"),
        ("POST", "/v1/workspaces/adopt/challenge/x"),
        ("POST", "/v1/workspaces/42/transfers/x"),
        ("GET", "/v1/workspaces/42/transfers"),
        (
            "POST",
            "/v1/workspaces/transfers/8e32f46e-1111-2222-3333-444444444444/decline",
        ),
        ("POST", "/v1/workspaces/transfers/incoming/accept"),
        ("POST", "/v1/workspaces/"),
        ("GET", "/v1/machines/cmp_1/start"),
        ("POST", "/v1/machines/cmp_1/stop"),
        ("POST", "/v1/machines/cmp_1/ticket"),
        ("GET", "/v1/machines/"),
        ("GET", "/v1/machines/a/b"),
        ("GET", "/v1/machines/..%2Fidentity"),
        ("GET", "/v1/machines/cmp_1?x=1"),
        ("GET", "/v1/operations/op_1/cancel"),
        ("POST", "/v1/machines//start"),
    ] {
        assert!(!allowed(m, p), "{m} {p}");
    }
    assert!(!allowed(
        "GET",
        &format!("/v1/machines/{}", "a".repeat(129))
    ));
}

#[test]
fn task_file_uploads_are_callable_and_carry_their_workspace() {
    for (m, p) in [
        ("POST", "/v1/workspaces/42/uploads"),
        ("POST", "/v1/workspaces/42/uploads/up_AbC-1/parts"),
        ("GET", "/v1/workspaces/42/uploads/up_AbC-1"),
        ("POST", "/v1/workspaces/42/uploads/up_AbC-1/complete"),
        ("DELETE", "/v1/workspaces/42/uploads/up_AbC-1"),
    ] {
        assert!(allowed(m, p), "{m} {p}");
    }
    for (m, p) in [
        ("GET", "/v1/workspaces/42/uploads"),
        ("POST", "/v1/workspaces/042/uploads"),
        ("POST", "/v1/workspaces/ws_1/uploads"),
        ("PUT", "/v1/workspaces/42/uploads/up_1"),
        ("POST", "/v1/workspaces/42/uploads/up.1/parts"),
        ("POST", "/v1/workspaces/42/uploads/up_1/abort"),
        ("GET", "/v1/workspaces/42/uploads/up_1/parts"),
    ] {
        assert!(!allowed(m, p), "{m} {p}");
    }
    let long_id = "A".repeat(2000);
    assert!(allowed(
        "GET",
        &format!("/v1/workspaces/42/uploads/{long_id}")
    ));
    assert!(!allowed(
        "GET",
        &format!("/v1/workspaces/42/uploads/{}", "A".repeat(8193))
    ));
    assert_eq!(
        session::upload_workspace("https://edge.danil.ai/v1/workspaces/42/uploads/up_1/parts"),
        Some("42")
    );
    assert_eq!(
        session::upload_workspace("https://edge.danil.ai/v1/workspaces/42/spaces"),
        None
    );
}

#[test]
fn a_missing_route_reaches_the_window_with_its_status() {
    let (desk, log, vault) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/machines" => (
            404,
            json!({"type":"urn:danil:problem:not_found","title":"not_found","status":404,"code":"not_found"}),
        ),
        "/v1/operations/op_1" => (501, Value::Null),
        _ => (404, Value::Null),
    }));
    let got = desk.fetch("GET", "/v1/machines", None, "k").unwrap();
    assert_eq!(got.status, 404);
    assert_eq!(got.body["code"], "not_found");
    assert_eq!(
        desk.fetch("GET", "/v1/operations/op_1", None, "k")
            .unwrap()
            .status,
        501
    );
    assert!(vault.load().is_some(), "un 404/501 no toca la sesión");
    assert_eq!(count(&log, "/v1/machines"), 1, "sin reintento escondido");
}

#[test]
fn a_start_keeps_status_location_and_the_callers_key() {
    let (desk, log, _) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/machines/cmp_1/start" => (
            202,
            json!({"__location": "/v1/operations/op_1", "operation": {"operation_id": "op_1", "kind": "machine.start", "status": "pending", "created_at": "2026-11-13T00:00:00Z"}}),
        ),
        _ => (404, Value::Null),
    }));
    let got = desk
        .fetch(
            "POST",
            "/v1/machines/cmp_1/start",
            Some(&json!({})),
            "key-1",
        )
        .unwrap();
    assert_eq!(got.status, 202);
    assert_eq!(got.location.as_deref(), Some("/v1/operations/op_1"));
    assert_eq!(got.body["operation"]["operation_id"], "op_1");
    // Un reintento de quien llama repite la misma clave: el borde no duplica el encendido.
    desk.fetch(
        "POST",
        "/v1/machines/cmp_1/start",
        Some(&json!({})),
        "key-1",
    )
    .unwrap();
    let keys: Vec<_> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r.path == "/v1/machines/cmp_1/start")
        .map(|r| r.idempotency_key.clone())
        .collect();
    assert_eq!(
        keys,
        vec![Some("key-1".to_owned()), Some("key-1".to_owned())]
    );
    let window = super::edge_reply("POST", &got, "key-1");
    assert_eq!(window["status"], 202);
    assert_eq!(window["location"], "/v1/operations/op_1");
    assert_eq!(window["idempotency_key"], "key-1");
    assert!(
        !window.to_string().contains("acc_1"),
        "el token no sale a la ventana"
    );
}

#[test]
fn fetch_renews_once_on_401_and_only_identity_ends_the_session() {
    let (desk, log, vault) = signed_in(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/machines" if r.authorization.as_deref() == Some("Bearer acc_2") => {
            (200, json!({"items": [], "next_cursor": null}))
        }
        _ => (
            401,
            json!({"type":"x","title":"x","status":401,"code":"invalid_session"}),
        ),
    }));
    assert_eq!(
        desk.fetch("GET", "/v1/machines", None, "k").unwrap().status,
        200
    );
    assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1);
    // Un 401 de máquinas u operaciones tras renovar no es de la sesión: llega como status.
    for path in ["/v1/operations/op_9", "/v1/machines/cmp_1/tickets"] {
        let method = if path.ends_with("tickets") {
            "POST"
        } else {
            "GET"
        };
        assert_eq!(
            desk.fetch(method, path, None, "k").unwrap().status,
            401,
            "{path}"
        );
        assert!(vault.load().is_some(), "{path}: la sesión sigue");
    }
    // El mismo 401 de identity, tras renovar, sí la cierra.
    assert_eq!(
        desk.fetch("GET", "/v1/identity/me", None, "k").unwrap_err(),
        Fail::NoSession
    );
    assert!(vault.load().is_none());
    assert!(!desk.has_session());
}

#[test]
fn capabilities_guide_only_when_listed() {
    let none = Capabilities(None);
    assert_eq!(none.announces("workspaces"), None);
    let some = Capabilities(Capabilities::parse(&capabilities(&[
        "identity.desk",
        "workspaces",
    ])));
    assert_eq!(some.announces("identity.desk"), Some(true));
    assert_eq!(some.announces("workspaces"), Some(true));
    assert_eq!(
        some.announces("machines"),
        Some(false),
        "ausente: no disponible"
    );
    assert_eq!(
        some.announces("machines.session.renew"),
        Some(false),
        "status unavailable"
    );
    assert_eq!(
        session::capability_of("/v1/identity/desk/token"),
        "identity.desk"
    );
    assert_eq!(session::capability_of("/v1/identity/me"), "identity.desk");
    assert_eq!(
        session::capability_of("/v1/identity/organizations/select"),
        "identity.organizations"
    );
}

#[test]
fn backoff_grows_and_honours_retry_after() {
    let cap = Duration::from_secs(8);
    assert_eq!(backoff(0, None, cap), Duration::from_millis(500));
    assert_eq!(backoff(2, None, cap), Duration::from_secs(2));
    assert_eq!(backoff(10, None, cap), cap);
    assert_eq!(
        backoff(0, Some(Duration::from_secs(3)), cap),
        Duration::from_secs(3)
    );
}

#[test]
fn the_profile_reaches_the_window_without_tokens() {
    let flat = status_from(
        Some(
            &json!({"id":"user_1","name":"Ana","state":"active","workspace":null,"organizations":[],"access_token":"no"}),
        ),
        true,
    );
    assert_eq!(flat["state"], "connected");
    assert_eq!(flat["account"], "user_1");
    assert_eq!(flat["account_name"], "Ana");
    assert_eq!(flat["storage"], "keychain");
    assert!(!flat.to_string().contains("access_token"));
    let nested = status_from(Some(&json!({"user":{"id":"user_2","name":"Bo"}})), false);
    assert_eq!(nested["account"], "user_2");
    assert_eq!(nested["storage"], "memory");
    assert_eq!(status_from(None, true)["online"], false);
}

#[test]
fn the_stored_record_has_one_version() {
    let s = Stored {
        refresh_token: "r".into(),
        sid: "s".into(),
    };
    assert_eq!(Stored::from_record(&s.to_record()), Some(s));
    assert_eq!(
        Stored::from_record(r#"{"version":1,"user_id":"u","session":"legacy"}"#),
        None
    );
}

#[test]
fn contract_examples_are_understood() {
    // Ejemplos de `docs/contracts/mvp-v1/examples` (terminus-workspace `695634e`).
    let parse = |raw: &str| serde_json::from_str::<Value>(raw).unwrap();
    let token = parse(include_str!("contract/desk_token.200.json"));
    let (access, expires_in, refresh, sid) = session::tokens(&token).unwrap();
    assert!(access.starts_with("dat_") && refresh.starts_with("drt_") && sid.starts_with("sid_"));
    assert_eq!(expires_in, 300);
    assert!(session::tokens(&parse(include_str!("contract/desk_refresh.200.json"))).is_some());
    let caps = Capabilities(Capabilities::parse(&parse(include_str!(
        "contract/capabilities.200.json"
    ))));
    for name in [
        "identity.desk",
        "identity.organizations",
        "workspaces",
        "machines",
    ] {
        assert_eq!(caps.announces(name), Some(true), "{name}");
    }
    assert_eq!(caps.announces("machines.session.renew"), Some(false));
    let me = status_from(Some(&parse(include_str!("contract/me.200.json"))), true);
    assert_eq!(me["account"], "user_01M62PSER5AJPC2751EECWQDEX");
    assert_eq!(me["account_name"], "Alejandro");
    assert_eq!(
        status_from(
            Some(&parse(include_str!("contract/me.200.no_org.json"))),
            true
        )["state"],
        "connected"
    );
    assert_eq!(
        session::problem_code(&parse(include_str!("contract/invalid_grant.400.json")), "x"),
        "invalid_grant"
    );
    assert_eq!(
        session::problem_code(
            &parse(include_str!("contract/identity_unavailable.503.json")),
            "x"
        ),
        "identity_unavailable"
    );
}

#[test]
fn machines_pagination_cursor_is_the_only_query_desk_sends() {
    for path in [
        "/v1/machines?cursor=opaque",
        "/v1/machines?cursor=opaque%20%2F%3F",
        "/v1/machines?cursor=a-b_c.d~e",
    ] {
        assert!(allowed("GET", path), "{path}");
    }
    for (m, p) in [
        ("GET", "/v1/machines?cursor="),
        ("GET", "/v1/machines?cursor=a&x=1"),
        ("GET", "/v1/machines?cursor=a/b"),
        ("GET", "/v1/machines?cursor=%zz"),
        ("GET", "/v1/machines?cursor=a%2"),
        ("GET", "/v1/machines?x=1"),
        ("GET", "/v1/workspaces?cursor=a"),
        ("POST", "/v1/machines?cursor=a"),
        ("GET", "/v1/machines/cmp_1?cursor=a"),
    ] {
        assert!(!allowed(m, p), "{m} {p}");
    }
    assert!(!allowed(
        "GET",
        &format!("/v1/machines?cursor={}", "a".repeat(1025))
    ));
}

#[test]
fn workspace_preferences_routes_are_the_only_put_and_delete() {
    assert!(allowed("GET", "/v1/workspaces/preferences"));
    assert!(
        allowed("PUT", "/v1/workspaces/preferences"),
        "the atomic seed"
    );
    assert!(!allowed("DELETE", "/v1/workspaces/preferences"));
    assert!(
        !allowed("PUT", "/v1/workspaces/preferences/hidden/ws_alpha"),
        "hidden left the contract"
    );
    for m in ["PUT", "DELETE"] {
        assert!(
            allowed(m, "/v1/workspaces/preferences/added/ws_alpha"),
            "{m}"
        );
        assert!(allowed(m, "/v1/workspaces/preferences/added/B-2"), "{m}");
        assert!(
            !allowed(m, "/v1/workspaces/preferences/added/no.dots"),
            "{m}"
        );
        assert!(!allowed(m, "/v1/workspaces/preferences/added/"), "{m}");
        assert!(!allowed(m, "/v1/workspaces/preferences/added/a/b"), "{m}");
        assert!(!allowed(m, "/v1/machines"), "{m}");
    }
    assert!(!allowed("PUT", "/v1/machines/cmp_1"));
    assert!(!allowed("DELETE", "/v1/machines/self"));
    assert!(allowed("DELETE", "/v1/machines/cmp_1"));
    assert!(!allowed(
        "POST",
        "/v1/workspaces/preferences/added/ws_alpha"
    ));
    assert!(!allowed("GET", "/v1/workspaces/preferences/added/ws_alpha"));
    assert!(!allowed(
        "PUT",
        &format!("/v1/workspaces/preferences/added/{}", "a".repeat(129))
    ));
}

#[test]
fn capabilities_count_only_version_one_and_available() {
    let caps = Capabilities(Capabilities::parse(&json!({
        "contract": "mvp-v1",
        "items": [
            {"name": "machines", "version": 1, "status": "available"},
            {"name": "workspaces", "version": 2, "status": "available"},
            {"name": "identity.organizations", "version": 1, "status": "degraded"},
            {"name": "identity.desk", "status": "available"}
        ]
    })));
    assert_eq!(caps.announces("machines"), Some(true));
    assert_eq!(caps.announces("workspaces"), Some(false));
    assert_eq!(caps.announces("identity.organizations"), Some(false));
    assert_eq!(caps.announces("identity.desk"), Some(false));
}

fn with_notices(base: String, vault: MemoryVault) -> (Desk<MemoryVault>, Arc<AtomicUsize>) {
    let notices = Arc::new(AtomicUsize::new(0));
    let count = notices.clone();
    let desk = Desk::new(base, vault, move || {
        count.fetch_add(1, Ordering::SeqCst);
    });
    (desk, notices)
}

#[test]
fn fetch_without_a_session_returns_no_session_without_announcing() {
    let (base, log) = serve(Arc::new(|_, _| (500, Value::Null)));
    let (desk, notices) = with_notices(base, MemoryVault::default());
    for _ in 0..2 {
        let error = super::edge_fetch(&desk, "GET", "/v1/machines", None, "k").unwrap_err();
        assert_eq!(error["detail"], "no_session");
    }
    assert!(log.lock().unwrap().is_empty());
    assert_eq!(notices.load(Ordering::SeqCst), 0);
}

fn login(desk: &Desk<MemoryVault>, code: &str) -> session::Live {
    desk.exchange(
        desk.begin_sign_in(),
        code,
        "v",
        "http://127.0.0.1:9/callback",
    )
    .unwrap()
}

fn stored_session() -> MemoryVault {
    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "sid_1".into(),
    });
    vault
}

#[test]
fn a_revoked_stored_session_announces_once_from_status() {
    let (base, log) = serve(Arc::new(|_, _| (401, json!({"code":"invalid_grant"}))));
    let vault = stored_session();
    let (desk, notices) = with_notices(base, vault.clone());

    assert_eq!(desk.status()["state"], "disconnected");
    assert_eq!(notices.load(Ordering::SeqCst), 1);
    assert!(vault.load().is_none());

    let error = super::edge_fetch(&desk, "GET", "/v1/machines", None, "k").unwrap_err();
    assert_eq!(error["detail"], "no_session");
    assert_eq!(desk.status()["state"], "disconnected");
    assert_eq!(notices.load(Ordering::SeqCst), 1);
    assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1);
}

const WAIT: Duration = Duration::from_secs(5);

fn paused_response() -> (
    mpsc::Receiver<()>,
    mpsc::Sender<()>,
    impl Fn() + Send + Sync + 'static,
) {
    let (arrived, wait) = mpsc::channel();
    let (release, blocked) = mpsc::channel();
    let blocked = Mutex::new(blocked);
    let pause = move || {
        arrived.send(()).unwrap();
        blocked.lock().unwrap().recv_timeout(WAIT).unwrap();
    };
    (wait, release, pause)
}

#[test]
fn concurrent_identity_rejections_announce_once() {
    let (requests, release_initial, pause_initial) = paused_response();
    let (rejected, release_retry, pause_retry) = paused_response();
    let (base, log) = serve(Arc::new(move |r, _| match r.path.as_str() {
        "/v1/identity/desk/token" => (200, issued(1, 300)),
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/identity/me" if r.authorization.as_deref() == Some("Bearer acc_2") => {
            pause_retry();
            (401, json!({"code":"invalid_session"}))
        }
        "/v1/identity/me" => {
            pause_initial();
            (401, json!({"code":"invalid_session"}))
        }
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    let (desk, notices) = with_notices(base, vault.clone());
    login(&desk, "old");
    std::thread::scope(|scope| {
        let fetch = || super::edge_fetch(&desk, "GET", "/v1/identity/me", None, "k");
        let one = scope.spawn(fetch);
        let two = scope.spawn(fetch);
        for _ in 0..2 {
            requests.recv_timeout(WAIT).unwrap();
        }
        for _ in 0..2 {
            release_initial.send(()).unwrap();
        }
        rejected.recv_timeout(WAIT).unwrap();
        rejected.recv_timeout(WAIT).unwrap();
        assert_eq!(
            notices.load(Ordering::SeqCst),
            0,
            "rotar conserva la sesión"
        );
        release_retry.send(()).unwrap();
        release_retry.send(()).unwrap();
        assert_eq!(one.join().unwrap().unwrap_err()["detail"], "no_session");
        assert_eq!(two.join().unwrap().unwrap_err()["detail"], "no_session");
    });
    assert!(vault.load().is_none());
    assert_eq!(notices.load(Ordering::SeqCst), 1);
    assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1);
}

#[test]
fn old_refresh_responses_leave_new_login_intact() {
    for status in [200, 401] {
        let (refreshing, release, pause) = paused_response();
        let (base, _) = serve(Arc::new(move |r, _| match r.path.as_str() {
            "/v1/identity/desk/token" => (200, issued(3, 300)),
            "/v1/identity/desk/refresh" => {
                pause();
                (status, issued(2, 300))
            }
            _ => (404, Value::Null),
        }));
        let vault = stored_session();
        let (desk, notices) = with_notices(base, vault.clone());
        std::thread::scope(|scope| {
            let old = scope.spawn(|| desk.access());
            refreshing.recv_timeout(WAIT).unwrap();
            login(&desk, "new");
            release.send(()).unwrap();
            assert_eq!(old.join().unwrap().unwrap_err(), Fail::NoSession);
        });
        assert_eq!(desk.access().unwrap().access_token, "acc_3");
        assert_eq!(vault.load().unwrap().refresh_token, "ref_3");
        assert_eq!(notices.load(Ordering::SeqCst), 0, "refresh {status}");
    }
}

#[test]
fn old_identity_responses_leave_new_profile_intact() {
    for status in [200, 401] {
        let (reading, release, pause) = paused_response();
        let (base, _) = serve(Arc::new(move |r, n| match r.path.as_str() {
            "/v1/identity/desk/token" => (200, issued(if n == 0 { 1 } else { 3 }, 300)),
            "/v1/identity/desk/refresh" => (200, issued(2, 300)),
            "/v1/identity/me" if r.authorization.as_deref() == Some("Bearer acc_2") => {
                pause();
                (status, json!({"id": "old"}))
            }
            "/v1/identity/me" if r.authorization.as_deref() == Some("Bearer acc_3") => {
                (200, json!({"id": "new"}))
            }
            "/v1/identity/me" => (401, Value::Null),
            _ => (404, Value::Null),
        }));
        let vault = MemoryVault::default();
        let (desk, notices) = with_notices(base, vault.clone());
        login(&desk, "old");
        std::thread::scope(|scope| {
            let old = scope.spawn(|| desk.status());
            reading.recv_timeout(WAIT).unwrap();
            login(&desk, "new");
            assert_eq!(desk.status()["account"], "new");
            release.send(()).unwrap();
            assert_eq!(old.join().unwrap()["account"], "new");
        });
        assert_eq!(desk.status()["account"], "new");
        assert_eq!(vault.load().unwrap().refresh_token, "ref_3");
        assert_eq!(notices.load(Ordering::SeqCst), 0, "identity {status}");
    }
}

#[test]
fn old_exchange_cannot_replace_new_login() {
    let (exchanging, release, pause) = paused_response();
    let (base, _) = serve(Arc::new(move |r, _| match r.path.as_str() {
        "/v1/identity/desk/token" if r.body["code"] == "old" => {
            pause();
            (200, issued(1, 300))
        }
        "/v1/identity/desk/token" => (200, issued(2, 300)),
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    let (desk, notices) = with_notices(base, vault.clone());
    std::thread::scope(|scope| {
        let old = scope.spawn(|| {
            desk.exchange(
                desk.begin_sign_in(),
                "old",
                "v",
                "http://127.0.0.1:9/callback",
            )
        });
        exchanging.recv_timeout(WAIT).unwrap();
        login(&desk, "new");
        release.send(()).unwrap();
        assert_eq!(old.join().unwrap().unwrap_err().code(), "cancelled");
    });
    assert_eq!(desk.access().unwrap().access_token, "acc_2");
    assert_eq!(vault.load().unwrap().refresh_token, "ref_2");
    assert_eq!(notices.load(Ordering::SeqCst), 0);
}

#[path = "family_tests.rs"]
mod family_tests;

#[test]
fn loopback_accepts_a_callback_split_across_tcp_reads() {
    let pkce = Pkce::open().unwrap();
    let port = pkce.port;
    let state = pkce.state.clone();
    let (ready_tx, ready_rx) = mpsc::channel();
    let sender = std::thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.write_all(b"GET /callback?code=").unwrap();
        ready_tx.send(()).unwrap();
        std::thread::sleep(Duration::from_millis(30));
        let _ =
            stream.write_all(format!("abc&state={state} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes());
    });
    ready_rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let returned = pkce.poll().unwrap();
    sender.join().unwrap();
    assert_eq!(returned, Some(Returned::Code("abc".into())));
}

#[test]
fn agents_file_path_rejects_mixed_encodings_and_bad_segments() {
    let file = |path: &str| format!("/v1/workspaces/ws_1/agents/file?path={path}");
    for path in [
        ".agents%2Fpaquetes.json",
        ".agents%2Fagents%2Fventas%2Fagent.md",
        ".agents%2Fskills%2Fdocumentos-pdf%2FSKILL.md",
        // Una letra codificada de más sigue siendo la misma ruta.
        "%2Eagents%2Fpaquetes.json",
    ] {
        assert!(allowed("GET", &file(path)), "{path}");
    }
    for path in [
        // `..` con codificación mezclada.
        ".agents%2F.%2E%2Fx",
        ".agents%2F%2E.%2Fx",
        ".agents%2F%2e%2e%2Fx",
        ".agents%2Fagents%2F..%2F..%2Fx",
        // Doble codificación: queda un `%` después de decodificar.
        ".agents%2F%252E%252E%2Fx",
        ".agents%252Fx",
        // NUL y barra invertida.
        ".agents%2Fx%00.md",
        ".agents%2F..%5Cx",
        ".agents%2Fx%5Cy",
        // Segmentos vacíos y `.`.
        ".agents%2F%2Fx",
        ".agents%2F.%2Fx",
        ".agents%2F",
        ".agents",
        // El primer segmento tiene que ser `.agents`.
        ".agentsx%2Fy",
        "x%2F.agents%2Fy",
        "%2F.agents%2Fx",
        // `%` mal formado, signo en el hex y bytes que no salen de `encodeURIComponent`.
        ".agents%2Fx%2",
        ".agents%2Fx%G1",
        ".agents%2Fx%+1",
        ".agents%2Fx y",
        ".agents%2Fx&ref=dev",
        ".agents%2Fx#y",
        ".agents/x",
        "",
    ] {
        assert!(!allowed("GET", &file(path)), "{path}");
    }
    assert!(!allowed(
        "GET",
        &file(&format!(".agents%2F{}", "a".repeat(600)))
    ));
}

#[test]
fn delete_machine_is_allowed_except_self() {
    assert!(allowed("DELETE", "/v1/machines/mch_old"));
    assert!(!allowed("DELETE", "/v1/machines/self"));
    assert!(!allowed("DELETE", "/v1/machines"));
    assert!(!allowed("DELETE", "/v1/machines/mch_old/start"));
}

#[test]
fn mcp_n1_connections_routes_are_allowed_and_patch_sends_patch_method() {
    assert!(allowed("GET", "/v1/connections"));
    assert!(!allowed("POST", "/v1/connections"));
    assert!(allowed("GET", "/v1/connections/conn_123"));
    assert!(allowed("PATCH", "/v1/connections/conn_123"));
    assert!(allowed("DELETE", "/v1/connections/conn_123"));
    assert!(allowed("GET", "/v1/connections/conn_123/audit"));
    assert!(!allowed("POST", "/v1/connections/conn_123/audit"));
    assert!(!allowed("DELETE", "/v1/connections/conn_123/audit"));

    let (base, seen) = serve(Arc::new(|req, _| {
        assert_eq!(req.method, "PATCH");
        assert_eq!(req.path, "/v1/connections/conn_123");
        assert_eq!(req.body, json!({ "action": "pause" }));
        (200, json!({ "id": "conn_123", "state": "paused" }))
    }));
    let reply = session::request_keyed(
        &format!("{base}/v1/connections/conn_123"),
        "PATCH",
        Some("tok"),
        Some(&json!({ "action": "pause" })),
        "idem-1",
    )
    .expect("PATCH should succeed");
    assert_eq!(reply.status, 200);
    let logged = seen.lock().unwrap();
    assert_eq!(logged.len(), 1);
    assert_eq!(logged[0].method, "PATCH");
    assert_eq!(logged[0].idempotency_key.as_deref(), Some("idem-1"));
}

#[test]
fn credentials_github_pool_routes_allowlist() {
    let id = "crd_aaaaaaaaaaaaaaaaaaaaaaaaaa";
    for (m, p) in [
        ("GET", "/v1/credentials/github/accounts".to_string()),
        (
            "PUT",
            format!("/v1/credentials/github/accounts/{id}/default"),
        ),
        ("DELETE", format!("/v1/credentials/github/accounts/{id}")),
        ("GET", "/v1/credentials/workspaces/123/github".to_string()),
        ("PUT", "/v1/credentials/workspaces/123/github".to_string()),
    ] {
        assert!(allowed(m, &p), "{m} {p}");
        assert_eq!(session::capability_of(&p), "credentials", "{p}");
    }
    for (m, p) in [
        ("POST", "/v1/credentials/github/accounts".to_string()),
        ("GET", format!("/v1/credentials/github/accounts/{id}")),
        (
            "POST",
            format!("/v1/credentials/github/accounts/{id}/default"),
        ),
        (
            "DELETE",
            "/v1/credentials/workspaces/123/github".to_string(),
        ),
        ("PUT", "/v1/credentials/workspaces/../github".to_string()),
        ("POST", "/v1/credentials/machine/github/token".to_string()),
        ("GET", format!("/v1/credentials/github/accounts/{id}/token")),
    ] {
        assert!(!allowed(m, &p), "{m} {p}");
    }
}

#[test]
fn credentials_provider_routes_capability_and_allowlist() {
    for path in [
        "/v1/credentials/providers",
        "/v1/credentials/providers/cloudflare/connections",
        "/v1/credentials/providers/cloudflare/connections/me",
        "/v1/credentials/oauth/complete",
    ] {
        assert_eq!(session::capability_of(path), "credentials", "{path}");
    }

    for (m, p) in [
        ("GET", "/v1/credentials/providers"),
        ("POST", "/v1/credentials/providers/cloudflare/connections"),
        (
            "DELETE",
            "/v1/credentials/providers/cloudflare/connections/me",
        ),
        ("POST", "/v1/credentials/oauth/complete"),
    ] {
        assert!(allowed(m, p), "{m} {p}");
    }

    for (m, p) in [
        // Nunca emitir tokens ni abrir administración o rutas genéricas.
        ("POST", "/v1/credentials/providers/cloudflare/token"),
        ("GET", "/v1/credentials/providers/cloudflare/token"),
        ("GET", "/v1/credentials/admin/providers"),
        ("GET", "/v1/credentials/admin/providers/cloudflare"),
        ("PUT", "/v1/credentials/admin/providers/cloudflare"),
        (
            "POST",
            "/v1/credentials/admin/providers/cloudflare/connections",
        ),
        (
            "DELETE",
            "/v1/credentials/admin/providers/cloudflare/connections/organization",
        ),
        ("GET", "/v1/credentials"),
        ("GET", "/v1/credentials/anything"),
        // Métodos equivocados.
        ("DELETE", "/v1/credentials/providers"),
        ("POST", "/v1/credentials/providers"),
        ("GET", "/v1/credentials/providers/cloudflare/connections"),
        ("DELETE", "/v1/credentials/providers/cloudflare/connections"),
        (
            "POST",
            "/v1/credentials/providers/cloudflare/connections/me",
        ),
        ("GET", "/v1/credentials/providers/cloudflare/connections/me"),
        ("GET", "/v1/credentials/oauth/complete"),
        ("DELETE", "/v1/credentials/oauth/complete"),
        // Segmentos extra, vacíos o query.
        ("GET", "/v1/credentials/providers/cloudflare"),
        ("GET", "/v1/credentials/providers?cursor=a"),
        (
            "POST",
            "/v1/credentials/providers/cloudflare/connections/extra",
        ),
        (
            "DELETE",
            "/v1/credentials/providers/cloudflare/connections/me/extra",
        ),
        ("POST", "/v1/credentials/oauth/complete/extra"),
        ("POST", "/v1/credentials/providers//connections"),
        ("DELETE", "/v1/credentials/providers//connections/me"),
        // Path traversal y codificación.
        ("POST", "/v1/credentials/providers/../connections"),
        ("DELETE", "/v1/credentials/providers/../connections/me"),
        ("POST", "/v1/credentials/providers/a%2fb/connections"),
        (
            "DELETE",
            "/v1/credentials/providers/..%2Fadmin/connections/me",
        ),
        ("GET", "/v1/credentials/providers/../admin/providers"),
    ] {
        assert!(!allowed(m, p), "{m} {p}");
    }

    assert!(!allowed(
        "POST",
        &format!("/v1/credentials/providers/{}/connections", "a".repeat(129))
    ));
}

#[test]
fn plugin_proxy_allowlist_capabilities_and_traversal_guards() {
    use super::plugin_proxy::{
        allowed_plugin_proxy, capability_of_plugin_proxy, is_plugin_proxy_path,
    };

    assert_eq!(
        capability_of_plugin_proxy("/v1/messaging"),
        Some("messaging")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/messaging/conversations"),
        Some("messaging")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/messaging?limit=10"),
        Some("messaging")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/agents/definitions"),
        Some("agents")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/inventory/items"),
        Some("inventory")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/connectors/catalog"),
        Some("connectors")
    );
    assert_eq!(
        capability_of_plugin_proxy("/v1/extensions/resolved"),
        Some("connectors")
    );
    assert_eq!(
        capability_of_plugin_proxy(
            "/v1/extensions/ai.danil.google-calendar/connections/google_account"
        ),
        Some("connectors")
    );
    assert_eq!(capability_of_plugin_proxy("/v1/messaging2"), None);
    assert_eq!(capability_of_plugin_proxy("/v1/connections"), None);
    assert_eq!(
        session::capability_of("/v1/messaging/channels"),
        "messaging"
    );
    assert_eq!(session::capability_of("/v1/agents/definitions"), "agents");
    assert_eq!(session::capability_of("/v1/inventory/items"), "inventory");
    assert_eq!(
        session::capability_of("/v1/connectors/catalog"),
        "connectors"
    );

    for method in ["GET", "POST", "PUT", "PATCH", "DELETE"] {
        for path in [
            "/v1/messaging",
            "/v1/messaging/conversations?limit=20&status=open,snoozed&since=2026-12-01T10:00:00Z",
            "/v1/Messaging/channels",
            "/v1/agents",
            "/v1/agents/definitions",
            "/v1/inventory",
            "/v1/inventory/items?q=llanta+205%20r16",
            "/v1/connectors/catalog",
            "/v1/connectors/custom/550e8400-e29b-41d4-a716-446655440000/operations/consultar",
            "/v1/connectors/installations/550e8400-e29b-41d4-a716-446655440000/grants",
            "/v1/extensions/resolved?surface=session",
            "/v1/extensions/ai.danil.inventory/token",
            "/v1/extensions/ai.danil.inventory/tools/inventory_items_search:invoke",
            // Conexiones de cuenta de un plugin (connectors-v1): leer, conectar (POST) y desconectar
            // (DELETE) pasan por el Hub, así Desk no necesita rutas de `credentials` por proveedor.
            "/v1/extensions/ai.danil.google-calendar/connections",
            "/v1/extensions/ai.danil.google-calendar/connections/google_account",
            "/v1/extensions/ai.danil.google-calendar/installation/agent-connection",
        ] {
            assert!(allowed(method, path), "should allow {method} {path}");
            assert!(allowed_plugin_proxy(method, path), "proxy {method} {path}");
            assert!(is_plugin_proxy_path(path), "is_plugin_proxy_path {path}");
        }
    }

    for bad_method in ["HEAD", "OPTIONS", "CONNECT", "TRACE", "get"] {
        assert!(!allowed_plugin_proxy(bad_method, "/v1/messaging/channels"));
    }

    // La campana es una sola lectura exacta, con el workspace de quien mira.
    assert_eq!(
        session::capability_of("/v1/notifications"),
        "notifications"
    );
    assert!(allowed("GET", "/v1/notifications"));
    assert!(is_plugin_proxy_path("/v1/notifications"));
    for (method, path) in [
        ("POST", "/v1/notifications"),
        ("DELETE", "/v1/notifications"),
        ("GET", "/v1/notifications/"),
        ("GET", "/v1/notifications?limit=1"),
        ("GET", "/v1/notifications/internal"),
        ("GET", "/v1/Notifications"),
        ("GET", "/v1/notifications2"),
    ] {
        assert!(!allowed(method, path), "{method} {path}");
    }

    for blocked in [
        "/v1/messaging/events",
        "/v1/messaging/EVENTS",
        "/v1/messaging/events?channel_id=ch_1",
        "/v1/messaging/events/stream",
        "/v1/messaging/%65vents",
        "/v1/messaging/widget",
        "/v1/messaging/Widget/config",
        "/v1/messaging/internal/health",
        "/v1/extensions/internal/installed",
        "/v1/extensions/admin/settings",
        "/v1/messaging/admin/channels",
        "/v1/messaging/operator/queues",
        "/v1/messaging/%61dmin/channels",
        "/v1/agents/internal",
        "/v1/agents/agt_1/Admin",
        "/v1/agents/agt_1/OPERATOR/run",
        "/v1/inventory/internal/sync",
        "/v1/inventory/admin",
        "/v1/inventory/item/operator",
        "/v1/connectors",
        "/v1/connectors/admin",
        "/v1/connectors/Admin/secrets",
        "/v1/connectors/internal/events",
        "/v1/connectors/operator/health",
        "/v1/connectors/catalog/admin",
        "/v1/connectors/custom/id/internal",
        "/v1/connectors/installations/id/operator",
        "/v1/connectors/billing",
        "/v1/connectors/catalogx",
        // Traversal & percent-encoding bypasses
        "/v1/messaging/..",
        "/v1/messaging/.",
        "/v1/messaging/../identity/me",
        "/v1/messaging/%2e/channels",
        "/v1/messaging/%2e%2e/identity/me",
        "/v1/messaging/.%2e/identity/me",
        "/v1/messaging/%2E%2E%2fidentity/me",
        "/v1/messaging/a%2fb",
        "/v1/messaging/a%5cb",
        "/v1/messaging/%252e%252e",
        "/v1/messaging/a%00b",
        "/v1/messaging/a%0ab",
        "/v1/messaging/a%0db",
        "/v1/messaging/a%3fb",
        "/v1/messaging/a%23b",
        "/v1/messaging/a%2",
        "/v1/messaging/a%zz",
        // Bad raw chars & structure
        "/v1/messaging/channels#frag",
        "/v1/messaging/channels\\x",
        "/v1/messaging/channels with space",
        "/v1/messaging/channels\0",
        "/v1/messaging/channels\r\nX-Injected: 1",
        "/v1/messaging/channels\x7f",
        "/v1/messaging//channels",
        "/v1/messaging/channels/",
        // Bad queries
        "/v1/messaging/channels?",
        "/v1/messaging/channels?a=1#frag",
        "/v1/messaging/channels?a=1\\2",
        "/v1/messaging/channels?a=1?b=2",
        "/v1/messaging/channels?a=1 b=2",
        "/v1/messaging/channels?a=1%00",
        "/v1/messaging/channels?a=1%0a",
        "/v1/messaging/channels?a=1%0A",
        "/v1/messaging/channels?a=1%0d",
        "/v1/messaging/channels?a=1%0D",
        "/v1/messaging/channels?a=%2",
        "/v1/messaging/channels?a=%zz",
        "/v1/messaging/channels?a=1;b=2",
    ] {
        assert!(!allowed("GET", blocked), "must reject GET {blocked}");
        assert!(!is_plugin_proxy_path(blocked), "must reject path {blocked}");
    }

    // Length & segment count boundaries
    let seg128 = "a".repeat(128);
    let seg129 = "a".repeat(129);
    assert!(allowed("GET", &format!("/v1/messaging/{seg128}")));
    assert!(!allowed("GET", &format!("/v1/messaging/{seg129}")));

    let segs16 = format!("/v1/messaging{}", "/a".repeat(14));
    let segs17 = format!("/v1/messaging{}", "/a".repeat(15));
    assert!(allowed("GET", &segs16));
    assert!(!allowed("GET", &segs17));

    // Pathname <= 512 vs 513
    let path512 = format!(
        "/v1/messaging/{}/{}/{}/{}",
        "a".repeat(124),
        "b".repeat(124),
        "c".repeat(124),
        "d".repeat(123)
    );
    assert_eq!(path512.len(), 512);
    assert!(allowed("GET", &path512));
    assert!(!allowed("GET", &format!("{path512}x")));

    // Query <= 2048 vs 2049
    let q2048 = format!("q={}", "a".repeat(2046));
    assert_eq!(q2048.len(), 2048);
    assert!(allowed("GET", &format!("/v1/messaging/channels?{q2048}")));
    assert!(!allowed("GET", &format!("/v1/messaging/channels?{q2048}x")));
}

#[test]
fn validate_edge_fetch_enforces_plugin_proxy_context_workspace_body_and_size() {
    use super::validate_edge_fetch;

    // Context required and opaque_id for plugin proxy
    assert_eq!(
        validate_edge_fetch("GET", "/v1/messaging/channels", None, None, None, None).unwrap_err()
            ["detail"],
        "invalid_request"
    );
    assert_eq!(
        validate_edge_fetch(
            "GET",
            "/v1/messaging/channels",
            None,
            None,
            Some("bad/ctx"),
            None
        )
        .unwrap_err()["detail"],
        "invalid_request"
    );
    assert!(validate_edge_fetch(
        "GET",
        "/v1/messaging/channels",
        None,
        None,
        Some("ctx_1"),
        None
    )
    .is_ok());

    // workspace_id valid numeric only on plugin proxy routes
    assert!(validate_edge_fetch(
        "GET",
        "/v1/inventory/items",
        None,
        None,
        Some("ctx_1"),
        Some("42")
    )
    .is_ok());
    for bad_ws in ["", "0", "042", "ws_1", "12345678901234567890"] {
        assert_eq!(
            validate_edge_fetch(
                "GET",
                "/v1/inventory/items",
                None,
                None,
                Some("ctx_1"),
                Some(bad_ws)
            )
            .unwrap_err()["detail"],
            "invalid_request",
            "bad workspace_id {bad_ws}"
        );
    }
    for non_plugin in [
        "/v1/workspaces",
        "/v1/machines",
        "/v1/workspaces/42/uploads",
    ] {
        let method = if non_plugin.ends_with("uploads") {
            "POST"
        } else {
            "GET"
        };
        assert_eq!(
            validate_edge_fetch(method, non_plugin, None, None, Some("ctx_1"), Some("42"))
                .unwrap_err()["detail"],
            "invalid_request",
            "workspace_id forbidden on {non_plugin}"
        );
    }

    // Body rejected on GET and DELETE
    let sample_body = json!({"hello": "world"});
    for method in ["GET", "DELETE"] {
        assert_eq!(
            validate_edge_fetch(
                method,
                "/v1/messaging/channels/ch_1",
                Some(&sample_body),
                None,
                Some("ctx_1"),
                Some("42")
            )
            .unwrap_err()["detail"],
            "invalid_request",
            "body forbidden on {method}"
        );
    }

    // Request body > 4 MiB rejected with payload_too_large before network
    let oversized = json!({ "data": "x".repeat(4 * 1024 * 1024) });
    assert_eq!(
        validate_edge_fetch(
            "POST",
            "/v1/messaging/conversations/c_1/messages",
            Some(&oversized),
            Some("idem-1".into()),
            Some("ctx_1"),
            Some("42")
        )
        .unwrap_err()["detail"],
        "payload_too_large"
    );
}

#[test]
fn plugin_proxy_echo_workspace_204_and_response_size_limit() {
    let (base, seen) = serve(Arc::new(|r: &Req, _| match r.path.as_str() {
        "/v1/messaging/channels" => (
            200,
            json!({ "__echo": "ctx_1", "items": [{ "id": "ch_1" }] }),
        ),
        "/v1/messaging/no-echo-200" => (200, json!({ "items": [] })),
        "/v1/messaging/err-with-echo" => (
            422,
            json!({ "__echo": "ctx_1", "code": "invalid_channel", "title": "Bad channel" }),
        ),
        "/v1/messaging/err-no-echo" => (
            422,
            json!({ "code": "secret_other_org", "title": "Must be discarded" }),
        ),
        "/v1/messaging/err-wrong-echo" => (
            422,
            json!({ "__echo": "ctx_other", "code": "secret_other_org" }),
        ),
        "/v1/workspaces" => (
            403,
            json!({ "__echo": "ctx_1", "code": "organization_access_denied" }),
        ),
        "/v1/messaging/channels/ch_1" if r.method == "DELETE" => {
            (204, json!({ "__echo": "ctx_1" }))
        }
        "/v1/messaging/huge" => (
            200,
            json!({ "__echo": "ctx_1", "blob": "a".repeat(4 * 1024 * 1024 + 16) }),
        ),
        _ => (404, Value::Null),
    }));

    // 2xx with matching echo and X-Danil-Workspace header
    let ok = session::request_context_with_workspace(
        &format!("{base}/v1/messaging/channels"),
        "GET",
        Some("tok"),
        None,
        "k1",
        Some("ctx_1"),
        Some("42"),
    )
    .unwrap();
    assert_eq!(ok.status, 200);
    assert_eq!(ok.body["items"][0]["id"], "ch_1");
    assert_eq!(seen.lock().unwrap()[0].workspace.as_deref(), Some("42"));
    assert_eq!(seen.lock().unwrap()[0].context.as_deref(), Some("ctx_1"));

    // 2xx missing echo fails with 502 session_echo_mismatch
    let bad_echo = session::request_context_with_workspace(
        &format!("{base}/v1/messaging/no-echo-200"),
        "GET",
        Some("tok"),
        None,
        "k2",
        Some("ctx_1"),
        None,
    )
    .unwrap_err();
    assert_eq!(
        bad_echo,
        Fail::Refused {
            status: 502,
            code: "session_echo_mismatch".into()
        }
    );

    // Non-2xx on plugin proxy WITH matching echo preserves JSON error body
    let err_ok = session::request_context_with_workspace(
        &format!("{base}/v1/messaging/err-with-echo"),
        "GET",
        Some("tok"),
        None,
        "k3",
        Some("ctx_1"),
        Some("42"),
    )
    .unwrap();
    assert_eq!(err_ok.status, 422);
    assert_eq!(err_ok.body["code"], "invalid_channel");

    // Non-2xx on plugin proxy WITHOUT echo or with wrong echo discards body
    for path in ["/v1/messaging/err-no-echo", "/v1/messaging/err-wrong-echo"] {
        let discarded = session::request_context_with_workspace(
            &format!("{base}{path}"),
            "GET",
            Some("tok"),
            None,
            "k4",
            Some("ctx_1"),
            None,
        )
        .unwrap();
        assert_eq!(discarded.status, 422);
        assert_eq!(discarded.body, Value::Null, "{path} must discard body");
    }

    // Non-plugin route non-2xx STILL discards body even with matching echo
    let ws_err = session::request_context_with_workspace(
        &format!("{base}/v1/workspaces"),
        "GET",
        Some("tok"),
        None,
        "k5",
        Some("ctx_1"),
        None,
    )
    .unwrap();
    assert_eq!(ws_err.status, 403);
    assert_eq!(ws_err.body, Value::Null);

    // 204 No Content returns Value::Null
    let deleted = session::request_context_with_workspace(
        &format!("{base}/v1/messaging/channels/ch_1"),
        "DELETE",
        Some("tok"),
        None,
        "k6",
        Some("ctx_1"),
        Some("42"),
    )
    .unwrap();
    assert_eq!(deleted.status, 204);
    assert_eq!(deleted.body, Value::Null);

    // Response > 4 MiB fails explicitly with 502 response_too_large
    let huge = session::request_context_with_workspace(
        &format!("{base}/v1/messaging/huge"),
        "GET",
        Some("tok"),
        None,
        "k7",
        Some("ctx_1"),
        None,
    )
    .unwrap_err();
    assert_eq!(
        huge,
        Fail::Refused {
            status: 502,
            code: "response_too_large".into()
        }
    );
}

#[test]
fn engine_session_plugin_proxy_gate_rejects_old_engine_across_all_domains() {
    use super::engine_session::{self, Engine};
    use std::cell::RefCell;

    struct StubEngine {
        features: Value,
        calls: RefCell<Vec<(String, Value)>>,
    }

    impl Engine for StubEngine {
        fn features(&self) -> Value {
            self.features.clone()
        }
        fn call(&self, command: &str, args: Value) -> Result<Value, Value> {
            self.calls.borrow_mut().push((command.to_owned(), args));
            Ok(json!({ "status": 200, "body": { "ok": true } }))
        }
    }

    let old_engine = StubEngine {
        features: json!([engine_session::FEATURE]),
        calls: RefCell::new(vec![]),
    };
    for path in [
        "/v1/messaging/conversations",
        "/v1/agents/definitions",
        "/v1/inventory/items",
        "/v1/connectors/catalog",
    ] {
        let err = engine_session::fetch(
            &old_engine,
            "GET",
            path,
            None,
            "k1",
            Some("ctx_1"),
            Some("42"),
        )
        .unwrap_err();
        assert_eq!(err["detail"], "not_available_yet", "{path}");
    }
    assert!(old_engine.calls.borrow().is_empty());

    let new_engine = StubEngine {
        features: json!([
            engine_session::FEATURE,
            engine_session::PLUGIN_PROXY_FEATURE
        ]),
        calls: RefCell::new(vec![]),
    };
    let ok = engine_session::fetch(
        &new_engine,
        "GET",
        "/v1/messaging/conversations",
        None,
        "k1",
        Some("ctx_1"),
        Some("42"),
    )
    .unwrap();
    assert_eq!(ok["status"], 200);
    assert_eq!(new_engine.calls.borrow()[0].1["workspaceId"], "42");
    assert_eq!(new_engine.calls.borrow()[0].1["context"], "ctx_1");

    let ok_no_ws = engine_session::fetch(
        &new_engine,
        "GET",
        "/v1/agents/definitions",
        None,
        "k2",
        Some("ctx_1"),
        None,
    )
    .unwrap();
    assert_eq!(ok_no_ws["status"], 200);
    assert!(new_engine.calls.borrow()[1].1.get("workspaceId").is_none());
}

#[test]
fn plugin_sse_path_and_argument_validation() {
    use super::plugin_proxy::{messaging_events_path, valid_last_event_id};
    use super::{validate_sse_close, validate_sse_open};

    assert_eq!(messaging_events_path(None).unwrap(), "/v1/messaging/events");
    assert_eq!(
        messaging_events_path(Some("ch_abc-123")).unwrap(),
        "/v1/messaging/events?channel_id=ch_abc-123"
    );
    for bad_ch in ["", "ch/1", "ch?x=1", "ch&a=1", "../x", &"a".repeat(129)] {
        assert!(messaging_events_path(Some(bad_ch)).is_err(), "{bad_ch}");
    }

    assert!(valid_last_event_id("evt-123_abc:42"));
    assert!(valid_last_event_id(&"x".repeat(256)));
    for bad_id in [
        "",
        "bad\nid",
        "bad\rid",
        "bad\0id",
        "bad\x1fid",
        "bad\x7fid",
        "café",
        &"x".repeat(257),
    ] {
        assert!(!valid_last_event_id(bad_id), "{bad_id:?}");
    }

    assert!(validate_sse_open("ctx_1", Some("42"), Some("ch_1"), Some("evt_1")).is_ok());
    assert!(validate_sse_open("ctx_1", None, None, None).is_ok());
    assert_eq!(
        validate_sse_open("bad/ctx", None, None, None).unwrap_err()["detail"],
        "invalid_request"
    );
    assert_eq!(
        validate_sse_open("ctx_1", Some("0"), None, None).unwrap_err()["detail"],
        "invalid_request"
    );
    assert_eq!(
        validate_sse_open("ctx_1", Some("ws_1"), None, None).unwrap_err()["detail"],
        "invalid_request"
    );
    assert_eq!(
        validate_sse_open("ctx_1", None, Some("bad/ch"), None).unwrap_err()["detail"],
        "invalid_request"
    );
    assert_eq!(
        validate_sse_open("ctx_1", None, None, Some("bad\r\nheader")).unwrap_err()["detail"],
        "invalid_request"
    );

    assert!(validate_sse_close(None).is_ok());
    assert!(validate_sse_close(Some("sse_abc123")).is_ok());
    assert_eq!(
        validate_sse_close(Some("bad/sub")).unwrap_err()["detail"],
        "invalid_request"
    );
}

#[test]
fn desk_sse_persistent_401_and_403_stop_without_erasing_desk_family_and_reconnect_sends_last_event_id(
) {
    use super::sse::{DeskTokenSource, OpenRequest, SseConfig, SseManager};

    // Real Desk<MemoryVault> whose refresh endpoint returns a fresh token, while
    // the SSE endpoint returns persistent 401 -> family must stay intact in vault!
    let sse_calls = Arc::new(AtomicUsize::new(0));
    let sse_calls_srv = sse_calls.clone();
    let (base, _seen) = serve(Arc::new(move |r: &Req, _| match r.path.as_str() {
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/messaging/events" => {
            sse_calls_srv.fetch_add(1, Ordering::SeqCst);
            (401, json!({ "code": "unauthorized" }))
        }
        _ => (404, Value::Null),
    }));

    let vault = MemoryVault::default();
    vault.save(&Stored {
        refresh_token: "ref_1".into(),
        sid: "sid_1".into(),
    });
    let desk = Arc::new(Desk::new(base.clone(), vault, || {}));
    assert!(desk.has_session());

    let mgr = SseManager::new();
    let (tx, rx) = mpsc::channel();
    let cfg = SseConfig {
        connect_timeout: Duration::from_secs(2),
        response_timeout: Duration::from_secs(2),
        idle_read_timeout: Duration::from_secs(2),
        retry_base_ms: 20,
        retry_cap_ms: 80,
        ..Default::default()
    };

    let sub_id = mgr
        .open(
            OpenRequest {
                context: "ctx_1".into(),
                workspace_id: Some("42".into()),
                channel_id: None,
                last_event_id: None,
            },
            DeskTokenSource::new(base, desk.clone()),
            Arc::new(move |v| {
                let _ = tx.send(v);
            }),
            cfg.clone(),
        )
        .unwrap();

    let stopped = rx.recv_timeout(Duration::from_secs(3)).unwrap();
    assert_eq!(stopped["subscriptionId"], sub_id);
    assert_eq!(stopped["kind"], "stopped");
    assert_eq!(stopped["status"], 401);
    assert_eq!(sse_calls.load(Ordering::SeqCst), 2);
    assert!(
        desk.has_session(),
        "401 persistente en SSE no debe borrar la familia de Desk"
    );

    // Reconnect after EOF sends updated Last-Event-ID
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let sse_base = format!("http://{}", listener.local_addr().unwrap());
    let seen_last_ids = Arc::new(Mutex::new(Vec::<Option<String>>::new()));
    let seen_clone = seen_last_ids.clone();
    std::thread::spawn(move || {
        for i in 0..2 {
            let Ok((mut s, _)) = listener.accept() else {
                break;
            };
            let mut raw = Vec::new();
            let mut buf = [0u8; 2048];
            loop {
                let n = s.read(&mut buf).unwrap_or(0);
                if n == 0 {
                    break;
                }
                raw.extend_from_slice(&buf[..n]);
                if raw.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            let head = String::from_utf8_lossy(&raw);
            let last_id = head.lines().find_map(|line| {
                let (k, v) = line.split_once(':')?;
                k.trim()
                    .eq_ignore_ascii_case("last-event-id")
                    .then(|| v.trim().to_owned())
            });
            seen_clone.lock().unwrap().push(last_id);
            let body = if i == 0 {
                "id: evt_10\nevent: message.created\ndata: {\"n\":1}\n\n"
            } else {
                "id: evt_11\nevent: message.created\ndata: {\"n\":2}\n\n"
            };
            let _ = write!(
                s,
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Danil-Session-Applied: ctx_1\r\nConnection: close\r\n\r\n{body}"
            );
            if i == 1 {
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    });

    let (tx2, rx2) = mpsc::channel();
    let sub2 = mgr
        .open(
            OpenRequest {
                context: "ctx_1".into(),
                workspace_id: None,
                channel_id: None,
                last_event_id: None,
            },
            DeskTokenSource::new(sse_base, desk),
            Arc::new(move |v| {
                let _ = tx2.send(v);
            }),
            cfg,
        )
        .unwrap();
    let ev1 = rx2.recv_timeout(Duration::from_secs(3)).unwrap();
    let ev2 = rx2.recv_timeout(Duration::from_secs(3)).unwrap();
    mgr.close(Some(&sub2));
    assert_eq!(ev1["id"], "evt_10");
    assert_eq!(ev2["id"], "evt_11");
    assert_eq!(
        *seen_last_ids.lock().unwrap(),
        vec![None, Some("evt_10".into())]
    );
}

#[test]
fn machine_tunnel_routes_capability_and_allowlist() {
    for path in [
        "/v1/machines/m_1/tunnels",
        "/v1/machines/m_1/tunnels/tun_abc",
        "/v1/machines/m_1/tunnels/tun_abc/ticket",
    ] {
        assert_eq!(session::capability_of(path), "machines", "{path}");
    }

    for (m, p) in [
        ("POST", "/v1/machines/m_1/tunnels"),
        (
            "DELETE",
            "/v1/machines/m_1/tunnels/tun_ohvv3n7d6zkycttf7sqhiqcd3y",
        ),
        ("POST", "/v1/machines/m_1/tunnels/tun_abc/ticket"),
    ] {
        assert!(allowed(m, p), "{m} {p}");
    }

    for (m, p) in [
        // Métodos equivocados: no se listan ni se leen túneles por aquí.
        ("GET", "/v1/machines/m_1/tunnels"),
        ("DELETE", "/v1/machines/m_1/tunnels"),
        ("GET", "/v1/machines/m_1/tunnels/tun_abc"),
        ("POST", "/v1/machines/m_1/tunnels/tun_abc"),
        ("PATCH", "/v1/machines/m_1/tunnels/tun_abc"),
        ("GET", "/v1/machines/m_1/tunnels/tun_abc/ticket"),
        ("DELETE", "/v1/machines/m_1/tunnels/tun_abc/ticket"),
        // Ids que no son opacos ni rutas más largas.
        ("POST", "/v1/machines/../tunnels"),
        ("POST", "/v1/machines/m.1/tunnels"),
        ("DELETE", "/v1/machines/m_1/tunnels/tun%2F.."),
        ("DELETE", "/v1/machines/m_1/tunnels/"),
        ("POST", "/v1/machines/m_1/tunnels/tun_abc/ticket/extra"),
        ("POST", "/v1/machines/m_1/tunnels?x=1"),
        ("POST", "/v1/machines//tunnels"),
    ] {
        assert!(!allowed(m, p), "{m} {p}");
    }
}
