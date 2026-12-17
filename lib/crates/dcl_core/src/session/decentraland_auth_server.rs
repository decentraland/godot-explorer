use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::urls;
use crate::OpenUrlRequest;

use super::signin_verifier::VERIFIER_HEADER;
use super::wallet::SimpleAuthChain;

const AUTH_SERVER_RETRY_INTERVAL: Duration = Duration::from_secs(1);
const AUTH_SERVER_TIMEOUT: Duration = Duration::from_secs(600);
const AUTH_SERVER_RETRIES: u64 =
    AUTH_SERVER_TIMEOUT.as_secs() / AUTH_SERVER_RETRY_INTERVAL.as_secs();

const AUTH_SERVER_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateRequest {
    pub method: String,
    pub params: Vec<serde_json::Value>, // Using serde_json::Value for unknown[]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_chain: Option<SimpleAuthChain>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateRequestResponse {
    request_id: String,
    // expiration: serde_json::Value,
    code: i32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestResultError {
    // code: i32,
    message: String,
    // data: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RequestResult {
    sender: String,
    result: Option<serde_json::Value>,
    error: Option<RequestResultError>,
}

/// Response from the identity endpoint containing the full AuthIdentity
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdentityResponse {
    pub identity: AuthIdentity,
}

/// The AuthIdentity returned by the server for mobile auth flow
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthIdentity {
    pub ephemeral_identity: EphemeralIdentity,
    pub expiration: String, // ISO date string
    pub auth_chain: Vec<AuthLink>,
}

/// The ephemeral identity with private key provided by the server
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EphemeralIdentity {
    pub private_key: String,
    pub public_key: String,
    pub address: String,
}

/// A single link in the auth chain
#[derive(Debug, Deserialize, Clone)]
pub struct AuthLink {
    #[serde(rename = "type")]
    pub ty: String,
    pub payload: String,
    #[serde(default)]
    pub signature: String,
}

/// Non-success status from `GET /identities/:id`, so callers can tell a terminal answer (the
/// identity is gone or the verifier is wrong) from a transport failure worth retrying.
#[derive(Debug)]
pub struct IdentityStatusError(pub u16);

impl std::fmt::Display for IdentityStatusError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Error fetching identity: status {}", self.0)
    }
}

impl std::error::Error for IdentityStatusError {}

