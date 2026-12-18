//! Adding an email to a guest (#3500): thirdweb links it to the same wallet, so the address, name
//! and wearables stay and the account can be recovered on another device.

use ethers_core::types::H160;

use super::{signin::SignInError, Hub};
use crate::session::review_login;

impl Hub {
    /// Whether the signed-in account is a guest that has not linked an email yet. Asks thirdweb
    /// until this session knows it is linked; when thirdweb cannot be asked, the last known state.
    pub async fn guest_needs_email(&self) -> bool {
        let (address, thirdweb, linked) = self.with_session(|s| {
            (
                s.try_address(),
                s.is_thirdweb_guest,
                s.is_thirdweb_guest_upgraded,
            )
        });
        if !thirdweb || linked {
            return false;
        }
        match self.backend.guest_upgraded(self.anchor()).await {
            Ok(linked) => {
                self.set_linked(address, linked);
                !linked
            }
            Err(e) => {
                tracing::warn!("add email: the upgrade check failed: {e}");
                true
            }
        }
    }

    /// Sends the one-time code to `email`. The App Review address signs in on its own and has no
    /// guest to join, so it is refused here, before a code is sent.
    pub async fn link_email_start(&self, email: &str) -> Result<(), SignInError> {
        self.unlinked_guest("link_email_start")?;
        if review_login::is_review_email(email) {
            return Err(SignInError::new(
                "review_account",
                "the App Review address cannot be linked",
            ));
        }
        self.backend.email_send(email).await.map_err(|e| {
            tracing::warn!("add email: sending the code failed: {e}");
            SignInError::new(send_error_code(&e.to_string()), e)
        })
    }

    /// Verifies the code and links `email` to the guest's wallet.
    pub async fn link_email_verify(&self, email: &str, code: &str) -> Result<(), SignInError> {
        let address = self.unlinked_guest("link_email_verify")?;
        match self.backend.link_email(self.anchor(), email, code).await {
            Ok(()) => {
                self.set_linked(Some(address), true);
                Ok(())
            }
            Err(e) => {
                tracing::warn!("add email: linking failed: {e}");
                Err(SignInError::new(verify_error_code(&e.to_string()), e))
            }
        }
    }

    fn unlinked_guest(&self, call: &str) -> Result<H160, SignInError> {
        self.with_session(|s| {
            s.try_address()
                .filter(|_| s.is_thirdweb_guest && !s.is_thirdweb_guest_upgraded)
        })
        .ok_or_else(|| SignInError::new("invalid_state", format!("{call} without a guest")))
    }

    /// Only for the guest that was asked about: a sign-out in between must not mark the next one.
    fn set_linked(&self, address: Option<H160>, linked: bool) {
        self.with_session(|s| {
            if s.is_thirdweb_guest && s.try_address() == address {
                s.is_thirdweb_guest_upgraded = linked;
            }
        });
    }
}

/// The HTTP status thirdweb's errors carry as `status=NNN`.
fn status_of(raw: &str) -> Option<u16> {
    let at = raw.find("status=")? + "status=".len();
    raw.get(at..at + 3)?.parse().ok()
}

/// `email_invalid` and `too_many_attempts` keep the player on the email step; anything else is a
/// failure to reach thirdweb.
pub(super) fn send_error_code(raw: &str) -> &'static str {
    let lower = raw.to_lowercase();
    if status_of(raw) == Some(429) {
        "too_many_attempts"
    } else if lower.contains("invalid email")
        || lower.contains("zoderror")
        || lower.contains("invalid_string")
    {
        "email_invalid"
    } else {
        "email_send_failed"
    }
}

/// A rejected code comes from the verify call, an address that already has an account from the
/// link call.
pub(super) fn verify_error_code(raw: &str) -> &'static str {
    let lower = raw.to_lowercase();
    let status = status_of(raw);
    let client_error = status.is_some_and(|s| (400..500).contains(&s));
    if status == Some(429) {
        "too_many_attempts"
    } else if lower.contains("email_complete failed") && client_error {
        "invalid_code"
    } else if lower.contains("link_email failed")
        && (status == Some(409)
            || ["already", "linked", "conflict"]
                .iter()
                .any(|word| lower.contains(word)))
    {
        "email_in_use"
    } else {
        "link_failed"
    }
}
