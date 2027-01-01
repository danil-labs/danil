import { CONTRACT_STATUS_CODES } from "./registry.ts";
import {
  CONTRACT_STATUS_ACTIONS,
  STATUS_CLASSES,
  type AutoRetry,
  type StatusAction,
  type StatusClass,
  type StatusEntry,
} from "./types.ts";

const CLASS_SET = /*#__PURE__*/ new Set<string>(STATUS_CLASSES);

export function isStatusClass(value: unknown): value is StatusClass {
  return typeof value === "string" && CLASS_SET.has(value);
}

/** Frase genérica por clase cuando llega un código nuevo que aún no está en el catálogo local. */
export const CLASS_FALLBACK_MESSAGE_KEY: Readonly<Record<StatusClass, string>> = {
  error: "common.failure.generic",
  transient: "common.status.transient",
  quota_limit: "common.status.quota_limit",
  action_required: "common.status.action_required",
  info: "common.status.info",
};

const ACTION_ALIASES: Readonly<Record<string, StatusAction>> = /*#__PURE__*/ (() => {
  const map: Record<string, StatusAction> = {
    settings: "settings",
    // Alias internos/heredados hacia los 16 nombres canónicos del registro.
    billing: "manage_plan",
    other_account: "switch_account",
    reconnect: "reauth",
    switch_org: "select_org",
    reload_page: "reload",
    update: "update_engine",
  };
  for (const a of CONTRACT_STATUS_ACTIONS) map[a] = a;
  return map;
})();

export function normalizeStatusAction(action: unknown): StatusAction | undefined {
  if (typeof action !== "string") return undefined;
  return ACTION_ALIASES[action.trim()];
}

type ContractPresentation = {
  readonly messageKey: string;
  /** Solo aplica cuando el registro no declara `action`. */
  readonly fallbackAction?: StatusAction;
  readonly autoRetry?: AutoRetry;
  readonly refused?: boolean;
  readonly reachable?: boolean;
};