/// Fetches an identity result by ID from the auth server.
/// Used for mobile deep link auth flow where we receive the identity ID via deep link
/// instead of polling for the result.
/// Returns the full AuthIdentity including ephemeral private key and auth chain.
pub async fn fetch_identity_by_id(
    identity_id: String,
    verifier: String,
) -> Result<IdentityResponse, anyhow::Error> {
    let url = format!("{}/identities/{identity_id}", urls::auth_api_base());
    let response = reqwest::Client::builder()
        .timeout(AUTH_SERVER_REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()?
        .get(url)
        .header(VERIFIER_HEADER, verifier)
        .send()
        .await
        .map_err(reqwest::Error::without_url)?;

    let status = response.status();
    tracing::debug!("Mobile identity response status={status}");
    if status.as_u16() == 204 {
        return Err(anyhow::Error::msg("Identity not ready yet (204)"));
    }

    if !status.is_success() {
        return Err(IdentityStatusError(status.as_u16()).into());
    }

    let result = response
        .json::<IdentityResponse>()
        .await
        .map_err(reqwest::Error::without_url)?;
    Ok(result)
}

async fn fetch_polling_server(
    req_id: String,
) -> Result<(String, serde_json::Value), anyhow::Error> {
    let url = format!("{}/{req_id}", urls::auth_api_requests());
    tracing::debug!(
        "fetch_polling_server: starting polling for req_id={}, url={}, max_retries={}, timeout={}s",
        req_id,
        url,
        AUTH_SERVER_RETRIES,
        AUTH_SERVER_TIMEOUT.as_secs()
    );
    let mut attempt = 0;
    let mut requested_time = std::time::Instant::now();

    loop {
        tracing::debug!(
            "fetch_polling_server: attempt {}/{} for req_id={}",
            attempt + 1,
            AUTH_SERVER_RETRIES,
            req_id
        );
        if attempt >= AUTH_SERVER_RETRIES {
            tracing::warn!(
                "fetch_polling_server: max retries ({}) exceeded for req_id={}",
                AUTH_SERVER_RETRIES,
                req_id
            );
            return Err(anyhow::Error::msg("too many atempts"));
        }
        attempt += 1;

        let diff = (std::time::Instant::now() - requested_time).as_millis() as i64;
        let remaining_delay = (AUTH_SERVER_RETRY_INTERVAL.as_millis() as i64) - diff;
        if remaining_delay > 0 {
            tracing::trace!(
                "fetch_polling_server: sleeping for {}ms before next attempt",
                remaining_delay
            );
            tokio::time::sleep(Duration::from_millis(remaining_delay as u64)).await;
        }

        requested_time = std::time::Instant::now();
        tracing::trace!("fetch_polling_server: sending GET request to {}", url);
        tracing::debug!("[HTTP] GET {}", url);
        let response = reqwest::Client::builder()
            .timeout(AUTH_SERVER_REQUEST_TIMEOUT)
            .build()
            .expect("reqwest build error")
            .get(url.clone())
            .send()
            .await;

        let response = match response {
            Ok(response) => {
                let status = response.status();
                tracing::debug!(
                    "fetch_polling_server: received status={} for req_id={}",
                    status,
                    req_id
                );
                if status.as_u16() == 204 {
                    tracing::debug!(
                        "fetch_polling_server: result not ready yet (204), continuing polling for req_id={}",
                        req_id
                    );
                    continue;
                } else if status.is_success() {
                    match response.json::<RequestResult>().await {
                        Ok(response) => {
                            tracing::debug!(
                                "fetch_polling_server: parsed response for req_id={}, sender={}, has_result={}, has_error={}",
                                req_id,
                                response.sender,
                                response.result.is_some(),
                                response.error.is_some()
                            );
                            if let Some(response_data) = response.result {
                                tracing::debug!(
                                    "fetch_polling_server: success! got result for req_id={} from sender={}",
                                    req_id,
                                    response.sender
                                );
                                Ok((response.sender, response_data))
                            } else if let Some(error) = response.error {
                                tracing::error!(
                                    "fetch_polling_server: server returned error for req_id={}: {}",
                                    req_id,
                                    error.message
                                );
                                Err(anyhow::Error::msg(error.message))
                            } else {
                                tracing::error!(
                                    "fetch_polling_server: invalid response (no result or error) for req_id={}",
                                    req_id
                                );
                                Err(anyhow::Error::msg("invalid response"))
                            }
                        }
                        Err(error) => {
                            tracing::error!(
                                "fetch_polling_server: failed to parse response JSON for req_id={}: {:?}",
                                req_id,
                                error
                            );
                            Err(anyhow::Error::msg(format!(
                                "error while parsing a task {:?}",
                                error
                            )))
                        }
                    }
                } else {
                    tracing::error!(
                        "fetch_polling_server: unexpected status={} for req_id={}",
                        status,
                        req_id
                    );
                    Err(anyhow::Error::msg(format!(
                        "Success fetching task but then fail: {:?}",
                        response
                    )))
                }
            }
            Err(error) => {
                if let Some(status_code) = error.status() {
                    tracing::error!(
                        "fetch_polling_server: request error with status={} for req_id={}: {:?}",
                        status_code,
                        req_id,
                        error
                    );
                    Err(anyhow::Error::msg(format!(
                        "Error fetching task with status {:?}: {:?}",
                        status_code, error
                    )))
                } else {
                    tracing::error!(
                        "fetch_polling_server: request error (no status) for req_id={}: {:?}",
                        req_id,
                        error
                    );
                    Err(anyhow::Error::msg(format!(
                        "Error fetching task: {:?}",
                        error
                    )))
                }
            }
        };

        if response.is_err() {
            tracing::error!(
                "fetch_polling_server: error on attempt {}, will retry for req_id={}: {:?}",
                attempt,
                req_id,
                response.as_ref().err()
            );
            continue;
        }

        tracing::info!(
            "fetch_polling_server: completed successfully after {} attempts for req_id={}",
            attempt,
            req_id
        );
        return response;
    }
}

async fn create_new_request(
    message: CreateRequest,
) -> Result<CreateRequestResponse, anyhow::Error> {
    tracing::debug!(
        "create_new_request: creating request with method={}, params_count={}, has_auth_chain={}",
        message.method,
        message.params.len(),
        message.auth_chain.is_some()
    );

    let body = serde_json::to_string(&message).expect("valid json");
    let endpoint_url = urls::auth_api_requests();
    tracing::trace!(
        "create_new_request: POST to {} with body length={}",
        endpoint_url,
        body.len()
    );

    tracing::debug!("[HTTP] POST {}", endpoint_url);
    let response = reqwest::Client::builder()
        .timeout(AUTH_SERVER_REQUEST_TIMEOUT)
        .build()
        .expect("reqwest build error")
        .post(&endpoint_url)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await?;

    let status = response.status();
    tracing::debug!("create_new_request: received response status={}", status);

    if status.is_success() {
        let result = response.json::<CreateRequestResponse>().await?;
        tracing::debug!(
            "create_new_request: success! request_id={}, code={}",
            result.request_id,
            result.code
        );
        Ok(result)
    } else {
        let status_code = status.as_u16();
        let response_text = response.text().await?;
        tracing::error!(
            "create_new_request: failed with status={}, response={}",
            status_code,
            response_text
        );
        Err(anyhow::Error::msg(format!(
            "Error creating request {status_code}: ${response_text}"
        )))
    }
}

/// The browser URL of the mobile sign-in, with the required request id and optional provider, user and
/// session query.
pub fn mobile_auth_url(
    provider: Option<String>,
    user_id: Option<String>,
    session_id: Option<String>,
    auth_request_id: String,
) -> String {
    let mut params = url::form_urlencoded::Serializer::new(String::new());
    params.append_pair("authRequestId", &auth_request_id);
    for (name, value) in [("provider", provider), ("u", user_id), ("s", session_id)] {
        if let Some(value) = value {
            params.append_pair(name, &value);
        }
    }
    format!("{}?{}", urls::auth_mobile_frontend(), params.finish())
}

/// Creates an auth request and opens the browser for mobile.
/// Instead of polling, the app should wait for a deep link with the identity ID.
pub async fn do_request_mobile(
    _message: CreateRequest,
    url_reporter: tokio::sync::mpsc::Sender<OpenUrlRequest>,
    provider: Option<String>,
    user_id: Option<String>,
    session_id: Option<String>,
    auth_request_id: String,
) -> Result<(), anyhow::Error> {
    tracing::debug!(
        "do_request_mobile: starting mobile auth request, provider={:?}",
        provider
    );

    let url = mobile_auth_url(provider, user_id, session_id, auth_request_id);

    url_reporter
        .send(OpenUrlRequest {
            url,
            description: "".into(),
            use_webview: true,
        })
        .await?;

    tracing::debug!("do_request_mobile: auth URL sent to Godot, waiting for deep link callback");

    Ok(())
}

pub async fn do_request(
    message: CreateRequest,
    url_reporter: tokio::sync::mpsc::Sender<OpenUrlRequest>,
) -> Result<(String, serde_json::Value), anyhow::Error> {
    tracing::debug!(
        "do_request: starting auth request, method={}",
        message.method
    );

    let request = create_new_request(message).await?;
    let req_id = request.request_id;
    let code = request.code;
    tracing::debug!(
        "do_request: request created with req_id={}, code={}",
        req_id,
        code
    );

    let url = format!(
        "{}/{req_id}?targetConfigId=alternative",
        urls::auth_frontend()
    );
    tracing::debug!("do_request: opening auth URL={}", url);

    url_reporter
        .send(OpenUrlRequest {
            url: url.clone(),
            description: "".into(),
            use_webview: true,
        })
        .await?;

    tracing::debug!(
        "do_request: auth URL sent to Godot, starting polling for req_id={}",
        req_id
    );

    let result = fetch_polling_server(req_id.clone()).await;
    match &result {
        Ok((sender, _)) => {
            tracing::debug!(
                "do_request: completed successfully for req_id={}, sender={}",
                req_id,
                sender
            );
        }
        Err(e) => {
            tracing::error!("do_request: failed for req_id={}: {:?}", req_id, e);
        }
    }
    result
}

impl CreateRequest {
    pub fn from_new_ephemeral(ephemeral_message: &str) -> Self {
        tracing::debug!(
            "CreateRequest::from_new_ephemeral: creating request with message_len={}",
            ephemeral_message.len()
        );
        Self {
            method: "dcl_personal_sign".to_owned(),
            params: vec![ephemeral_message.into()],
            auth_chain: None,
        }
    }

    pub fn from_send_async_ephemeral(
        method: String,
        params: Vec<serde_json::Value>,
        auth_chain: SimpleAuthChain,
    ) -> Self {
        tracing::debug!(
            "CreateRequest::from_send_async_ephemeral: creating request with method={}, params_count={}",
            method,
            params.len(),
        );
        Self {
            method,
            params,
            auth_chain: Some(auth_chain),
        }
    }
}

#[cfg(test)]
mod test {
    use crate::session::wallet::Wallet;

    use super::super::auth_identity::{get_ephemeral_message, AUTH_CHAIN_EXPIRATION_SECS};
    use super::*;
    use ethers_signers::LocalWallet;
    use rand::thread_rng;
    use tracing_test::traced_test;

    #[traced_test]
    #[tokio::test]
    async fn test_gen_id() {
        let (sx, mut rx) = tokio::sync::mpsc::channel(100);

        tokio::spawn(async move {
            while let Some(OpenUrlRequest {
                url,
                description,
                use_webview,
            }) = rx.recv().await
            {
                tracing::info!(
                    "url {:?} description {:?} use_webview {:?}",
                    url,
                    description,
                    use_webview
                );
            }
        });

        let local_wallet = LocalWallet::new(&mut thread_rng());
        let ephemeral_wallet = Wallet::new_from_inner(Box::new(local_wallet));
        let ephemeral_address = format!("{:#x}", ephemeral_wallet.address());
        let expiration = std::time::SystemTime::now()
            + std::time::Duration::from_secs(AUTH_CHAIN_EXPIRATION_SECS);
        let ephemeral_message = get_ephemeral_message(ephemeral_address.as_str(), expiration);

        let result = do_request(
            CreateRequest {
                method: "dcl_personal_sign".to_owned(),
                params: vec![ephemeral_message.into()],
                auth_chain: None,
            },
            sx,
        )
        .await;

        tracing::info!("result {:?}", result);
    }
}

#[cfg(test)]
mod mobile_tests {
    use super::*;

    #[tokio::test]
    async fn mobile_url_preserves_one_request_id_and_encodes_optional_fields() {
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        do_request_mobile(
            CreateRequest::from_new_ephemeral(""),
            tx,
            Some("google".into()),
            Some("user&authRequestId=other".into()),
            Some("session+1".into()),
            "request".into(),
        )
        .await
        .unwrap();
        let Some(OpenUrlRequest {
            url, use_webview, ..
        }) = rx.recv().await
        else {
            panic!("Expected a mobile browser request");
        };
        assert!(use_webview);
        let url = url::Url::parse(&url).unwrap();
        let pairs: Vec<_> = url.query_pairs().into_owned().collect();
        assert_eq!(
            pairs,
            [
                ("authRequestId".to_string(), "request".to_string()),
                ("provider".to_string(), "google".to_string()),
                ("u".to_string(), "user&authRequestId=other".to_string()),
                ("s".to_string(), "session+1".to_string()),
            ]
        );
    }
}
