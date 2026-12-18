use super::tests::{setup, signed_out, Setup};
use super::upgrade::{send_error_code, verify_error_code};

async fn guest() -> Setup {
    let s = setup();
    signed_out(&s);
    s.hub.sign_in_guest().await.unwrap();
    s
}

fn linked(s: &Setup) -> bool {
    s.hub.with_session(|x| x.is_thirdweb_guest_upgraded)
}

#[tokio::test]
async fn a_linked_email_keeps_the_wallet_and_stops_asking() {
    let s = guest().await;
    *s.backend.upgraded.lock().unwrap() = Some(false);
    let address = s.hub.with_session(|x| x.address_string());
    assert!(s.hub.guest_needs_email().await);

    s.hub.link_email_start("a@b.co").await.unwrap();
    s.hub.link_email_verify("a@b.co", "123456").await.unwrap();

    assert!(linked(&s));
    assert!(!s.hub.with_session(|x| x.counts_as_guest()));
    assert_eq!(s.hub.with_session(|x| x.address_string()), address);
    let checks = *s.backend.upgrade_checks.lock().unwrap();
    assert!(!s.hub.guest_needs_email().await);
    assert_eq!(
        *s.backend.upgrade_checks.lock().unwrap(),
        checks,
        "a known link needs no query"
    );
    let again = s.hub.link_email_start("other@b.co").await.unwrap_err();
    assert_eq!(again.code, "invalid_state");
}

#[tokio::test]
async fn a_guest_linked_on_another_device_stops_needing_an_email() {
    let s = guest().await;
    *s.backend.upgraded.lock().unwrap() = Some(true);
    assert!(!s.hub.guest_needs_email().await);
    assert!(linked(&s));
}

#[tokio::test]
async fn a_failed_check_keeps_offering_the_email() {
    let s = guest().await;
    *s.backend.upgraded.lock().unwrap() = None;
    assert!(s.hub.guest_needs_email().await);
    assert!(!linked(&s));
}

#[tokio::test]
async fn only_a_thirdweb_guest_can_add_an_email() {
    let s = setup();
    signed_out(&s);
    assert!(!s.hub.guest_needs_email().await);
    let error = s.hub.link_email_start("a@b.co").await.unwrap_err();
    assert_eq!(error.code, "invalid_state");
    assert_eq!(*s.backend.upgrade_checks.lock().unwrap(), 0);
}

#[tokio::test]
async fn the_app_review_address_is_refused_before_a_code_is_sent() {
    let s = guest().await;
    *s.backend.fail_email_send.lock().unwrap() = true;
    let error = s
        .hub
        .link_email_start("appletesting@dclregenesislabs.xyz")
        .await
        .unwrap_err();
    assert_eq!(error.code, "review_account");
}

#[tokio::test]
async fn a_failed_step_leaves_the_guest_as_it_was() {
    let s = guest().await;
    *s.backend.fail_email_send.lock().unwrap() = true;
    let error = s.hub.link_email_start("a@b.co").await.unwrap_err();
    assert_eq!(error.code, "email_send_failed");

    *s.backend.link_error.lock().unwrap() = Some(
        "thirdweb email_complete failed: status=400 Bad Request, body={\"error\":\"Invalid code\"}"
            .into(),
    );
    let error = s
        .hub
        .link_email_verify("a@b.co", "000000")
        .await
        .unwrap_err();
    assert_eq!(error.code, "invalid_code");
    assert!(!linked(&s));
    assert!(s.hub.with_session(|x| x.counts_as_guest()));
}

#[test]
fn send_errors_tell_a_bad_address_from_a_limit_and_an_outage() {
    for (raw, code) in [
        (
            "thirdweb email_initiate failed: status=400 Bad Request, body={\"name\":\"ZodError\"}",
            "email_invalid",
        ),
        (
            "thirdweb email_initiate failed: status=400 Bad Request, body={\"code\":\"invalid_string\"}",
            "email_invalid",
        ),
        (
            "thirdweb email_initiate failed: status=429 Too Many Requests, body=",
            "too_many_attempts",
        ),
        (
            "thirdweb email_initiate failed: status=500 Internal Server Error, body=",
            "email_send_failed",
        ),
        ("error sending request for url (https://api.thirdweb.com/v1/auth/initiate)", "email_send_failed"),
    ] {
        assert_eq!(send_error_code(raw), code, "{raw}");
    }
}

#[test]
fn verify_errors_tell_a_wrong_code_from_a_taken_email_and_an_outage() {
    for (raw, code) in [
        (
            "thirdweb email_complete failed: status=400 Bad Request, body={\"error\":\"Invalid code\"}",
            "invalid_code",
        ),
        (
            "thirdweb email_complete failed: status=401 Unauthorized, body=expired",
            "invalid_code",
        ),
        (
            "thirdweb email_complete failed: status=429 Too Many Requests, body=",
            "too_many_attempts",
        ),
        (
            "thirdweb link_email failed: status=400 Bad Request, body={\"error\":\"Account already linked\"}",
            "email_in_use",
        ),
        (
            "thirdweb link_email failed: status=409 Conflict, body=",
            "email_in_use",
        ),
        (
            "thirdweb email_complete failed: status=503 Service Unavailable, body=",
            "link_failed",
        ),
        (
            "thirdweb link_email failed: status=401 Unauthorized, body={\"error\":\"Invalid token\"}",
            "link_failed",
        ),
        ("error sending request for url (https://api.thirdweb.com/v1/auth/complete)", "link_failed"),
        ("This account signs in from the Sign in with Email screen.", "link_failed"),
    ] {
        assert_eq!(verify_error_code(raw), code, "{raw}");
    }
}
