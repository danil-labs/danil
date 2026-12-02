use super::*;

#[test]
fn free_router_routes_match_exact_closed_set() {
    let max_i64 = i64::MAX.to_string();
    let max_ws = "a".repeat(128);
    for (method, path) in [
        ("GET", "/v1/workspaces/42/free-router".to_owned()),
        ("GET", format!("/v1/workspaces/{max_i64}/free-router")),
        ("PUT", "/v1/workspaces/42/free-router/offer".to_owned()),
        ("PUT", "/v1/workspaces/42/free-router/consent".to_owned()),
        ("DELETE", "/v1/workspaces/42/free-router/consent".to_owned()),
        ("POST", "/v1/workspaces/42/free-router/grant".to_owned()),
        (
            "POST",
            format!("/v1/workspaces/42/free-router/engine-workspaces/{max_ws}/challenge"),
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1-a".to_owned(),
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1-a".to_owned(),
        ),
        (
            "DELETE",
            format!("/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/{max_ws}"),
        ),
    ] {
        assert!(allowed(method, &path), "{method} {path}");
        assert_eq!(session::capability_of(&path), "workspaces", "{path}");
    }
}

#[test]
fn free_router_routes_reject_malformed_ids_segments_and_methods() {
    let over_i64 = "9223372036854775808";
    let too_long = "a".repeat(129);
    for (method, path) in [
        // Invalid workspace account ids.
        ("GET", "/v1/workspaces/0/free-router".to_owned()),
        ("GET", "/v1/workspaces/01/free-router".to_owned()),
        ("GET", "/v1/workspaces/-1/free-router".to_owned()),
        ("GET", "/v1/workspaces/ws_1/free-router".to_owned()),
        ("GET", format!("/v1/workspaces/{over_i64}/free-router")),
        ("PUT", "/v1/workspaces//free-router/consent".to_owned()),
        // Wrong methods.
        ("POST", "/v1/workspaces/42/free-router".to_owned()),
        ("DELETE", "/v1/workspaces/42/free-router".to_owned()),
        ("GET", "/v1/workspaces/42/free-router/offer".to_owned()),
        ("DELETE", "/v1/workspaces/42/free-router/offer".to_owned()),
        ("GET", "/v1/workspaces/42/free-router/consent".to_owned()),
        ("POST", "/v1/workspaces/42/free-router/consent".to_owned()),
        ("GET", "/v1/workspaces/42/free-router/grant".to_owned()),
        ("PUT", "/v1/workspaces/42/free-router/grant".to_owned()),
        (
            "GET",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1".to_owned(),
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1".to_owned(),
        ),
        (
            "GET",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/challenge".to_owned(),
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/b_1".to_owned(),
        ),
        (
            "GET",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/b_1".to_owned(),
        ),
        // Invalid ws / binding / extra segments / queries / traversal.
        ("GET", "/v1/workspaces/42/free-router/".to_owned()),
        ("GET", "/v1/workspaces/42/free-router?x=1".to_owned()),
        ("GET", "/v1/workspaces/42/free-router/extra".to_owned()),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/".to_owned(),
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/..".to_owned(),
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/a.b".to_owned(),
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/a%2Fb".to_owned(),
        ),
        (
            "PUT",
            format!("/v1/workspaces/42/free-router/engine-workspaces/{too_long}"),
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/".to_owned(),
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/b.1".to_owned(),
        ),
        (
            "DELETE",
            format!("/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/{too_long}"),
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/b_1/extra".to_owned(),
        ),
    ] {
        assert!(!allowed(method, &path), "{method} {path}");
    }
}

#[test]
fn free_router_writes_require_caller_idempotency_key_and_reads_do_not() {
    assert!(!session::requires_caller_key(
        "GET",
        "/v1/workspaces/42/free-router"
    ));
    for (method, path) in [
        ("PUT", "/v1/workspaces/42/free-router/offer"),
        ("PUT", "/v1/workspaces/42/free-router/consent"),
        ("DELETE", "/v1/workspaces/42/free-router/consent"),
        ("POST", "/v1/workspaces/42/free-router/grant"),
        (
            "POST",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/challenge",
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1",
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1",
        ),
        (
            "DELETE",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1/bindings/frb_1",
        ),
    ] {
        assert!(
            session::requires_caller_key(method, path),
            "{method} {path}"
        );
    }
    assert!(!session::requires_caller_key(
        "PUT",
        "/v1/workspaces/0/free-router/consent"
    ));
    assert!(!session::requires_caller_key(
        "POST",
        "/v1/workspaces/42/free-router"
    ));
}

#[test]
fn scoped_free_router_rejections_preserve_only_safe_problem_code() {
    for (method, path, status, code) in [
        ("GET", "/v1/workspaces/42/free-router", 403, "no_access"),
        (
            "PUT",
            "/v1/workspaces/42/free-router/consent",
            403,
            "not_offered",
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/consent",
            409,
            "revision_conflict",
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1",
            400,
            "binding_proof_invalid",
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1",
            409,
            "assignment_conflict",
        ),
        (
            "PUT",
            "/v1/workspaces/42/free-router/engine-workspaces/ws_1",
            409,
            "engine_workspace_mismatch",
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/grant",
            403,
            "binding_required",
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/grant",
            403,
            "consent_required",
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/grant",
            403,
            "consent_revoked",
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/grant",
            429,
            "rate_limited",
        ),
        (
            "POST",
            "/v1/workspaces/42/free-router/grant",
            503,
            "temporarily_unavailable",
        ),
    ] {
        let vault = VaultSet::default();
        catalog(&vault);
        let (edge, _) = serve(Arc::new(move |req, _| match req.path.as_str() {
            "/v1/identity/desk/refresh" => (200, refresh_for(req)),
            p if p == path => (
                status,
                json!({
                    "__retry_after": if status == 429 { json!("5") } else { Value::Null },
                    "code": code,
                    "detail": "private detail must not leak",
                }),
            ),
            _ => (404, Value::Null),
        }));
        let families = Families::new(edge, vault, || {});
        let body = (method != "GET" && method != "DELETE").then(|| json!({}));
        let reply = families
            .fetch(method, path, body.as_ref(), "idem-key", Some("context_b"))
            .unwrap();
        assert!(
            reply.body.is_null(),
            "{method} {path} should discard raw body"
        );
        let value = super::super::super::edge_reply(method, &reply, "idem-key");
        assert_eq!(value["status"], status);
        assert_eq!(value["body"], json!({ "code": code }));
        assert!(!value.to_string().contains("private detail"));
        if status == 429 {
            assert_eq!(value["retry_after_ms"], 5000);
        }
    }
}

#[test]
fn scoped_free_router_malformed_problem_codes_are_not_forwarded() {
    let path = "/v1/workspaces/42/free-router/grant";
    for code in [
        json!(""),
        json!("Not_Offered"),
        json!("bad code"),
        json!("a".repeat(65)),
        json!(123),
    ] {
        let vault = VaultSet::default();
        catalog(&vault);
        let (edge, _) = serve(Arc::new(move |req, _| match req.path.as_str() {
            "/v1/identity/desk/refresh" => (200, refresh_for(req)),
            p if p == path => (403, json!({ "code": code, "detail": "secret" })),
            _ => (404, Value::Null),
        }));
        let families = Families::new(edge, vault, || {});
        let reply = families
            .fetch("POST", path, Some(&json!({})), "key", Some("context_a"))
            .unwrap();
        assert!(super::super::super::edge_reply("POST", &reply, "key")["body"].is_null());
    }
}
