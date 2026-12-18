//! Reautenticaciones (F0b): solo `identity` cierra una familia, y la que vence se queda «sin conexión».
use super::*;

fn retry_after(fail: Fail) -> Duration {
    match fail {
        Fail::Unavailable { retry_after } | Fail::NotYet { retry_after } => retry_after,
        other => panic!("expected a transient failure, got {other:?}"),
    }
}

#[test]
fn a_middlebox_rejection_without_an_identity_body_keeps_the_refresh() {
    let bodies = [
        Value::Null,
        json!("<html>Access denied</html>"),
        json!({"code":"cors_forbidden","status_class":"error"}),
    ];
    for status in [400, 401, 403, 407, 429] {
        for body in bodies.clone() {
            let (base, log) = serve(Arc::new(move |_, _| (status, body.clone())));
            let vault = stored_session();
            let (desk, notices) = with_notices(base, vault.clone());
            let fail = desk.access().unwrap_err();
            assert!(
                matches!(fail, Fail::Unavailable { .. }),
                "{status}: {fail:?}"
            );
            assert_eq!(vault.load().unwrap().refresh_token, "ref_1", "{status}");
            assert_eq!(notices.load(Ordering::SeqCst), 0, "{status}");
            assert_eq!(desk.status()["state"], "connected", "{status}");
            assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1, "{status}");
        }
    }
}

