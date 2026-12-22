//! Contrato RPC1 conservado de harness-app 96dba061, Apache-2.0.
//! El contrato no importa el motor ni la ventana.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const VERSION: u32 = 1;
pub const MAX_FRAME: u64 = 16 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub version: u32,
    pub token: String,
    pub workspace: Option<String>,
    pub folder: Option<String>,
    pub command: String,
    pub args: Value,
    pub request_id: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Error {
    pub code: String,
    pub message_key: String,
    pub detail: Value,
}

impl Error {
    pub fn new(code: &str) -> Self {
        Self {
            code: code.into(),
            message_key: format!("cli.error.{code}"),
            detail: Value::Null,
        }
    }
}
impl From<String> for Error {
    fn from(value: String) -> Self {
        Self {
            detail: Value::String(value),
            ..Self::new("operation_failed")
        }
    }
}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::new("io")
    }
}
impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        Self::new("invalid_request")
    }
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Response {
    pub version: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub request_id: String,
    pub result: Option<Value>,
    pub error: Option<Error>,
}
impl Response {
    pub fn new(id: String, result: Result<Value>) -> Self {
        let (result, error) = match result {
            Ok(v) => (Some(v), None),
            Err(e) => (None, Some(e)),
        };
        Self {
            version: VERSION,
            request_id: id,
            result,
            error,
        }
    }
}

pub const PRODUCT: &str = "plan-seldon-existing-runtime";
pub const MANIFEST: &str = include_str!("../commands.json");

/// Copias de los manifiestos de extensión del motor (`seldon-host`
/// `crates/engine-manifest/extensions/`): órdenes aditivas que no entran en la
/// huella. La ventana las despacha igual que las del contrato; con un motor que
/// no las conoce, la orden falla sola y esa función se apaga.
pub const EXTENSIONS: &[&str] = &[
    include_str!("../extensions/orchestrators.json"),
    include_str!("../extensions/engine_update_v1.json"),
    include_str!("../extensions/machine_usage_v1.json"),
    include_str!("../extensions/artifact_parts_v1.json"),
    include_str!("../extensions/task-lifecycle-v1.json"),
    include_str!("../extensions/attachment_documents_v1.json"),
    include_str!("../extensions/attachment_url_v1.json"),
    include_str!("../extensions/download_url_v1.json"),
    include_str!("../extensions/provider_handoff_v1.json"),
    include_str!("../extensions/tree_parts_v1.json"),
    include_str!("../extensions/session_model_v1.json"),
    include_str!("../extensions/light_state_v1.json"),
    include_str!("../extensions/light_state_machines_v1.json"),
    include_str!("../extensions/account_workspace_v1.json"),
    include_str!("../extensions/account_requests_v1.json"),
    include_str!("../extensions/account_transfer_v1.json"),
    include_str!("../extensions/free_router_platform_v1.json"),
    include_str!("../extensions/account_adoption_v1.json"),
    include_str!("../extensions/account_adoption_proof_v1.json"),
    include_str!("../extensions/chat_queue_v1.json"),
    include_str!("../extensions/person_session_v1.json"),
    include_str!("../extensions/person_session_messaging_sse_v1.json"),
    include_str!("../extensions/connected_machines_v1.json"),
    include_str!("../extensions/engine_adoption_v1.json"),
    include_str!("../extensions/account_rename_v1.json"),
    include_str!("../extensions/loopback_login_v1.json"),
    include_str!("../extensions/computer_use_control_v1.json"),
    include_str!("../extensions/computer_use_control_v2.json"),
    include_str!("../extensions/terminal_v1.json"),
    include_str!("../extensions/browser_v1.json"),
    include_str!("../extensions/local_extensions_v1.json"),
];

