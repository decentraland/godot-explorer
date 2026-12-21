//! FFI for the connection quality: the shell polls on the interval the last report asked for and
//! shows what it says.

use std::{sync::OnceLock, time::Duration};

use super::{core, CoreError};
use crate::{
    analytics::session::monotonic_ms,
    app::State,
    connection::{self, Report, Sample, REQUEST_TIMEOUT_SECS},
    urls,
};

/// One client for every probe: a pooled connection answers in one round trip, where a new one
/// first pays the TCP and TLS handshakes, more round trips than a slow link fits in the timeout.
fn probe_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| crate::http::client_builder().build().unwrap_or_default())
}

/// Where reachability is asked: the realm of the world the player is in, else the catalyst.
fn health_url(state: &State) -> String {
    match state {
        State::InWorld { realm, .. } if realm.starts_with("http") => {
            format!("{}/about", realm.trim_end_matches('/'))
        }
        _ => format!("{}/about", urls::peer_base().trim_end_matches('/')),
    }
}

/// One HEAD to the health url, scored.
#[uniffi::export]
pub async fn probe_connection() -> Result<Report, CoreError> {
    let core = core()?;
    let url = core.with_app(|app| health_url(app.state()));
    let started = std::time::Instant::now();
    let started_ms = monotonic_ms();
    let sample = core
        .handle()
        .spawn(async move {
            let reply = tokio::time::timeout(
                Duration::from_secs_f64(REQUEST_TIMEOUT_SECS),
                probe_client().head(url).send(),
            )
            .await;
            match reply {
                // Any HTTP status is a reply: the network is there.
                Ok(Ok(_)) => Sample::Ok {
                    latency_secs: started.elapsed().as_secs_f64(),
                },
                Ok(Err(_)) => Sample::Failed,
                // Downloads kept receiving bytes meanwhile: the link is slow, not gone.
                Err(_) if connection::traffic_since(started_ms) => Sample::Slow,
                Err(_) => Sample::TimedOut,
            }
        })
        .await
        .map_err(|e| CoreError::InvalidCall {
            detail: e.to_string(),
        })?;
    let report = connection::global().observe(sample, monotonic_ms() as f64 / 1000.0);
    if report.restored {
        core.with_app(|app| app.connection_restored());
    }
    Ok(report)
}

/// The player pressed retry on the connection-lost dialog: it stays away for a growing window.
#[uniffi::export]
pub fn connection_retry() {
    connection::global().retry(monotonic_ms() as f64 / 1000.0);
}

/// A world change settles: the score starts clean.
#[uniffi::export]
pub fn connection_reset() {
    connection::global().reset();
}

/// Whether the connection is good enough that nothing is in an error state.
#[uniffi::export]
pub fn connection_healthy() -> bool {
    connection::global().is_good()
}
