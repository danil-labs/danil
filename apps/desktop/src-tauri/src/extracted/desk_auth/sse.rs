//! Gestor del stream SSE en modo `Owner::Desk` (máximo 1 suscripción activa)
//! y parser SSE incremental acotado a 64 KiB por evento.

use super::plugin_proxy;
use super::session::{Desk, Fail, Live, Vault};
use serde_json::{json, Value};
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

pub(crate) const MAX_EVENT_BYTES: usize = 64 * 1024;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(30);
const IDLE_READ_TIMEOUT: Duration = Duration::from_secs(75);
const RETRY_BASE_MS: u64 = 1_000;
const RETRY_CAP_MS: u64 = 30_000;
const UNAVAILABLE_BASE_MS: u64 = 5_000;
const UNAVAILABLE_CAP_MS: u64 = 120_000;
const READ_BUF_SIZE: usize = 8 * 1024;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Fuente de tokens para una suscripción SSE en modo Desk.
pub(crate) trait TokenSource: Send + Sync + 'static {
    fn edge(&self) -> String;
    fn access(&self) -> Result<Live, Fail>;
    fn refresh(&self, generation: u64, rejected: &str) -> Result<Live, Fail>;
}

pub(crate) struct DeskTokenSource<V: Vault + 'static> {
    edge: String,
    desk: Arc<Desk<V>>,
}

impl<V: Vault + 'static> DeskTokenSource<V> {
    pub(crate) fn new(edge: String, desk: Arc<Desk<V>>) -> Self {
        Self { edge, desk }
    }
}

