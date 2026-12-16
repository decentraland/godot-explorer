use async_trait::async_trait;
use ethers_core::types::H160;

use crate::session::{
    auth_identity::complete_mobile_auth,
    ephemeral_auth_chain::EphemeralAuthChain,
    review_login,
    thirdweb_flows::{
        perform_delete_guest_account, perform_delete_upgraded_account, perform_email_login,
        perform_guest_upgraded, perform_link_email, perform_thirdweb_guest_login,
        GuestLoginOutcome,
    },
    thirdweb_guest::{self, GuestLoginError},
};

/// The network side of signing in, behind a trait so the flows are testable offline.
#[async_trait]
pub trait SignInBackend: Send + Sync {
    async fn guest(&self, device_anchor: String) -> Result<GuestLoginOutcome, GuestLoginError>;
    async fn email_send(&self, email: &str) -> Result<(), anyhow::Error>;
    async fn email_verify(
        &self,
        email: &str,
        code: &str,
    ) -> Result<(H160, EphemeralAuthChain), anyhow::Error>;
    /// The identity the auth server minted for a browser sign-in, from the id in the deep link.
    /// `verifier` binds the fetch to the sign-in this install started.
    async fn browser_identity(
        &self,
        identity_id: String,
        verifier: Option<String>,
    ) -> Result<(EphemeralAuthChain, u64), anyhow::Error>;
    /// Whether the guest of this device has linked an email or social login.
    async fn guest_upgraded(&self, device_anchor: String) -> Result<bool, anyhow::Error>;
    /// Verifies the code sent to `email` and links that email to the guest of this device.
    async fn link_email(
        &self,
        device_anchor: String,
        email: &str,
        code: &str,
    ) -> Result<(), anyhow::Error>;
    /// Removes the guest's thirdweb user, so the device mints a fresh wallet next time.
    async fn unlink_guest(&self, device_anchor: String) -> Result<(), anyhow::Error>;
    /// Removes an upgraded guest's thirdweb user: the guest and every linked login.
    async fn unlink_upgraded(&self, device_anchor: String) -> Result<(), anyhow::Error>;
}

/// Thirdweb for guest and email, the auth server for the browser hand-off, and mobile-bff for the
/// App Review address.
pub struct LiveBackend;

#[async_trait]
impl SignInBackend for LiveBackend {
    async fn guest(&self, device_anchor: String) -> Result<GuestLoginOutcome, GuestLoginError> {
        perform_thirdweb_guest_login(device_anchor).await
    }

    async fn email_send(&self, email: &str) -> Result<(), anyhow::Error> {
        if review_login::is_review_email(email) {
            review_login::send_code(email).await
        } else {
            thirdweb_guest::email_initiate(email).await
        }
    }

    async fn email_verify(
        &self,
        email: &str,
        code: &str,
    ) -> Result<(H160, EphemeralAuthChain), anyhow::Error> {
        if review_login::is_review_email(email) {
            review_login::verify_code(email, code).await
        } else {
            perform_email_login(email.to_string(), code.to_string()).await
        }
    }

    async fn browser_identity(
        &self,
        identity_id: String,
        verifier: Option<String>,
    ) -> Result<(EphemeralAuthChain, u64), anyhow::Error> {
        complete_mobile_auth(identity_id, verifier).await
    }

    async fn guest_upgraded(&self, device_anchor: String) -> Result<bool, anyhow::Error> {
        perform_guest_upgraded(device_anchor).await
    }

    async fn link_email(
        &self,
        device_anchor: String,
        email: &str,
        code: &str,
    ) -> Result<(), anyhow::Error> {
        // The App Review account has no guest wallet to merge into and thirdweb never sent its code.
        if review_login::is_review_email(email) {
            anyhow::bail!("This account signs in from the Sign in with Email screen.");
        }
        perform_link_email(device_anchor, email.to_string(), code.to_string()).await?;
        Ok(())
    }

    async fn unlink_guest(&self, device_anchor: String) -> Result<(), anyhow::Error> {
        perform_delete_guest_account(device_anchor).await
    }

    async fn unlink_upgraded(&self, device_anchor: String) -> Result<(), anyhow::Error> {
        perform_delete_upgraded_account(device_anchor).await
    }
}
