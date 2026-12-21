pub mod queue_requester;
pub mod request_response;

use std::time::Duration;

pub use queue_requester::HttpQueueRequester;

/// How often a busy HTTP/2 connection is pinged, and how long a ping may go unanswered.
const KEEP_ALIVE: Duration = Duration::from_secs(10);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);

/// A client for traffic that must survive a phone network. A cut that sends no reset leaves a
/// pooled connection looking alive: the pings find it dead and drop it, so the requests made once
/// the network is back open a new connection instead of waiting out their timeouts on the old one.
pub fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(crate::USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .http2_keep_alive_interval(KEEP_ALIVE)
        .http2_keep_alive_timeout(KEEP_ALIVE)
}
