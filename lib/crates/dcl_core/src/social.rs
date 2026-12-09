//! What the shell's friends client (`rn/src/social`, D-43) needs from the core: signatures for
//! requests to the social service, and for no other host. Its requests and answers stay in the
//! shell; the identity key stays here.

use crate::{session::wallet, urls, Core};

#[derive(Debug, PartialEq)]
pub enum SignError {
    NotSignedIn,
    /// Not a social-service request; carries why.
    Refused(String),
}

impl std::fmt::Display for SignError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotSignedIn => write!(f, "no account is signed in"),
            Self::Refused(why) => write!(f, "refused to sign: {why}"),
        }
    }
}

/// `method url` as signed, once it is known to target the social API or its stream.
fn social_target(method: &str, url: &str) -> Result<(String, http::Uri), SignError> {
    let method = method.to_ascii_lowercase();
    if !matches!(method.as_str(), "get" | "post" | "patch" | "delete") {
        return Err(SignError::Refused(format!("method {method}")));
    }
    let uri: http::Uri = url
        .parse()
        .map_err(|_| SignError::Refused(format!("url {url}")))?;
    let same_origin = |base: String| {
        base.parse::<http::Uri>()
            .is_ok_and(|base| base.scheme() == uri.scheme() && base.authority() == uri.authority())
    };
    if same_origin(urls::social_api()) || same_origin(urls::social_stream()) {
        Ok((method, uri))
    } else {
        Err(SignError::Refused(format!("host of {url}")))
    }
}

/// Signed-fetch (ADR-44) headers for one request: the signature covers the method and the path,
/// never the query, and signs `{}` as metadata like the 1.x client did.
pub async fn signed_headers(
    core: &Core,
    method: &str,
    url: &str,
) -> Result<Vec<(String, String)>, SignError> {
    let (method, uri) = social_target(method, url)?;
    let chain = core
        .with_session(|session| session.ephemeral_auth_chain().cloned())
        .ok_or(SignError::NotSignedIn)?;
    Ok(wallet::sign_request(&method, &uri, &chain, serde_json::json!({})).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_for_the_social_api_and_its_stream_only() {
        let api = format!("{}/v2/friends?limit=10", urls::social_api());
        let (method, uri) = social_target("GET", &api).unwrap();
        assert_eq!(method, "get");
        assert_eq!(uri.path(), "/v2/friends");
        assert!(social_target("get", &urls::social_stream()).is_ok());

        for url in [
            "https://places.decentraland.org/api/places",
            &urls::social_api().replacen("https://", "http://", 1),
            &format!("{}.evil.com/v2/friends", urls::social_api()),
            "/v2/friends",
            "not a url",
        ] {
            assert!(social_target("get", url).is_err(), "{url} was accepted");
        }
    }

    #[test]
    fn refuses_methods_the_service_does_not_use() {
        let api = format!("{}/v1/blocks", urls::social_api());
        assert!(social_target("PUT", &api).is_err());
        assert!(social_target("delete", &api).is_ok());
    }
}