/** Presentación por código del contrato (`status_class`, `action` y `retryable` salen del registro). */
const CONTRACT_PRESENTATION: Readonly<Record<string, ContractPresentation>> = {
  // Turno e inferencia
  sin_cupo: { messageKey: "chat.failure.sin_cupo" },
  sin_espacio: { messageKey: "chat.failure.sin_espacio" },
  max_tokens: { messageKey: "chat.failure.max_tokens" },
  max_turn_requests: { messageKey: "chat.failure.max_turn_requests" },
  sin_saldo: { messageKey: "chat.failure.sin_saldo" },
  insufficient_credits: { messageKey: "chat.failure.sin_saldo" },
  insufficient_funds: { messageKey: "chat.failure.sin_saldo" },
  insufficient_funds_for_request: { messageKey: "chat.failure.insufficient_funds_for_request" },
  inference_not_admitted: { messageKey: "chat.failure.sin_saldo" },
  tope_de_gasto: { messageKey: "chat.failure.tope_de_gasto" },
  credencial: { messageKey: "chat.failure.credencial" },
  proveedor_caido: { messageKey: "chat.failure.proveedor_caido" },
  sin_red: { messageKey: "chat.failure.sin_red" },
  contexto_lleno: { messageKey: "chat.failure.contexto_lleno" },
  modelo_no_existe: { messageKey: "chat.failure.modelo_no_existe" },
  politica: { messageKey: "chat.failure.politica" },
  memoria_perdida: { messageKey: "chat.failure.memoria_perdida" },
  free_router_stopped: { messageKey: "chat.failure.free_router_stopped" },
  free_router_mcp_credentials: { messageKey: "chat.failure.free_router_mcp_credentials", fallbackAction: "settings" },
  free_router_model_only: { messageKey: "chat.failure.free_router_model_only" },
  local_models_removed: { messageKey: "chat.failure.local_models_removed" },
  free_router_consent_required: { messageKey: "chat.failure.free_router_consent_required" },
  free_router_model_unavailable: { messageKey: "chat.failure.free_router_model_unavailable" },
  opencode_policy_unavailable: { messageKey: "chat.failure.opencode_policy_unavailable" },
  opencode_paid_model_unverified: { messageKey: "chat.failure.opencode_paid_model_unverified" },
  interrupted: { messageKey: "chat.failure.interrupted" },
  request_cancelled: { messageKey: "chat.failure.interrupted" },
  desconocido: { messageKey: "common.failure.generic" },

  // Flota, relay y máquinas
  machine_starting: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  operation_in_progress: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  vm_starting: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  vm_running: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  vm_busy: { messageKey: "web.machines.starting", autoRetry: "backoff", reachable: false, refused: true },
  volume_fenced: { messageKey: "web.machines.storage_busy", autoRetry: "backoff", reachable: false, refused: true },
  volume_parked: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  moving: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  machine_busy: { messageKey: "web.machines.starting", autoRetry: "backoff", reachable: false, refused: true },
  engine_starting: { messageKey: "web.machines.starting", autoRetry: "until_online", reachable: false, refused: true },
  storage_busy: { messageKey: "web.machines.storage_busy", autoRetry: "retry_after", reachable: false, refused: true },
  insufficient_capacity: { messageKey: "web.machines.no_capacity", autoRetry: "retry_after", reachable: false, refused: true },
  host_unavailable: { messageKey: "web.machines.lost_calm", autoRetry: "retry_after", reachable: false, refused: true },
  membership_unavailable: { messageKey: "web.machines.starting", autoRetry: "backoff", reachable: false, refused: true },
  offline_read_unavailable: { messageKey: "web.machines.lost_calm", autoRetry: "backoff", reachable: false },
  offline_read_timeout: { messageKey: "web.machines.lost_calm", autoRetry: "backoff", reachable: false },
  runs_on_unavailable: { messageKey: "web.machines.lost_calm", autoRetry: "backoff" },
  machine_stopped: { messageKey: "web.machines.stopped_wakes", reachable: false, refused: true },
  not_remotely_startable: { messageKey: "web.machines.off_action", reachable: false, refused: true },
  machine_unreachable: { messageKey: "web.machines.off_action", reachable: false, refused: true },
  machine_suspended: { messageKey: "web.machines.plan_blocked", reachable: false, refused: true },
  suspended: { messageKey: "web.machines.plan_blocked", reachable: false, refused: true },
  entitlement_revoked: { messageKey: "web.machines.plan_blocked", reachable: false, refused: true },
  entitlement_suspended: { messageKey: "web.machines.plan_blocked", reachable: false, refused: true },
  license_required: { messageKey: "web.machines.license_required", refused: true },
  queue_full: { messageKey: "web.machines.queue_full", autoRetry: "backoff", refused: true },
  payload_too_large: { messageKey: "web.machines.payload_too_large", refused: true },
  message_too_long: { messageKey: "web.machines.payload_too_large", refused: true },
  command_line_too_long: { messageKey: "web.machines.payload_too_large", refused: true },
  runs_on_denied: { messageKey: "web.machines.runs_on_denied", refused: true },
  machine_not_found: { messageKey: "web.machines.org_mismatch", fallbackAction: "select_org", refused: true },
  operation_not_found: { messageKey: "shell.service.failed" },
  workspace_mismatch: { messageKey: "web.machines.workspace_mismatch", refused: true },
  workspace_not_linked: { messageKey: "web.workspace_not_linked", refused: true },
  version_mismatch: { messageKey: "web.machines.outdated_action", refused: true },
  service_version: { messageKey: "web.machines.outdated_action", refused: true },
  machine_start_unavailable: { messageKey: "web.machines.start_failed_retry" },
  engine_start_failed: { messageKey: "web.machines.start_failed_retry" },
  start_timeout: { messageKey: "web.machines.start_timeout" },
  stop_timeout: { messageKey: "web.machines.start_timeout" },
  storage_not_ready: { messageKey: "web.machines.start_failed_retry" },
  storage_unavailable: { messageKey: "web.machines.start_failed_retry" },
  machine_timeout: { messageKey: "web.machines.timeout", reachable: false },
  machine_lost: { messageKey: "web.machines.lost", reachable: false },
  app_unavailable: { messageKey: "shell.service.engine_down", autoRetry: "backoff", reachable: false },

  // Cierres WebSocket del relay
  ws_close_4001: { messageKey: "common.status.ws_replaced" },
  ws_close_4002: { messageKey: "web.machines.lost_calm", autoRetry: "backoff", reachable: false },
  ws_close_4003: { messageKey: "web.revoked", fallbackAction: "reauth" },
  ws_close_4005: { messageKey: "web.machines.lost_calm", autoRetry: "retry_after" },
  ws_close_1013: { messageKey: "web.machines.lost_calm", autoRetry: "backoff" },

  // Servicio local, RPC1 y motor
  service_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  task_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  task_family_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  history_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  engine_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  tree_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  client_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  resync_required: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  memory_busy: { messageKey: "shell.service.busy", autoRetry: "backoff" },
  io: { messageKey: "shell.service.unreachable", reachable: false },
  connection_lost: { messageKey: "shell.service.unreachable", autoRetry: "backoff", reachable: false },
  pending_timeout: { messageKey: "shell.service.unreachable" },
  command: { messageKey: "shell.service.command", refused: true },
  command_not_allowed: { messageKey: "shell.service.command", refused: true },
  unsupported: { messageKey: "shell.service.command", refused: true },
  response_too_large: { messageKey: "shell.service.too_large" },
  request_body_too_large: { messageKey: "shell.service.too_large" },
  upstream_response_too_large: { messageKey: "shell.service.too_large" },
  command_failed: { messageKey: "shell.service.failed" },
  operation_failed: { messageKey: "shell.service.failed" },
  revoked: { messageKey: "web.revoked" },
  client_revoked: { messageKey: "web.revoked" },
  invalid_token: { messageKey: "web.revoked" },
  invalid_relay_ticket: { messageKey: "web.revoked" },
  invalid_boot_token: { messageKey: "web.revoked", fallbackAction: "reauth" },
  generation_revoked: { messageKey: "web.revoked", fallbackAction: "reauth" },
  authentication_failed: { messageKey: "web.revoked" },
  keychain_no_session: { messageKey: "web.revoked" },
  disk_full: { messageKey: "shell.machines.storage.full", refused: true },
  memory_conflict: { messageKey: "common.status.memory_conflict", fallbackAction: "retry" },
  acceptance_unknown: { messageKey: "chat.error.service_unavailable" },
  outcome_unknown: { messageKey: "chat.error.service_unavailable" },
  handler_snapshot_unstable: { messageKey: "cli.error.handler_snapshot_unstable", autoRetry: "backoff" },
  handler_definition_modified: { messageKey: "cli.error.handler_definition_modified", fallbackAction: "settings", refused: true },
  handler_unavailable: { messageKey: "cli.error.handler_unavailable", refused: true },
  handler_limit_unenforceable: { messageKey: "cli.error.handler_limit_unenforceable", fallbackAction: "pick_model", refused: true },
  handler_mcp_server_unreachable: { messageKey: "cli.error.handler_mcp_server_unreachable" },

  // Borde `/v1/*`, organizaciones y cobro
  workos_sync_stale: { messageKey: "web.platform.unavailable", autoRetry: "retry_after" },
  authorization_stale: { messageKey: "web.platform.unavailable", autoRetry: "retry_after" },
  authorization_unavailable: { messageKey: "web.platform.unavailable", autoRetry: "retry_after" },
  rate_limited: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  create_rate_limited: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  workspace_rate_limited: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  operator_quota: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  producer_cap_exceeded: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  inference_provider_rate_limited: { messageKey: "web.billing_v2.error_rate_limited", autoRetry: "retry_after" },
  inference_uncertain: { messageKey: "common.status.inference_uncertain" },
  inference_retry_suppressed: { messageKey: "common.status.inference_uncertain" },
  invalid_session: { messageKey: "web.billing_v2.error_session" },
  session_expired: { messageKey: "web.billing_v2.error_session" },
  unauthorized: { messageKey: "web.billing_v2.error_session" },
  invalid_bootstrap_credential: { messageKey: "web.billing_v2.error_session" },
  danil_unauthorized: { messageKey: "web.billing_v2.error_session" },
  danil_auth_unavailable: { messageKey: "web.billing_v2.error_session" },
  radiant_session_required: { messageKey: "web.billing_v2.error_session" },
  no_danil_account: { messageKey: "web.computers.no_account" },
  organization_selection_required: { messageKey: "web.machines.org_mismatch" },
  organization_access_denied: { messageKey: "web.machines.org_mismatch" },
  organization_required: { messageKey: "web.machines.org_mismatch" },
  organization_not_linked: { messageKey: "web.machines.org_mismatch" },
  owner_not_authorized: { messageKey: "web.machines.org_mismatch", fallbackAction: "select_org" },
  not_a_member: { messageKey: "web.machines.org_mismatch", fallbackAction: "select_org" },
  workspace_selection_required: { messageKey: "web.billing_v2.error_org_not_ready" },
  workspace_forbidden: { messageKey: "web.machines.workspace_forbidden" },
  billing_unavailable: { messageKey: "web.billing_v2.error_unavailable" },
  idempotency_key_reused: { messageKey: "web.billing_v2.error_checkout_in_progress", fallbackAction: "reload" },
  idempotency_conflict: { messageKey: "web.billing_v2.error_checkout_in_progress", fallbackAction: "reload" },
  invalid_request: { messageKey: "web.billing_v2.error_invalid_request" },
  batch_invalid: { messageKey: "web.billing_v2.error_invalid_request" },
};