#[test]
fn only_an_identity_rejection_closes_the_family() {
    for (status, code) in [
        (400, "invalid_grant"),
        (401, "invalid_grant"),
        (403, "invalid_grant"),
        (400, "invalid_request"),
    ] {
        let (base, _) = serve(Arc::new(move |_, _| {
            (
                status,
                json!({"type":format!("urn:danil:problem:{code}"),"status":status,"code":code}),
            )
        }));
        let vault = stored_session();
        let (desk, notices) = with_notices(base, vault.clone());
        assert_eq!(
            desk.access().unwrap_err(),
            Fail::NoSession,
            "{status} {code}"
        );
        assert!(vault.load().is_none());
        assert_eq!(notices.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn a_cut_refresh_retries_the_same_key_with_a_growing_wait() {
    let (base, log) = serve(Arc::new(|r, n| match (r.path.as_str(), n) {
        ("/v1/identity/desk/refresh", 0) => (0, Value::Null),
        ("/v1/identity/desk/refresh", 1) => (403, Value::Null),
        ("/v1/identity/desk/refresh", _) => (200, issued(2, 300)),
        _ => (404, Value::Null),
    }));
    let vault = stored_session();
    let (desk, notices) = with_notices(base, vault.clone());
    let first = retry_after(desk.access().unwrap_err());
    // Dentro de la espera no se vuelve a pedir.
    assert!(matches!(desk.access(), Err(Fail::Unavailable { .. })));
    assert_eq!(count(&log, "/v1/identity/desk/refresh"), 1);
    desk.skip_refresh_wait();
    let second = retry_after(desk.access().unwrap_err());
    assert!(second > first, "{second:?} > {first:?}");
    desk.skip_refresh_wait();
    assert_eq!(desk.access().unwrap().access_token, "acc_2");
    let sent: Vec<_> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r.path == "/v1/identity/desk/refresh")
        .map(|r| r.body["refresh_token"].clone())
        .collect();
    assert_eq!(sent, vec![json!("ref_1"); 3]);
    assert_eq!(vault.load().unwrap().refresh_token, "ref_2");
    assert_eq!(notices.load(Ordering::SeqCst), 0);
}

#[test]
fn two_unauthorized_replies_without_an_identity_body_keep_the_family() {
    let (base, log) = serve(Arc::new(|r, _| match r.path.as_str() {
        "/v1/identity/desk/token" => (200, issued(1, 300)),
        "/v1/identity/desk/refresh" => (200, issued(2, 300)),
        "/v1/identity/sessions" => (401, Value::Null),
        _ => (404, Value::Null),
    }));
    let vault = MemoryVault::default();
    let (desk, notices) = with_notices(base, vault.clone());
    login(&desk, "code");
    let reply = desk
        .fetch("GET", "/v1/identity/sessions", None, "k")
        .unwrap();
    assert_eq!(reply.status, 401);
    assert_eq!(count(&log, "/v1/identity/sessions"), 2);
    assert_eq!(notices.load(Ordering::SeqCst), 0);
    assert_eq!(vault.load().unwrap().refresh_token, "ref_2");
}

#[test]
fn an_expired_family_stays_in_the_rail_until_the_person_signs_in_again() {
    let vault = VaultSet::default();
    catalog(&vault);
    let (edge, _) = serve(Arc::new(|req, _| match req.path.as_str() {
        "/v1/identity/desk/refresh" if req.body["refresh_token"] == "refresh_family_a" => {
            (400, json!({"code":"invalid_grant"}))
        }
        "/v1/identity/desk/refresh" => (200, refresh_for(req)),
        "/v1/identity/desk/token" => (
            200,
            json!({"access_token":"access_new","refresh_token":"refresh_new","expires_in":300,"sid":"new",
                "session_id":"family_new","contexts":[{"context_id":"context_new","org":"org_a"}]}),
        ),
        "/v1/identity/me" => (
            200,
            json!({"id":"same_person","email":"same@example.test","__echo":req.context}),
        ),
        "/v1/identity/sessions" => {
            let (server, contexts) = match req.authorization.as_deref() {
                Some("Bearer access_family_b") => (
                    "family_b",
                    json!([{"context_id":"context_b","org":"org_b"}]),
                ),
                _ => (
                    "family_new",
                    json!([{"context_id":"context_new","org":"org_a"}]),
                ),
            };
            (
                200,
                json!({"items":[{"session_id":server,"email":"same@example.test","contexts":contexts}]}),
            )
        }
        _ => (200, json!({"__echo":req.context,"items":[]})),
    }));
    let families = Families::new(edge, vault.clone(), || {});
    let status = families.status();
    let sessions = status["sessions"].as_array().unwrap();
    assert_eq!(status["state"], "connected");
    assert_eq!(sessions.len(), 2);
    let expired = sessions.iter().find(|s| s["family"] == "family_a").unwrap();
    assert_eq!(expired["expired"], true);
    assert_eq!(expired["sub"], "same_person");
    assert_eq!(expired["contexts"][0]["context_id"], "context_a");
    let live = sessions.iter().find(|s| s["family"] == "family_b").unwrap();
    assert!(live.get("expired").is_none());
    assert!(vault.family("family_a").load().is_none());

    let attempt = families.begin_sign_in();
    families
        .exchange(attempt, "code", "verifier", "redirect", true)
        .unwrap();
    let status = families.status();
    let sessions = status["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 2);
    assert!(sessions.iter().all(|s| s["family"] != "family_a"));
    assert!(sessions.iter().all(|s| s.get("expired").is_none()));
    assert!(!vault.index().unwrap().contains("family_a"));
}

#[test]
fn with_only_expired_families_the_window_goes_back_to_login() {
    let vault = VaultSet::default();
    catalog(&vault);
    let (edge, _) = serve(Arc::new(|_, _| (401, json!({"code":"invalid_grant"}))));
    let families = Families::new(edge, vault.clone(), || {});
    let status = families.status();
    assert_eq!(status["state"], "disconnected");
    assert!(status.get("sessions").is_none());
    let index: Value = serde_json::from_str(&vault.index().unwrap()).unwrap();
    assert!(index["items"]
        .as_array()
        .unwrap()
        .iter()
        .all(|i| i["expired"] == true));
}

#[test]
fn closing_an_expired_context_needs_no_network_and_drops_the_empty_family() {
    let vault = VaultSet::default();
    catalog(&vault);
    let (edge, seen) = serve(Arc::new(|req, _| match req.path.as_str() {
        "/v1/identity/desk/refresh" if req.body["refresh_token"] == "refresh_family_a" => {
            (400, json!({"code":"invalid_grant"}))
        }
        "/v1/identity/desk/refresh" => (200, refresh_for(req)),
        _ => (200, json!({"__echo":req.context,"items":[]})),
    }));
    let families = Families::new(edge, vault.clone(), || {});
    families.status();
    families.sign_out(None, Some("context_a"), "key").unwrap();
    assert_eq!(count(&seen, "/v1/identity/contexts/context_a/logout"), 0);
    assert!(!vault.index().unwrap().contains("family_a"));
    assert!(vault.index().unwrap().contains("family_b"));
}