/// Las órdenes y eventos del contrato más los de las extensiones. La huella sigue siendo
/// solo de [`MANIFEST`].
pub fn full_manifest() -> serde_json::Value {
    let mut manifest: serde_json::Value =
        serde_json::from_str(MANIFEST).expect("frozen command manifest");
    for raw in EXTENSIONS {
        let ext: serde_json::Value = serde_json::from_str(raw).expect("extension manifest");
        let extra = ext["commands"].as_array().cloned().unwrap_or_default();
        if let Some(list) = manifest["commands"].as_array_mut() {
            for command in extra {
                if !list.iter().any(|c| c["name"] == command["name"]) {
                    list.push(command);
                }
            }
        }
        let extra_events = ext["events"].as_array().cloned().unwrap_or_default();
        if let Some(list) = manifest["events"].as_array_mut() {
            for event in extra_events {
                if !list.iter().any(|e| e == &event) {
                    list.push(event);
                }
            }
        }
    }
    manifest
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Endpoint {
    pub version: u32,
    pub product: String,
    pub runtime: String,
    pub pid: u32,
    pub executable: std::path::PathBuf,
    pub address: std::net::SocketAddr,
    pub contract: String,
    pub data_directory: std::path::PathBuf,
    pub token_file: std::path::PathBuf,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub version: u32,
    pub endpoint: std::path::PathBuf,
    pub credential: std::path::PathBuf,
    pub runtime: String,
    pub data_directory: std::path::PathBuf,
    pub contract: String,
    pub service_build: String,
    pub window_data: std::path::PathBuf,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct StreamEvent {
    pub seq: u64,
    pub payload: Value,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct StreamPage {
    pub stream_id: String,
    pub events: Vec<StreamEvent>,
    pub cursor: u64,
    pub gap: bool,
    pub completion: Option<Value>,
    pub done: bool,
}

/// Lo que el motor anuncia en `status.service_features` cuando habla el stream
/// empujado. Un motor sin esta marca cierra la conexión tras la primera respuesta.
pub const PUSH_STREAM_FEATURE: &str = "push_stream_v1";

/// Un marco que el motor manda sin petición por la conexión suscrita: trae
/// `push` y no `request_id`.
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Push {
    pub version: u32,
    pub push: String,
    pub subscription: String,
    #[serde(default)]
    pub events: Vec<Value>,
    #[serde(default)]
    pub cursor: Option<u64>,
    #[serde(default)]
    pub latest: Option<u64>,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub detail: Value,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_manifest_includes_computer_use_control_v1_and_v2() {
        let manifest = full_manifest();
        let commands = manifest["commands"].as_array().expect("commands array");
        for expected in [
            "cua_status",
            "cua_stop",
            "cua_get_policy",
            "cua_set_policy",
            "cua_set_task_enabled",
            "cua_check_readiness",
        ] {
            assert!(
                commands.iter().any(|c| c["name"] == expected),
                "missing vendored command {expected}"
            );
        }
        let events = manifest["events"].as_array().expect("events array");
        assert!(
            events.iter().any(|e| e == "cua_state_changed"),
            "missing vendored event cua_state_changed"
        );
    }

    #[test]
    fn full_manifest_includes_terminal_v1_and_browser_v1() {
        let manifest = full_manifest();
        let commands = manifest["commands"].as_array().expect("commands array");
        for expected in [
            "terminal_list",
            "terminal_open",
            "terminal_write",
            "terminal_resize",
            "terminal_close",
            "browser_status",
            "browser_open",
            "browser_navigate",
            "browser_input",
            "browser_resize",
            "browser_close",
            "browser_take_control",
            "browser_release_control",
            "browser_stop_agent",
            "browser_approve_domain",
            "browser_deny_domain",
            "browser_viewer",
        ] {
            assert!(
                commands.iter().any(|c| c["name"] == expected),
                "missing vendored command {expected}"
            );
        }
        let events = manifest["events"].as_array().expect("events array");
        for expected in ["terminal", "browser"] {
            assert!(
                events.iter().any(|e| e == expected),
                "missing vendored event {expected}"
            );
        }
    }

    #[test]
    fn full_manifest_includes_local_extensions_v1() {
        let manifest = full_manifest();
        let commands = manifest["commands"].as_array().expect("commands array");
        for expected in [
            "local_extension_list",
            "local_extension_install",
            "local_extension_uninstall",
            "local_extension_sync",
        ] {
            assert!(
                commands.iter().any(|c| c["name"] == expected),
                "missing vendored command {expected}"
            );
        }
    }
}