const mk = (
  clase: StatusClass,
  messageKey: string,
  extra: Omit<StatusEntry, "clase" | "messageKey" | "reportable"> = {},
): StatusEntry => ({ clase, messageKey, reportable: clase === "error", ...extra });

/** Códigos exclusivos del cliente (chasis, UI, cobro v2 y `cli.error.*` aún no publicados en el registro). */
export const CLIENT_ONLY_STATUS_CODES: Readonly<Record<string, StatusEntry>> = /*#__PURE__*/ (() => ({
  chunk_stale: mk("action_required", "common.failure.new_version", { action: "reload", autoRetry: "reload" }),
  nueva_version: mk("action_required", "common.failure.new_version", { action: "reload", autoRetry: "reload" }),
  cancelled: mk("info", "chat.failure.interrupted"),
  respuesta_cortada: mk("error", "chat.failure.respuesta_cortada", { action: "retry", retryable: true }),
  saldo_incompleto: mk("action_required", "chat.failure.saldo_incompleto", { action: "top_up", retryable: false }),
  stop_failed: mk("error", "common.failure.generic"),
  turn_unsaved: mk("error", "chat.turn.unsaved"),
  // El motor esperó su turno y lo rechazó antes de guardar nada: el mismo envío se puede repetir.
  executor_session_admission_busy: mk("transient", "shell.service.busy", { autoRetry: "backoff", refused: true, retryable: true }),
  unknown: mk("error", "common.failure.generic", { action: "retry", retryable: true }),
  machine_off: mk("info", "web.machines.stopped_wakes", { reachable: false, refused: true }),
  machine_asleep: mk("action_required", "web.machines.off_action", { action: "open_desktop", reachable: false, refused: true }),
  machine_outdated: mk("action_required", "web.machines.outdated_action", { action: "update_engine", refused: true }),
  plan_blocked: mk("action_required", "web.machines.plan_blocked", { action: "manage_plan", reachable: false, refused: true }),
  no_capacity: mk("transient", "web.machines.no_capacity", { autoRetry: "retry_after", retryable: true, reachable: false, refused: true }),
  unknown_machine: mk("action_required", "web.machines.org_mismatch", { action: "select_org", refused: true }),
  inactive_organization: mk("action_required", "web.machines.org_mismatch", { action: "select_org", refused: true }),
  workspace_missing: mk("action_required", "web.machines.missing_workspace", { action: "update_engine", refused: true }),
  start_failed: mk("error", "web.machines.start_failed_retry", { action: "retry", retryable: true }),
  cross_machine: mk("error", "shell.service.failed"),
  engine_missing: mk("action_required", "shell.service.engine_missing", { action: "update_engine" }),
  no_host: mk("action_required", "shell.service.no_host", { action: "reauth" }),
  service_managed: mk("info", "shell.service.managed"),
  service_restarted: mk("info", "chat.error.service_restarted"),
  service_unavailable_chat: mk("transient", "chat.error.service_unavailable", { autoRetry: "backoff", retryable: true }),
  mcp_values_over_relay: mk("action_required", "web.tools.paste_over_relay", { refused: true }),
  mcp_block_invalid: mk("action_required", "web.tools.paste_invalid", { refused: true }),
  service_keys_not_configured: mk("transient", "web.platform.unavailable", { autoRetry: "retry_after", retryable: true }),
  unauthenticated: mk("action_required", "web.billing_v2.error_session", { action: "reauth" }),
  payment_provider_unavailable: mk("transient", "web.billing_v2.error_unavailable", { autoRetry: "backoff", retryable: true }),
  promotion_code_unavailable: mk("transient", "web.billing_v2.error_promotion_unavailable", { autoRetry: "backoff", retryable: true }),
  organization_reservation_limit_reached: mk("action_required", "web.billing_v2.error_reservation_limit"),
  subscription_already_active: mk("action_required", "web.billing_v2.error_already_active", { action: "manage_plan" }),
  organization_has_agreement: mk("action_required", "web.billing_v2.error_agreement"),
  catalog_version_stale: mk("action_required", "web.billing_v2.error_catalog_stale", { action: "reload" }),
  plan_not_sellable: mk("action_required", "web.billing_v2.error_not_sellable"),
  variant_not_sellable: mk("action_required", "web.billing_v2.error_not_sellable"),
  plan_price_pending: mk("action_required", "web.billing_v2.error_not_sellable"),
  subscription_exists: mk("action_required", "web.billing_v2.error_already_active", { action: "manage_plan" }),
  payment_link_price_changed: mk("action_required", "web.billing_v2.error_link_price_changed"),
  checkout_disabled: mk("action_required", "web.billing_v2.error_checkout_disabled"),
  connection_not_offered: mk("action_required", "providers.error.connection_changed", { action: "reload", refused: true }),
  extension_connection_not_found: mk("action_required", "providers.error.connection_changed", { action: "reload", refused: true }),
  extension_not_found: mk("action_required", "web.platform.unavailable", { action: "reload", refused: true }),
  integrations_unavailable: mk("transient", "web.platform.unavailable", { autoRetry: "backoff", retryable: true }),
  idempotency_key_required: mk("error", "web.billing_v2.error_invalid_request"),
  invalid_return_to: mk("error", "web.billing_v2.error_invalid_request"),
  // `cli.error.*` locales que aún no están en `registry.json`
  handler_identity_mismatch: mk("action_required", "cli.error.handler_identity_mismatch", { action: "new_task", refused: true }),
  handler_quarantine_unreadable: mk("error", "cli.error.handler_quarantine_unreadable"),
  handler_identity_required: mk("action_required", "cli.error.handler_identity_required", { refused: true }),
  handler_no_delegate: mk("action_required", "cli.error.handler_no_delegate", { refused: true }),
  handler_policy_requires_restart: mk("action_required", "cli.error.handler_policy_requires_restart", { refused: true }),
  handler_memory_unavailable: mk("action_required", "cli.error.handler_memory_unavailable", { refused: true }),
  handler_dirty_not_approvable: mk("action_required", "cli.error.handler_dirty_not_approvable", { refused: true }),
  handler_request_unknown: mk("action_required", "cli.error.handler_request_unknown", { refused: true }),
  handler_mcp_server_unknown: mk("action_required", "cli.error.handler_mcp_server_unknown", { action: "settings", refused: true }),
  handler_mcp_access_not_distinguished: mk("action_required", "cli.error.handler_mcp_access_not_distinguished", { refused: true }),
  handler_not_approved: mk("action_required", "cli.error.handler_not_approved", { refused: true }),
  handler_mcp_hints_not_accepted: mk("action_required", "cli.error.handler_mcp_hints_not_accepted", { refused: true }),
  handler_request_duplicate: mk("action_required", "cli.error.handler_request_duplicate", { refused: true }),
  handler_inherited_policy_missing: mk("action_required", "cli.error.handler_inherited_policy_missing", { action: "new_task", refused: true }),
  handler_missing: mk("action_required", "cli.error.handler_missing", { refused: true }),
  peer_self: mk("action_required", "cli.error.peer_self", { refused: true }),
  peer_mismatch: mk("action_required", "cli.error.peer_mismatch", { refused: true }),
  peer_elsewhere: mk("action_required", "cli.error.peer_elsewhere", { refused: true }),
  pending_revision_required: mk("action_required", "cli.error.pending_revision_required", { action: "retry", refused: true }),
  pending_revision_conflict: mk("action_required", "cli.error.pending_revision_conflict", { action: "retry", refused: true }),
  pending_already_decided: mk("info", "cli.error.pending_already_decided"),
  pending_not_found: mk("info", "cli.error.pending_not_found"),
  pending_owner_lost: mk("error", "cli.error.pending_owner_lost"),
  pending_closed: mk("info", "cli.error.pending_closed"),
  model_required: mk("action_required", "cli.error.model_required", { action: "pick_model", refused: true }),
  // Guardado en la subtarea sin que el agente lo recibiera, o sin saberlo: reintentar lo duplicaría.
  "chat.subtask.saved": mk("action_required", "chat.subtask.saved", { retryable: false }),
  "chat.subtask.unknown": mk("action_required", "chat.subtask.unknown", { retryable: false }),
  "chat.resume.missing": mk("action_required", "chat.resume.missing", { action: "new_task", retryable: false, refused: true }),
  "chat.resume.home_changed": mk("action_required", "chat.resume.home_changed", { action: "new_task", retryable: false, refused: true }),
}))();

