//! Event reminders: the user's attendance, written to the events service.

use serde_json::Value;

use super::signed::{build_url, SignedClient, SignedError};
use crate::urls;

/// Sets (`POST`) or clears (`DELETE`) the user's reminder on an event.
pub async fn set_event_reminder(
    client: &SignedClient,
    event_id: &str,
    on: bool,
) -> Result<(), SignedError> {
    let url = build_url(&urls::events_api(), &[event_id, "attendees"], &[])?;
    let method = if on { "POST" } else { "DELETE" };
    client.request(method, &url, None).await.map(drop)
}

/// Whether the signed user has a reminder on the event. The events service sets `attending` per
/// user only on a signed request; the public listing always says `false`.
pub async fn event_attending(client: &SignedClient, event_id: &str) -> Result<bool, SignedError> {
    let url = build_url(&urls::events_api(), &[event_id], &[])?;
    let body = client.request_json("GET", &url, None).await?;
    let event = body.get("data").unwrap_or(&body);
    Ok(event.get("attending").and_then(Value::as_bool) == Some(true))
}

#[cfg(test)]
mod tests {
    use super::super::signed::testing::*;
    use super::*;

    #[tokio::test]
    async fn reminder_posts_and_deletes_the_attendance() {
        for (on, method) in [(true, "POST"), (false, "DELETE")] {
            let mock = Mock::ok("{}");
            set_event_reminder(&client(&mock), "e/1", on).await.unwrap();
            let sent = mock.only_sent();
            assert_eq!(sent.method, method);
            assert_eq!(sent.url, format!("{}/e%2F1/attendees", urls::events_api()));
            assert_eq!(sent.header("x-identity-metadata"), Some("{}"));
        }
    }

    #[tokio::test]
    async fn attendance_is_read_signed_from_the_event() {
        for (body, expected) in [
            (r#"{"data":{"attending":true}}"#, true),
            (r#"{"data":{"attending":false}}"#, false),
            (r#"{"attending":true}"#, true),
            (r#"{"data":{}}"#, false),
        ] {
            let mock = Mock::ok(body);
            let attending = event_attending(&client(&mock), "e/1").await.unwrap();
            assert_eq!(attending, expected, "{body}");
            let sent = mock.only_sent();
            assert_eq!(sent.method, "GET");
            assert_eq!(sent.url, format!("{}/e%2F1", urls::events_api()));
            assert_eq!(sent.header("x-identity-metadata"), Some("{}"));
        }
    }
}