impl<V: Vault + 'static> TokenSource for DeskTokenSource<V> {
    fn edge(&self) -> String {
        self.edge.clone()
    }
    fn access(&self) -> Result<Live, Fail> {
        self.desk.access()
    }
    fn refresh(&self, generation: u64, rejected: &str) -> Result<Live, Fail> {
        self.desk.refresh_access(generation, rejected)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct OpenRequest {
    pub(crate) context: String,
    pub(crate) workspace_id: Option<String>,
    pub(crate) channel_id: Option<String>,
    pub(crate) last_event_id: Option<String>,
}

#[derive(Clone, Debug)]
pub(crate) struct SseConfig {
    pub(crate) connect_timeout: Duration,
    pub(crate) response_timeout: Duration,
    pub(crate) idle_read_timeout: Duration,
    pub(crate) retry_base_ms: u64,
    pub(crate) retry_cap_ms: u64,
    pub(crate) unavailable_base_ms: u64,
    pub(crate) unavailable_cap_ms: u64,
    pub(crate) max_event_bytes: usize,
}

impl Default for SseConfig {
    fn default() -> Self {
        Self {
            connect_timeout: CONNECT_TIMEOUT,
            response_timeout: RESPONSE_TIMEOUT,
            idle_read_timeout: IDLE_READ_TIMEOUT,
            retry_base_ms: RETRY_BASE_MS,
            retry_cap_ms: RETRY_CAP_MS,
            unavailable_base_ms: UNAVAILABLE_BASE_MS,
            unavailable_cap_ms: UNAVAILABLE_CAP_MS,
            max_event_bytes: MAX_EVENT_BYTES,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct ParsedEvent {
    pub(crate) id: Option<String>,
    pub(crate) event: String,
    pub(crate) data: Value,
    pub(crate) raw: String,
}

/// Parser SSE incremental con límite estricto por evento (`max_event_bytes`).
/// Un evento que rebasa el límite se descarta completo hasta la línea en blanco
/// que lo cierra sin corromper los eventos siguientes del mismo stream.
pub(crate) struct SseParser {
    max_event_bytes: usize,
    line_buf: Vec<u8>,
    line_has_bytes: bool,
    event_bytes: usize,
    oversized: bool,
    pending_cr: bool,
    id: Option<String>,
    event: Option<String>,
    data_lines: Vec<String>,
    saw_data: bool,
}

impl SseParser {
    pub(crate) fn new(max_event_bytes: usize) -> Self {
        Self {
            max_event_bytes,
            line_buf: Vec::new(),
            line_has_bytes: false,
            event_bytes: 0,
            oversized: false,
            pending_cr: false,
            id: None,
            event: None,
            data_lines: Vec::new(),
            saw_data: false,
        }
    }

    pub(crate) fn push(&mut self, chunk: &[u8]) -> Vec<ParsedEvent> {
        let mut out = Vec::new();
        for &b in chunk {
            if self.pending_cr {
                self.pending_cr = false;
                if b == b'\n' {
                    continue;
                }
            }
            if b == b'\r' {
                self.pending_cr = true;
                self.finish_line(&mut out);
            } else if b == b'\n' {
                self.finish_line(&mut out);
            } else {
                self.line_has_bytes = true;
                if self.oversized {
                    continue;
                }
                self.event_bytes = self.event_bytes.saturating_add(1);
                if self.event_bytes > self.max_event_bytes {
                    self.mark_oversized();
                } else {
                    self.line_buf.push(b);
                }
            }
        }
        out
    }

    fn mark_oversized(&mut self) {
        self.oversized = true;
        self.line_buf.clear();
        self.id = None;
        self.event = None;
        self.data_lines.clear();
        self.saw_data = false;
    }

    fn reset_block(&mut self) {
        self.line_buf.clear();
        self.line_has_bytes = false;
        self.event_bytes = 0;
        self.oversized = false;
        self.id = None;
        self.event = None;
        self.data_lines.clear();
        self.saw_data = false;
    }

    fn finish_line(&mut self, out: &mut Vec<ParsedEvent>) {
        if self.oversized {
            if !self.line_has_bytes {
                self.reset_block();
            } else {
                self.line_has_bytes = false;
            }
            return;
        }

        if !self.line_has_bytes {
            if self.saw_data {
                let raw = self.data_lines.join("\n");
                let data = serde_json::from_str::<Value>(&raw)
                    .unwrap_or_else(|_| Value::String(raw.clone()));
                let event = self
                    .event
                    .take()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "message".to_owned());
                let id = self.id.take();
                out.push(ParsedEvent {
                    id,
                    event,
                    data,
                    raw,
                });
            }
            self.reset_block();
            return;
        }

        self.line_has_bytes = false;
        let line = String::from_utf8_lossy(&self.line_buf).into_owned();
        self.line_buf.clear();

        if line.starts_with(':') {
            // Un keepalive aislado no debe acumular bytes hacia el tope del siguiente evento.
            if !self.saw_data && self.id.is_none() && self.event.is_none() {
                self.event_bytes = 0;
            }
            return;
        }

        let (field, raw_value) = match line.split_once(':') {
            Some((f, v)) => (f, v),
            None => (line.as_str(), ""),
        };
        let value = raw_value.strip_prefix(' ').unwrap_or(raw_value);

        match field {
            "id" => {
                if !value.contains('\0') {
                    self.id = Some(value.to_owned());
                }
            }
            "event" => {
                self.event = Some(value.to_owned());
            }
            "data" => {
                self.saw_data = true;
                self.data_lines.push(value.to_owned());
            }
            _ => {}
        }
    }
}

/// Backoff exponencial con jitter igual (`half + rand * half`, acotado por `cap_ms`).
pub(crate) fn retry_delay_ms(attempt: u32, base_ms: u64, cap_ms: u64, unit_random: f64) -> u64 {
    let shift = attempt.min(16);
    let mult = 1u64.checked_shl(shift).unwrap_or(u64::MAX);
    let step = base_ms.saturating_mul(mult).min(cap_ms);
    let half = step / 2;
    let clamped = unit_random.clamp(0.0, 1.0);
    let extra = ((step.saturating_sub(half)) as f64 * clamped).round() as u64;
    half.saturating_add(extra).min(cap_ms)
}

fn random_unit() -> f64 {
    let mut bytes = [0u8; 8];
    if getrandom::fill(&mut bytes).is_err() {
        return 0.5;
    }
    let val = u64::from_le_bytes(bytes) >> 11;
    (val as f64) / ((1u64 << 53) as f64)
}

struct CancelSignal {
    cancelled: AtomicBool,
    gate: Mutex<()>,
    wake: Condvar,
}

impl CancelSignal {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            gate: Mutex::new(()),
            wake: Condvar::new(),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        let _guard = lock(&self.gate);
        self.wake.notify_all();
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn wait_or_cancel(&self, duration: Duration) -> bool {
        if self.is_cancelled() {
            return true;
        }
        let guard = lock(&self.gate);
        if self.is_cancelled() {
            return true;
        }
        let _ = self.wake.wait_timeout(guard, duration);
        self.is_cancelled()
    }
}

struct ActiveSubscription {
    id: String,
    cancel: Arc<CancelSignal>,
}

/// Estado gestionado en Tauri: como máximo 1 suscripción SSE activa.
pub(crate) struct SseManager {
    active: Mutex<Option<ActiveSubscription>>,
}

impl SseManager {
    pub(crate) fn new() -> Self {
        Self {
            active: Mutex::new(None),
        }
    }

    pub(crate) fn open<T: TokenSource>(
        &self,
        req: OpenRequest,
        tokens: T,
        emit: Arc<dyn Fn(Value) + Send + Sync>,
        config: SseConfig,
    ) -> Result<String, Value> {
        let path = plugin_proxy::messaging_events_path(req.channel_id.as_deref())
            .map_err(|()| super::coded("invalid_request"))?;
        let random_suffix = super::pkce::random(18).ok_or_else(|| super::coded("unavailable"))?;
        let subscription_id = format!("sse_{random_suffix}");
        let cancel = Arc::new(CancelSignal::new());

        {
            let mut active = lock(&self.active);
            if let Some(previous) = active.replace(ActiveSubscription {
                id: subscription_id.clone(),
                cancel: cancel.clone(),
            }) {
                previous.cancel.cancel();
            }
        }

        let id_for_thread = subscription_id.clone();
        let spawned = std::thread::Builder::new()
            .name("desk-plugin-sse".into())
            .spawn(move || {
                run_stream(id_for_thread, path, req, tokens, emit, cancel, config);
            });
        if spawned.is_err() {
            let _ = self.close(Some(&subscription_id));
            return Err(super::coded("unavailable"));
        }

        Ok(subscription_id)
    }

    pub(crate) fn close(&self, subscription_id: Option<&str>) -> bool {
        let mut active = lock(&self.active);
        let should_close = match (subscription_id, active.as_ref()) {
            (None, Some(_)) => true,
            (Some(target), Some(current)) => current.id == target,
            (_, None) => false,
        };
        if !should_close {
            return false;
        }
        if let Some(prev) = active.take() {
            prev.cancel.cancel();
            return true;
        }
        false
    }

    pub(crate) fn cancel_all(&self) {
        let _ = self.close(None);
    }
}

fn sse_agent(config: &SseConfig) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(config.connect_timeout))
        .timeout_recv_response(Some(config.response_timeout))
        .timeout_recv_body(Some(config.idle_read_timeout))
        .http_status_as_error(false)
        .max_redirects(0)
        .build()
        .into()
}

fn emit_stopped(
    emit: &Arc<dyn Fn(Value) + Send + Sync>,
    cancel: &CancelSignal,
    subscription_id: &str,
    status: u16,
    code: Option<&str>,
) {
    if cancel.is_cancelled() {
        return;
    }
    let mut payload = json!({
        "subscriptionId": subscription_id,
        "kind": "stopped",
        "status": status,
    });
    if let Some(code) = code {
        payload["code"] = json!(code);
    }
    emit(payload);
}

fn run_stream<T: TokenSource>(
    subscription_id: String,
    path: String,
    req: OpenRequest,
    tokens: T,
    emit: Arc<dyn Fn(Value) + Send + Sync>,
    cancel: Arc<CancelSignal>,
    config: SseConfig,
) {
    let agent = sse_agent(&config);
    let url = format!("{}{path}", tokens.edge().trim_end_matches('/'));
    let mut last_event_id = req.last_event_id;
    let mut attempt: u32 = 0;
    let mut unavailable_attempt: u32 = 0;

    while !cancel.is_cancelled() {
        let mut live = match tokens.access() {
            Ok(live) => live,
            Err(Fail::NoSession) => {
                emit_stopped(&emit, &cancel, &subscription_id, 401, None);
                return;
            }
            Err(Fail::NotYet { .. }) => {
                attempt = 0;
                let ms = retry_delay_ms(
                    unavailable_attempt,
                    config.unavailable_base_ms,
                    config.unavailable_cap_ms,
                    random_unit(),
                );
                unavailable_attempt = unavailable_attempt.saturating_add(1);
                if cancel.wait_or_cancel(Duration::from_millis(ms)) {
                    return;
                }
                continue;
            }
            Err(_) => {
                let ms = retry_delay_ms(
                    attempt,
                    config.retry_base_ms,
                    config.retry_cap_ms,
                    random_unit(),
                );
                attempt = attempt.saturating_add(1);
                if cancel.wait_or_cancel(Duration::from_millis(ms)) {
                    return;
                }
                continue;
            }
        };

        let mut refreshed_for_401 = false;
        let wait_ms: u64 = loop {
            if cancel.is_cancelled() {
                return;
            }
            let mut request = agent
                .get(&url)
                .header("Authorization", &format!("Bearer {}", live.access_token))
                .header("Accept", "text/event-stream")
                .header("X-Danil-Session", &req.context);
            if let Some(ws) = req.workspace_id.as_deref() {
                request = request.header("X-Danil-Workspace", ws);
            }
            if let Some(last) = last_event_id.as_deref() {
                request = request.header("Last-Event-ID", last);
            }

            let mut response = match request.call() {
                Ok(resp) => resp,
                Err(_) => {
                    let ms = retry_delay_ms(
                        attempt,
                        config.retry_base_ms,
                        config.retry_cap_ms,
                        random_unit(),
                    );
                    attempt = attempt.saturating_add(1);
                    break ms;
                }
            };

            let status = response.status().as_u16();
            if status == 401 {
                if !refreshed_for_401 {
                    refreshed_for_401 = true;
                    match tokens.refresh(live.generation, &live.access_token) {
                        Ok(next) => {
                            live = next;
                            continue;
                        }
                        Err(Fail::NoSession) => {
                            emit_stopped(&emit, &cancel, &subscription_id, 401, None);
                            return;
                        }
                        Err(Fail::NotYet { .. }) => {
                            attempt = 0;
                            let ms = retry_delay_ms(
                                unavailable_attempt,
                                config.unavailable_base_ms,
                                config.unavailable_cap_ms,
                                random_unit(),
                            );
                            unavailable_attempt = unavailable_attempt.saturating_add(1);
                            break ms;
                        }
                        Err(_) => {
                            let ms = retry_delay_ms(
                                attempt,
                                config.retry_base_ms,
                                config.retry_cap_ms,
                                random_unit(),
                            );
                            attempt = attempt.saturating_add(1);
                            break ms;
                        }
                    }
                }
                emit_stopped(&emit, &cancel, &subscription_id, 401, None);
                return;
            }

            if status == 403 {
                emit_stopped(&emit, &cancel, &subscription_id, 403, None);
                return;
            }

            if status == 404 || status == 501 {
                attempt = 0;
                let ms = retry_delay_ms(
                    unavailable_attempt,
                    config.unavailable_base_ms,
                    config.unavailable_cap_ms,
                    random_unit(),
                );
                unavailable_attempt = unavailable_attempt.saturating_add(1);
                break ms;
            }

            if !(200..300).contains(&status) {
                let ms = retry_delay_ms(
                    attempt,
                    config.retry_base_ms,
                    config.retry_cap_ms,
                    random_unit(),
                );
                attempt = attempt.saturating_add(1);
                break ms;
            }

            let echo_matches = response
                .headers()
                .get("X-Danil-Session-Applied")
                .and_then(|v| v.to_str().ok())
                == Some(req.context.as_str());
            if !echo_matches {
                emit_stopped(
                    &emit,
                    &cancel,
                    &subscription_id,
                    502,
                    Some("session_echo_mismatch"),
                );
                return;
            }

            unavailable_attempt = 0;
            let mut parser = SseParser::new(config.max_event_bytes);
            let mut reader = response.body_mut().as_reader();
            let mut buf = [0u8; READ_BUF_SIZE];
            while !cancel.is_cancelled() {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let events = parser.push(&buf[..n]);
                        if !events.is_empty() {
                            attempt = 0;
                        }
                        for ev in events {
                            if cancel.is_cancelled() {
                                return;
                            }
                            if let Some(ref id) = ev.id {
                                if plugin_proxy::valid_last_event_id(id) {
                                    last_event_id = Some(id.clone());
                                }
                            }
                            emit(json!({
                                "subscriptionId": subscription_id,
                                "kind": "event",
                                "id": ev.id,
                                "event": ev.event,
                                "data": ev.data,
                                "raw": ev.raw,
                            }));
                        }
                    }
                    Err(_) => break,
                }
            }
            if cancel.is_cancelled() {
                return;
            }
            let ms = retry_delay_ms(
                attempt,
                config.retry_base_ms,
                config.retry_cap_ms,
                random_unit(),
            );
            attempt = attempt.saturating_add(1);
            break ms;
        };

        if cancel.wait_or_cancel(Duration::from_millis(wait_ms)) {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc;

    fn fast_config() -> SseConfig {
        SseConfig {
            connect_timeout: Duration::from_secs(2),
            response_timeout: Duration::from_secs(2),
            idle_read_timeout: Duration::from_secs(2),
            retry_base_ms: 25,
            retry_cap_ms: 100,
            unavailable_base_ms: 40,
            unavailable_cap_ms: 160,
            max_event_bytes: MAX_EVENT_BYTES,
        }
    }

    struct StubTokens {
        edge: String,
        current: Mutex<String>,
        refreshes: Arc<AtomicUsize>,
        refresh_token_value: String,
    }

    impl StubTokens {
        fn new(edge: String, initial: &str, refreshed: &str) -> (Self, Arc<AtomicUsize>) {
            let refreshes = Arc::new(AtomicUsize::new(0));
            (
                Self {
                    edge,
                    current: Mutex::new(initial.to_owned()),
                    refreshes: refreshes.clone(),
                    refresh_token_value: refreshed.to_owned(),
                },
                refreshes,
            )
        }
    }

    impl TokenSource for StubTokens {
        fn edge(&self) -> String {
            self.edge.clone()
        }
        fn access(&self) -> Result<Live, Fail> {
            let token = self.current.lock().unwrap().clone();
            Ok(super::super::session::test_live(1, &token))
        }
        fn refresh(&self, _generation: u64, _rejected: &str) -> Result<Live, Fail> {
            self.refreshes.fetch_add(1, Ordering::SeqCst);
            let mut cur = self.current.lock().unwrap();
            *cur = self.refresh_token_value.clone();
            Ok(super::super::session::test_live(1, &cur))
        }
    }

    #[test]
    fn parser_handles_incremental_chunks_crlf_comments_and_non_json() {
        let mut parser = SseParser::new(MAX_EVENT_BYTES);
        let first =
            parser.push(b": keepalive\r\nid: 101\r\nevent: msg.created\r\ndata: {\"a\":1}\r");
        assert!(first.is_empty());
        let second = parser.push(
            b"\n\r\nid: 102\ndata: line1\ndata: line2\n\nevent: empty\n\ndata: plain-text\n\n",
        );
        assert_eq!(second.len(), 3);
        assert_eq!(
            second[0],
            ParsedEvent {
                id: Some("101".into()),
                event: "msg.created".into(),
                data: json!({"a": 1}),
                raw: "{\"a\":1}".into(),
            }
        );
        assert_eq!(
            second[1],
            ParsedEvent {
                id: Some("102".into()),
                event: "message".into(),
                data: Value::String("line1\nline2".into()),
                raw: "line1\nline2".into(),
            }
        );
        assert_eq!(
            second[2],
            ParsedEvent {
                id: None,
                event: "message".into(),
                data: Value::String("plain-text".into()),
                raw: "plain-text".into(),
            }
        );
    }

    #[test]
    fn parser_discards_oversized_event_without_breaking_stream() {
        let mut parser = SseParser::new(64);
        let mut stream = Vec::new();
        stream.extend_from_slice(b"id: ok-1\ndata: {\"ok\":1}\n\n");
        stream.extend_from_slice(b"id: big\ndata: ");
        stream.extend_from_slice(&[b'x'; 200]);
        stream.extend_from_slice(b"\n\nid: ok-2\nevent: after\ndata: {\"ok\":2}\n\n");

        let events = parser.push(&stream);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].id.as_deref(), Some("ok-1"));
        assert_eq!(events[0].data, json!({"ok": 1}));
        assert_eq!(events[1].id.as_deref(), Some("ok-2"));
        assert_eq!(events[1].event, "after");
        assert_eq!(events[1].data, json!({"ok": 2}));
    }

    #[test]
    fn retry_delay_equal_jitter_bounds() {
        assert_eq!(retry_delay_ms(0, 1_000, 30_000, 0.0), 500);
        assert_eq!(retry_delay_ms(0, 1_000, 30_000, 1.0), 1_000);
        assert_eq!(retry_delay_ms(1, 1_000, 30_000, 0.0), 1_000);
        assert_eq!(retry_delay_ms(1, 1_000, 30_000, 1.0), 2_000);
        assert_eq!(retry_delay_ms(10, 1_000, 30_000, 0.0), 15_000);
        assert_eq!(retry_delay_ms(10, 1_000, 30_000, 1.0), 30_000);
        assert_eq!(retry_delay_ms(0, 5_000, 120_000, 0.0), 2_500);
        assert_eq!(retry_delay_ms(10, 5_000, 120_000, 1.0), 120_000);
    }

    fn read_http_head(stream: &mut std::net::TcpStream) -> String {
        let mut raw = Vec::new();
        let mut buf = [0u8; 2048];
        loop {
            let n = stream.read(&mut buf).unwrap_or(0);
            if n == 0 {
                break;
            }
            raw.extend_from_slice(&buf[..n]);
            if raw.windows(4).any(|w| w == b"\r\n\r\n") {
                break;
            }
        }
        String::from_utf8_lossy(&raw).into_owned()
    }

    #[test]
    fn loopback_echo_mismatch_stops_with_502_before_emitting_events() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener.accept() {
                let _ = read_http_head(&mut s);
                let _ = write!(
                    s,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Danil-Session-Applied: ctx_other\r\nConnection: close\r\n\r\nid: 1\ndata: {{\"leak\":true}}\n\n"
                );
            }
        });

        let mgr = SseManager::new();
        let (tx, rx) = mpsc::channel();
        let (tokens, _) = StubTokens::new(base, "tok_1", "tok_2");
        let sub_id = mgr
            .open(
                OpenRequest {
                    context: "ctx_expected".into(),
                    workspace_id: Some("42".into()),
                    channel_id: Some("ch_1".into()),
                    last_event_id: Some("evt_0".into()),
                },
                tokens,
                Arc::new(move |v| {
                    let _ = tx.send(v);
                }),
                fast_config(),
            )
            .unwrap();

        let first = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(first["subscriptionId"], sub_id);
        assert_eq!(first["kind"], "stopped");
        assert_eq!(first["status"], 502);
        assert_eq!(first["code"], "session_echo_mismatch");
        assert!(rx.recv_timeout(Duration::from_millis(120)).is_err());
    }

    #[test]
    fn loopback_401_refreshes_once_and_persistent_401_or_403_stops() {
        // Case A: 401 -> refresh -> 200 with echo -> delivers event
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();
        std::thread::spawn(move || {
            for i in 0..2 {
                let Ok((mut s, _)) = listener.accept() else {
                    break;
                };
                let head = read_http_head(&mut s);
                req_log.lock().unwrap().push(head);
                if i == 0 {
                    let _ = write!(
                        s,
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                } else {
                    let _ = write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Danil-Session-Applied: ctx_1\r\nConnection: close\r\n\r\nid: 77\nevent: message.created\ndata: {{\"id\":\"m1\"}}\n\n"
                    );
                    std::thread::sleep(Duration::from_millis(200));
                }
            }
        });

        let mgr = SseManager::new();
        let (tx, rx) = mpsc::channel();
        let (tokens, refreshes) = StubTokens::new(base, "stale_tok", "fresh_tok");
        let sub_id = mgr
            .open(
                OpenRequest {
                    context: "ctx_1".into(),
                    workspace_id: Some("99".into()),
                    channel_id: Some("ch_7".into()),
                    last_event_id: Some("76".into()),
                },
                tokens,
                Arc::new(move |v| {
                    let _ = tx.send(v);
                }),
                fast_config(),
            )
            .unwrap();

        let ev = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        mgr.close(Some(&sub_id));
        assert_eq!(refreshes.load(Ordering::SeqCst), 1);
        assert_eq!(ev["subscriptionId"], sub_id);
        assert_eq!(ev["kind"], "event");
        assert_eq!(ev["id"], "77");
        assert_eq!(ev["event"], "message.created");
        assert_eq!(ev["data"], json!({"id": "m1"}));
        let heads = requests.lock().unwrap();
        assert_eq!(heads.len(), 2);
        let h0 = heads[0].to_ascii_lowercase();
        let h1 = heads[1].to_ascii_lowercase();
        assert!(h0.contains("authorization: bearer stale_tok"), "{h0}");
        assert!(h0.contains("x-danil-session: ctx_1"), "{h0}");
        assert!(h0.contains("x-danil-workspace: 99"), "{h0}");
        assert!(h0.contains("last-event-id: 76"), "{h0}");
        assert!(h1.contains("authorization: bearer fresh_tok"), "{h1}");

        // Case B: persistent 401 -> 1 refresh -> still 401 -> stopped 401
        let listener2 = TcpListener::bind("127.0.0.1:0").unwrap();
        let base2 = format!("http://{}", listener2.local_addr().unwrap());
        std::thread::spawn(move || {
            for _ in 0..2 {
                let Ok((mut s, _)) = listener2.accept() else {
                    break;
                };
                let _ = read_http_head(&mut s);
                let _ = write!(
                    s,
                    "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
            }
        });
        let (tx2, rx2) = mpsc::channel();
        let (tokens2, refreshes2) = StubTokens::new(base2, "t1", "t2");
        let sub2 = mgr
            .open(
                OpenRequest {
                    context: "ctx_1".into(),
                    workspace_id: None,
                    channel_id: None,
                    last_event_id: None,
                },
                tokens2,
                Arc::new(move |v| {
                    let _ = tx2.send(v);
                }),
                fast_config(),
            )
            .unwrap();
        let stopped401 = rx2.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(refreshes2.load(Ordering::SeqCst), 1);
        assert_eq!(stopped401["subscriptionId"], sub2);
        assert_eq!(stopped401["kind"], "stopped");
        assert_eq!(stopped401["status"], 401);

        // Case C: 403 -> stopped 403 immediately without refresh
        let listener3 = TcpListener::bind("127.0.0.1:0").unwrap();
        let base3 = format!("http://{}", listener3.local_addr().unwrap());
        std::thread::spawn(move || {
            if let Ok((mut s, _)) = listener3.accept() {
                let _ = read_http_head(&mut s);
                let _ = write!(
                    s,
                    "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
            }
        });
        let (tx3, rx3) = mpsc::channel();
        let (tokens3, refreshes3) = StubTokens::new(base3, "t1", "t2");
        let sub3 = mgr
            .open(
                OpenRequest {
                    context: "ctx_1".into(),
                    workspace_id: None,
                    channel_id: None,
                    last_event_id: None,
                },
                tokens3,
                Arc::new(move |v| {
                    let _ = tx3.send(v);
                }),
                fast_config(),
            )
            .unwrap();
        let stopped403 = rx3.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(refreshes3.load(Ordering::SeqCst), 0);
        assert_eq!(stopped403["subscriptionId"], sub3);
        assert_eq!(stopped403["kind"], "stopped");
        assert_eq!(stopped403["status"], 403);
    }

    #[test]
    fn manager_enforces_single_active_stream_and_replacement() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for i in 0..2 {
                let Ok((mut s, _)) = listener.accept() else {
                    break;
                };
                let _ = read_http_head(&mut s);
                if i == 0 {
                    // Stream 1 returns 503 so it enters backoff wait on Condvar
                    let _ = write!(
                        s,
                        "HTTP/1.1 503 Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                } else {
                    let _ = write!(
                        s,
                        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nX-Danil-Session-Applied: ctx_2\r\nConnection: close\r\n\r\nid: 2\ndata: {{\"stream\":2}}\n\n"
                    );
                    std::thread::sleep(Duration::from_millis(100));
                }
            }
        });

        let mgr = SseManager::new();
        let (tx1, _rx1) = mpsc::channel();
        let (tokens1, _) = StubTokens::new(base.clone(), "t1", "t1");
        let mut slow_retry = fast_config();
        slow_retry.retry_base_ms = 60_000;
        slow_retry.retry_cap_ms = 60_000;
        let sub1 = mgr
            .open(
                OpenRequest {
                    context: "ctx_1".into(),
                    workspace_id: None,
                    channel_id: None,
                    last_event_id: None,
                },
                tokens1,
                Arc::new(move |v| {
                    let _ = tx1.send(v);
                }),
                slow_retry,
            )
            .unwrap();

        std::thread::sleep(Duration::from_millis(50));

        let (tx2, rx2) = mpsc::channel();
        let (tokens2, _) = StubTokens::new(base, "t2", "t2");
        let sub2 = mgr
            .open(
                OpenRequest {
                    context: "ctx_2".into(),
                    workspace_id: None,
                    channel_id: None,
                    last_event_id: None,
                },
                tokens2,
                Arc::new(move |v| {
                    let _ = tx2.send(v);
                }),
                fast_config(),
            )
            .unwrap();

        assert_ne!(sub1, sub2);
        // Closing old id does not close stream 2
        assert!(!mgr.close(Some(&sub1)));
        let ev = rx2.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(ev["subscriptionId"], sub2);
        assert_eq!(ev["data"], json!({"stream": 2}));
        assert!(mgr.close(Some(&sub2)));
        assert!(!mgr.close(None));
    }
}