/**
 * Catálogo único `código → {clase, messageKey, action, retryable, autoRetry, reportable}`.
 * Para todo código publicado en `danil-contracts` (`platform/status-class-v1/registry.json`),
 * `clase`, `action` y `retryable` nacen del registro; el cliente solo añade `messageKey` y códigos propios.
 */
export const STATUS_CATALOG: Readonly<Record<string, StatusEntry>> = /*#__PURE__*/ (() => {
  const catalog: Record<string, StatusEntry> = { ...CLIENT_ONLY_STATUS_CODES };
  for (const [code, spec] of Object.entries(CONTRACT_STATUS_CODES)) {
    const pres = CONTRACT_PRESENTATION[code];
    const action = spec.action ?? pres?.fallbackAction;
    catalog[code] = {
      clase: spec.status_class,
      messageKey: pres?.messageKey ?? CLASS_FALLBACK_MESSAGE_KEY[spec.status_class],
      ...(action ? { action } : {}),
      ...(pres?.autoRetry ? { autoRetry: pres.autoRetry } : {}),
      retryable: spec.retryable,
      reportable: spec.status_class === "error",
      ...(pres?.refused !== undefined ? { refused: pres.refused } : {}),
      ...(pres?.reachable !== undefined ? { reachable: pres.reachable } : {}),
    };
  }
  return catalog;
})();
