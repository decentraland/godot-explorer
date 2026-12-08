use ethers_core::types::H160;
use ethers_signers::LocalWallet;
use godot::prelude::*;
use rand::thread_rng;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Instant, UNIX_EPOCH};
use tokio::task::JoinHandle;

use crate::avatars::avatar_type::DclAvatarWireFormat;
use crate::avatars::dcl_user_profile::DclUserProfile;
use crate::comms::profile::UserProfile;
use crate::dcl::scene_apis::RpcResultSender;
use crate::engine::local_task::defer_from_any_thread;
use crate::godot_classes::dcl_global::DclGlobal;
use crate::godot_classes::promise::Promise;
use crate::godot_classes::promise::PromiseDeferred;
use crate::http_request::request_response::RequestResponse;
use dcl_core::hub::{GuestLoginReport, SessionObserver};
use dcl_core::Core;

use super::auth_identity::{
    complete_mobile_auth, create_ephemeral_from_external_signature, create_local_ephemeral,
    generate_ephemeral_for_signing, start_mobile_auth, AUTH_CHAIN_EXPIRATION_SECS,
};
use super::decentraland_auth_server::{do_request, CreateRequest, IdentityStatusError};
use super::ephemeral_auth_chain::EphemeralAuthChain;
use super::identity::{RecoverableAccount, Session, SessionEvent};
use super::remote_wallet::RemoteWallet;
use super::review_login;
use super::signin_verifier::{self, VerifierStore};
use super::thirdweb_flows::{
    perform_delete_guest_account, perform_delete_upgraded_account, perform_email_login,
    perform_link_email, perform_thirdweb_guest_login,
};
use super::thirdweb_guest;
use super::wallet::AsH160;

#[derive(GodotClass)]
#[class(base=Node)]
pub struct DclPlayerIdentity {
    profile: Option<Gd<DclUserProfile>>,

    try_connect_account_handle: Option<JoinHandle<()>>,

    /// `authRequestId` of the browser sign-in this process started, so a cancel can drop its
    /// verifier.
    mobile_auth_request_id: Option<String>,

    /// Set while a scene's `sendAsync` consent webview is open, so scenes cannot stack prompts.
    signing_request_in_flight: Arc<AtomicBool>,

    #[var(pub)]
    pub is_guest: bool,

    /// What the avatar editor changes: committed to `profile` by the core, not by the engine.
    pub(super) mutable_profile: Gd<DclUserProfile>,
    pub(super) mutable_avatar: Gd<DclAvatarWireFormat>,
    pub(super) lambda_url: String,

    base: Base<Node>,
}

/// Mirrors what the core's sign-in flows do to the account into this node's signals, so the
/// engine-side GDScript that reacts to `wallet_connected` (the profile fetch) keeps working.
struct IdentityObserver(InstanceId);

/// Runs `f` on the identity node on the main thread, from any thread.
fn on_main(id: InstanceId, f: impl FnOnce(&mut DclPlayerIdentity) + Send + 'static) {
    defer_from_any_thread(&[], move |_| {
        if let Ok(mut node) = Gd::<DclPlayerIdentity>::try_from_instance_id(id) {
            f(&mut node.bind_mut());
        }
    });
}

impl SessionObserver for IdentityObserver {
    fn session_event(&self, event: &SessionEvent) {
        let event = event.clone();
        on_main(self.0, move |node| match event {
            SessionEvent::WalletConnected {
                address,
                chain_id,
                is_guest,
            } => node.apply_core_wallet(address, chain_id, is_guest),
            SessionEvent::Logout => node.apply_core_logout(),
        });
    }

    fn guest_login(&self, report: &GuestLoginReport) {
        let outcome = if report.success { "success" } else { "failure" };
        let (is_new_user, reason) = (report.is_new_user, report.failure_reason.clone());
        let status = report.http_status.map(i64::from).unwrap_or(-1);
        let duration = report.duration_ms as i64;
        on_main(self.0, move |node| {
            node.signals().guest_login_outcome().emit(
                outcome,
                is_new_user,
                &reason,
                status,
                duration,
            )
        });
    }
}

#[godot_api]
impl INode for DclPlayerIdentity {
    fn init(base: Base<Node>) -> Self {
        // The core may have restored an account before this node existed (the host boots it at
        // launch); `_sync_core_session` announces it once the node is up.
        if let Some(core) = Core::try_get() {
            let node = base.to_init_gd();
            core.hub()
                .add_observer(Arc::new(IdentityObserver(node.instance_id())));
            on_main(node.instance_id(), |node| node.sync_core_session());
        }
        let mutable_profile = DclUserProfile::new_gd();
        let mutable_avatar = mutable_profile.bind().get_avatar();
        Self {
            profile: None,
            base,
            is_guest: false,
            try_connect_account_handle: None,
            mobile_auth_request_id: None,
            mutable_profile,
            mutable_avatar,
            lambda_url: String::new(),
            signing_request_in_flight: Arc::new(AtomicBool::new(false)),
        }
    }

    fn ready(&mut self) {
        self.connect_profile_flow();
    }
}

#[godot_api]
impl DclPlayerIdentity {
    #[signal]
    pub fn logout();

    #[signal]
    pub fn wallet_connected(address: GString, chain_id: i64, is_guest: bool);

    #[signal]
    pub fn profile_changed(new_profile: Gd<DclUserProfile>);

    #[signal]
    pub fn auth_error(error_message: GString);

    /// One per silent thirdweb guest-login attempt, for analytics. `outcome` is
    /// "success" | "failure". On success `failure_reason` is "" and `http_status`
    /// is -1; `is_new_user` says whether a NEW wallet was minted. On failure
    /// `failure_reason` is a stable code (see thirdweb_guest::GuestLoginError)
    /// and `http_status` is the upstream status or -1. `duration_ms` is the
    /// whole attempt's wall-clock time. Emitted deferred from the login task so
    /// GDScript (analytics_controller.gd) can forward it to Segment.
    #[signal]
    pub fn guest_login_outcome(
        outcome: GString,
        is_new_user: bool,
        failure_reason: GString,
        http_status: i64,
        duration_ms: i64,
    );

    fn apply_core_wallet(&mut self, address: String, chain_id: u64, is_guest: bool) {
        self.apply_event(SessionEvent::WalletConnected {
            address,
            chain_id,
            is_guest,
        });
    }

    fn apply_core_logout(&mut self) {
        self.profile = None;
        self.apply_event(SessionEvent::Logout);
    }

    fn sync_core_session(&mut self) {
        let Some(account) = self.with_session(|s| s.recoverable_account()) else {
            return;
        };
        self.apply_event(SessionEvent::WalletConnected {
            address: format!("{:#x}", account.account_address),
            chain_id: account.chain_id,
            is_guest: !account.local_wallet.is_empty(),
        });
    }

    fn try_set_remote_wallet(
        &mut self,
        address_string: &str,
        chain_id: i64,
        ephemeral_auth_chain: &str,
    ) -> bool {
        let address = address_string.as_h160().expect("invalid wallet address");

        let ephemeral_auth_chain = match serde_json::from_str(ephemeral_auth_chain) {
            Ok(p) => p,
            Err(e) => {
                tracing::error!(
                    "error {e} invalid data ephemeral_auth_chain {:?}",
                    ephemeral_auth_chain
                );
                self.run_deferred(|this| {
                    this.error_getting_wallet("Error parsing ephemeral_auth_chain")
                });
                return false;
            }
        };

        let event =
            self.with_session(|s| s.install_remote(address, chain_id as u64, ephemeral_auth_chain));
        self.apply_event(event);
        true
    }

    /// Deferred setter for the thirdweb-guest marker. Run on the main thread
    /// from `async_create_guest_account`'s success branch so the flag flips
    /// only after `try_set_remote_wallet` (also deferred) has installed the
    /// wallet and reset the marker to `false`.
    fn set_thirdweb_guest_flag(&mut self, value: bool) {
        self.with_session(|s| s.is_thirdweb_guest = value);
    }

    /// Whether the active account is a silent persistent thirdweb guest. Gates
    /// the Settings "Upgrade to OTP" affordance from GDScript.
    #[func]
    fn is_thirdweb_guest(&self) -> bool {
        self.with_session(|s| s.is_thirdweb_guest)
    }

    /// Deferred setter for the upgraded marker. Called from the thirdweb thread
    /// after a profiles query (`async_refresh_thirdweb_upgrade_state`) or a
    /// successful email link, so the write lands on the main thread.
    fn set_thirdweb_guest_upgraded_flag(&mut self, value: bool) {
        self.with_session(|s| s.is_thirdweb_guest_upgraded = value);
    }

    /// Whether the active thirdweb guest has already linked a non-`guest` auth
    /// method (email/social). Best-effort cache — call
    /// `async_refresh_thirdweb_upgrade_state` to confirm against thirdweb. Lets
    /// the UI hide the Upgrade affordance for already-upgraded guests.
    #[func]
    fn is_thirdweb_guest_upgraded(&self) -> bool {
        self.with_session(|s| s.is_thirdweb_guest_upgraded)
    }

    fn error_getting_wallet(&mut self, error: &str) {
        tracing::error!("error getting wallet {:?}", error);
        self.signals().auth_error().emit(error);
    }

    /// Creates a random throwaway wallet that lives only as long as the install.
    /// "Disposable" because every cold start mints a brand-new wallet — no
    /// persistence, no recovery. Reserved for dev / hidden behind double-tap
    /// in non-prod. For silent + persistent guest, use `async_create_guest_account`.
    #[func]
    pub fn create_disposable_account(&mut self) {
        let local_wallet = LocalWallet::new(&mut thread_rng());
        let local_wallet_bytes = local_wallet.signer().to_bytes().to_vec();
        let ephemeral_auth_chain = create_local_ephemeral(&local_wallet);
        self.install_local_wallet(local_wallet_bytes.as_slice(), ephemeral_auth_chain);
    }

    /// Silent guest login backed by thirdweb. Returns a Promise that resolves
    /// with the wallet address string on success, or rejects with an error
    /// message. The same `device_anchor_id` always resolves to the same
    /// wallet address — pass the SSAID (Android) / Keychain UUID (iOS), or
    /// leave empty to use the desktop UUID file fallback.
    #[func]
    fn async_create_guest_account(&mut self, device_anchor_id: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();
        let instance_id = self.base().instance_id();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let anchor_input = device_anchor_id.to_string();

        handle.spawn(async move {
            let started = Instant::now();
            let result = perform_thirdweb_guest_login(anchor_input).await;
            let duration_ms = started.elapsed().as_millis() as i64;
            let Some(mut promise) = get_promise() else {
                tracing::error!("thirdweb guest_login: promise dropped");
                return;
            };

            // Reused by both arms to reach the node on the main thread: the
            // success arm installs the wallet, and both emit the analytics signal.
            let mut identity = Gd::<DclPlayerIdentity>::try_from_instance_id(instance_id).ok();

            match result {
                Ok(outcome) => {
                    let address_str = format!("{:#x}", outcome.address);
                    let ephemeral_chain_json = serde_json::to_string(&outcome.chain)
                        .expect("serialize ephemeral auth chain");

                    if let Some(identity) = identity.as_mut() {
                        // Thirdweb wallets are real custodial wallets — same model
                        // as WalletConnect / Apple / Google as far as Decentraland
                        // is concerned. The thirdweb "guest" label is just the auth
                        // method (no social link) and doesn't affect `is_guest`,
                        // which stays reserved for disposable LocalWallet sessions.
                        let address = address_str.clone();
                        let chain = ephemeral_chain_json.clone();
                        let (is_new_user, duration) = (outcome.is_new_user, duration_ms);
                        // Flip the thirdweb-guest marker after the wallet install, which
                        // resets it to `false`: one deferred step keeps them in order.
                        on_main(identity.instance_id(), move |node| {
                            node.try_set_remote_wallet(&address, 1, &chain);
                            node.set_thirdweb_guest_flag(true);
                            node.signals().guest_login_outcome().emit(
                                "success",
                                is_new_user,
                                "",
                                -1,
                                duration,
                            );
                        });
                    }

                    promise.resolve_with_data_deferred(address_str.to_variant());
                }
                Err(e) => {
                    tracing::error!("thirdweb guest_login failed: {:?}", e);
                    if let Some(identity) = identity.as_mut() {
                        let reason = e.reason.to_string();
                        let status = e.http_status.map(i64::from).unwrap_or(-1);
                        let duration = duration_ms;
                        on_main(identity.instance_id(), move |node| {
                            node.signals()
                                .guest_login_outcome()
                                .emit("failure", false, &reason, status, duration);
                        });
                    }
                    promise.reject_deferred(GString::from(&format!("Guest login failed: {}", e)));
                }
            }
        });

        promise
    }

    /// Step 1 of "Upgrade to OTP": sends a one-time code to `email`. No token
    /// is needed. Resolves with `true` on success, rejects with a friendly
    /// message otherwise. Only meaningful when `is_thirdweb_guest()` is true.
    #[func]
    fn async_link_email_start(&mut self, email: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let email = email.to_string();

        handle.spawn(async move {
            // The App Review account has no reachable mailbox, so its code comes
            // from mobile-bff instead of a thirdweb email. Every other address
            // takes the normal path.
            let result = if review_login::is_review_email(&email) {
                review_login::send_code(&email).await
            } else {
                thirdweb_guest::email_initiate(&email).await
            };
            let Some(mut promise) = get_promise() else {
                tracing::error!("thirdweb email_initiate: promise dropped");
                return;
            };

            match result {
                Ok(()) => {
                    promise.resolve_with_data_deferred(true.to_variant());
                }
                Err(e) => {
                    tracing::error!("thirdweb email_initiate failed: {:?}", e);
                    promise.reject_deferred(GString::from(&format!("Could not send code: {}", e)));
                }
            }
        });

        promise
    }

    /// Step 2 of "Upgrade to OTP": verifies the `code`, then links the email
    /// identity into the existing guest wallet so the SAME address becomes
    /// email-recoverable. `device_anchor_id` is used to refresh the guest JWT
    /// (the persisted one may be expired) — pass the same value the lobby uses.
    /// Resolves with the (unchanged) guest wallet address string on success.
    #[func]
    fn async_link_email_verify(
        &mut self,
        email: GString,
        code: GString,
        device_anchor_id: GString,
    ) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();
        let instance_id = self.base().instance_id();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let email = email.to_string();
        let code = code.to_string();
        let anchor = device_anchor_id.to_string();

        if review_login::is_review_email(&email) {
            // The App Review account signs in directly (see `review_login`); there is
            // no guest wallet to merge it into, and thirdweb has never heard of its
            // fixed code. Say so here instead of dead-ending on a thirdweb rejection.
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("This account signs in from the Sign in with Email screen.".into());
            return promise;
        }

        handle.spawn(async move {
            let result = perform_link_email(anchor, email, code).await;
            let Some(mut promise) = get_promise() else {
                tracing::error!("thirdweb link_email: promise dropped");
                return;
            };

            match result {
                Ok(address) => {
                    // The guest now has an email linked — it's upgraded. Update
                    // the cached marker so the UI hides the affordance without a
                    // round trip to re-query profiles.
                    on_main(instance_id, |node| {
                        node.set_thirdweb_guest_upgraded_flag(true)
                    });
                    promise.resolve_with_data_deferred(format!("{:#x}", address).to_variant());
                }
                Err(e) => {
                    tracing::error!("thirdweb link_email failed: {:?}", e);
                    promise
                        .reject_deferred(GString::from(&format!("Could not verify code: {}", e)));
                }
            }
        });

        promise
    }

    /// Native email login: verifies the OTP `code` sent to `email`, then mints
    /// a local ephemeral keypair and delegates signing to the email wallet.
    /// Unlike `async_link_email_verify` (which merges the email into an existing
    /// guest), this signs in directly as the email identity — no guest session is
    /// required or created. Resolves with the email wallet address string on
    /// success; rejects with a human-readable error otherwise.
    #[func]
    fn async_login_email_verify(&mut self, email: GString, code: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();
        let instance_id = self.base().instance_id();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let email = email.to_string();
        let code = code.to_string();

        handle.spawn(async move {
            let result = if review_login::is_review_email(&email) {
                review_login::verify_code(&email, &code).await
            } else {
                perform_email_login(email, code).await
            };
            let Some(mut promise) = get_promise() else {
                tracing::warn!("thirdweb email_login: promise dropped");
                return;
            };

            match result {
                Ok((address, ephemeral_auth_chain)) => {
                    let address_str = format!("{:#x}", address);
                    let ephemeral_chain_json = serde_json::to_string(&ephemeral_auth_chain)
                        .expect("serialize ephemeral auth chain");

                    let address = address_str.clone();
                    on_main(instance_id, move |node| {
                        node.try_set_remote_wallet(&address, 1, &ephemeral_chain_json);
                    });

                    promise.resolve_with_data_deferred(address_str.to_variant());
                }
                Err(e) => {
                    tracing::warn!("thirdweb email_login failed: {:?}", e);
                    promise
                        .reject_deferred(GString::from(&format!("Could not verify code: {}", e)));
                }
            }
        });

        promise
    }

    /// Queries thirdweb for the account's linked auth methods and refreshes the
    /// cached `is_thirdweb_guest_upgraded` flag. Resolves with `true` when the
    /// guest already has a non-`guest` profile (email/social), `false` when it
    /// only has the silent id-login. Re-derives a fresh guest token from the
    /// device anchor so the query is authorized even if the persisted token aged
    /// out. Rejects on network error — the caller should keep the last-known
    /// state rather than assume "not upgraded".
    #[func]
    fn async_refresh_thirdweb_upgrade_state(&mut self, device_anchor_id: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();
        let instance_id = self.base().instance_id();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let anchor_input = device_anchor_id.to_string();

        handle.spawn(async move {
            let result = async {
                let session = thirdweb_guest::refresh_guest_session(&anchor_input).await?;
                let types = thirdweb_guest::get_linked_profile_types(&session.token).await?;
                Ok::<bool, anyhow::Error>(thirdweb_guest::account_is_upgraded(&types))
            }
            .await;

            let Some(mut promise) = get_promise() else {
                return;
            };

            match result {
                Ok(upgraded) => {
                    on_main(instance_id, move |node| {
                        node.set_thirdweb_guest_upgraded_flag(upgraded)
                    });
                    promise.resolve_with_data_deferred(upgraded.to_variant());
                }
                Err(e) => {
                    tracing::warn!("thirdweb refresh upgrade state failed: {:?}", e);
                    promise.reject_deferred(GString::from(&format!(
                        "Could not check upgrade state: {}",
                        e
                    )));
                }
            }
        });

        promise
    }

    /// Deletes the current thirdweb guest account server-side by unlinking its
    /// sole `guest` profile (issue #2335). For a non-upgraded guest the silent
    /// id-login is the only identity, so removing it deletes the thirdweb user,
    /// which frees the deterministic `sessionId` → the next `guest_login` from
    /// the same device anchor mints a BRAND-NEW wallet. A fresh guest JWT is
    /// re-derived from the anchor so the unlink is authorized even if the
    /// persisted token aged out.
    ///
    /// Best-effort: resolves `true` on success, `false` on failure — it never
    /// rejects — so the GDScript caller can always continue to wipe local
    /// storage and sign out regardless of the network outcome. Only call this
    /// for a confirmed non-upgraded guest; `unlink_guest_profile` additionally
    /// refuses if any non-`guest` profile is linked, as a safety net.
    #[func]
    fn async_delete_guest_account(&mut self, device_anchor_id: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let anchor = device_anchor_id.to_string();

        handle.spawn(async move {
            let result = perform_delete_guest_account(anchor).await;
            let Some(mut promise) = get_promise() else {
                tracing::error!("thirdweb delete_guest: promise dropped");
                return;
            };

            match result {
                Ok(()) => {
                    tracing::info!("thirdweb delete_guest: guest account deleted");
                    promise.resolve_with_data_deferred(true.to_variant());
                }
                Err(e) => {
                    // Non-fatal: the caller wipes local state + signs out anyway.
                    tracing::warn!("thirdweb delete_guest failed (non-fatal): {:?}", e);
                    promise.resolve_with_data_deferred(false.to_variant());
                }
            }
        });

        promise
    }

    /// Like `async_delete_guest_account` but for an **upgraded** guest: unlinks
    /// BOTH the `guest` and the linked `email` profile (double unlink), fully
    /// deleting the recoverable thirdweb user rather than merely stripping it
    /// back to a bare guest. A fresh guest JWT is re-derived from the anchor (a
    /// guest login on an upgraded account returns that same user's token).
    ///
    /// This bypasses the `unlink_guest_profile` safety refusal, so it MUST only
    /// be called behind the non-prod + `enable-upgraded-deletion` deeplink gate
    /// (enforced in GDScript). Best-effort: resolves `true` on success, `false`
    /// on failure — it never rejects — so the caller can still wipe local
    /// storage and sign out regardless of the network outcome.
    #[func]
    fn async_delete_upgraded_account(&mut self, device_anchor_id: GString) -> Gd<Promise> {
        let (promise, get_promise) = Promise::make_to_async();

        let Some(handle) = Core::try_handle() else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
            return promise;
        };

        let anchor = device_anchor_id.to_string();

        handle.spawn(async move {
            let result = perform_delete_upgraded_account(anchor).await;
            let Some(mut promise) = get_promise() else {
                tracing::error!("thirdweb delete_upgraded: promise dropped");
                return;
            };

            match result {
                Ok(()) => {
                    tracing::info!("thirdweb delete_upgraded: upgraded account deleted");
                    promise.resolve_with_data_deferred(true.to_variant());
                }
                Err(e) => {
                    // Non-fatal: the caller wipes local state + signs out anyway.
                    tracing::warn!("thirdweb delete_upgraded failed (non-fatal): {:?}", e);
                    promise.resolve_with_data_deferred(false.to_variant());
                }
            }
        });

        promise
    }

    #[func]
    fn try_connect_account(&mut self) {
        let Some(handle) = Core::try_handle() else {
            panic!("tokio runtime not initialized")
        };

        let instance_id = self.base().instance_id();
        let sender = DclGlobal::singleton()
            .bind()
            .get_dcl_tokio_rpc()
            .bind()
            .get_sender();

        let try_connect_account_handle = handle.spawn(async move {
            let wallet = RemoteWallet::with_auth_identity(sender).await;
            let Ok(this) = Gd::<DclPlayerIdentity>::try_from_instance_id(instance_id) else {
                return;
            };

            match wallet {
                Ok((wallet, ephemeral_auth_chain)) => {
                    let ephemeral_auth_chain_json_str =
                        serde_json::to_string(&ephemeral_auth_chain)
                            .expect("serialize ephemeral auth chain");

                    let address = format!("{:#x}", wallet.address());
                    let chain_id = wallet.chain_id() as i64;
                    on_main(this.instance_id(), move |node| {
                        node.try_set_remote_wallet(
                            &address,
                            chain_id,
                            &ephemeral_auth_chain_json_str,
                        );
                    });
                }
                Err(err) => {
                    tracing::error!("error getting wallet {:?}", err);
                    on_main(this.instance_id(), |node| {
                        node.error_getting_wallet("Unknown error")
                    });
                }
            }
        });

        self.try_connect_account_handle = Some(try_connect_account_handle);
    }

    #[func]
    fn abort_try_connect_account(&mut self) {
        if let Some(handle) = self.try_connect_account_handle.take() {
            handle.abort();
        }
        self.with_session(|s| s.abort_connect());
        if let Some(auth_request_id) = self.mobile_auth_request_id.take() {
            VerifierStore::new(Core::get().data_dir()).remove_pending(&auth_request_id);
        }
    }

    /// Starts mobile auth flow. Opens browser and returns immediately.
    /// The app should wait for a deep link with signin identity ID,
    /// then call complete_mobile_connect_account with that ID.
    #[func]
    fn start_mobile_connect_account(
        &mut self,
        provider: GString,
        user_id: GString,
        session_id: GString,
    ) {
        self.with_session(|s| s.begin_mobile_auth());

        let Some(handle) = Core::try_handle() else {
            panic!("tokio runtime not initialized")
        };

        let auth_request_id = VerifierStore::new(Core::get().data_dir())
            .add_pending(signin_verifier::create_verifier());
        if auth_request_id.is_none() {
            tracing::warn!(
                "signin_verifier: could not persist the verifier, opening /auth/mobile without authRequestId"
            );
        }
        self.mobile_auth_request_id = auth_request_id.clone();

        let instance_id = self.base().instance_id();
        let sender = DclGlobal::singleton()
            .bind()
            .get_dcl_tokio_rpc()
            .bind()
            .get_sender();

        let provider = if provider.is_empty() {
            None
        } else {
            Some(provider.to_string())
        };
        let user_id = if user_id.is_empty() {
            None
        } else {
            Some(user_id.to_string())
        };
        let session_id = if session_id.is_empty() {
            None
        } else {
            Some(session_id.to_string())
        };

        handle.spawn(async move {
            let result =
                start_mobile_auth(sender, provider, user_id, session_id, auth_request_id).await;
            let Ok(mut this) = Gd::<DclPlayerIdentity>::try_from_instance_id(instance_id) else {
                return;
            };

            match result {
                Ok(pending) => {
                    tracing::info!("Mobile auth started, waiting for deep link");
                    let () = pending;
                    this.bind_mut()
                        .with_session(|s| s.set_pending_mobile_auth());
                }
                Err(err) => {
                    tracing::error!("Error starting mobile auth: {:?}", err);
                    let message = format!("Mobile auth error: {}", err);
                    on_main(this.instance_id(), move |node| {
                        node.error_getting_wallet(&message)
                    });
                }
            }
        });
    }

    /// Completes mobile auth flow using the identity ID received via deep link.
    /// Should be called when app receives deep link `decentraland://open?signin=${identityId}`
    ///
    /// Deliberately NOT gated on `pending_mobile_auth` (#2644). That flag lives only in
    /// this process's memory, so an OS kill while the user is in the browser wipes it and
    /// the deep link comes back to a cold start — where refusing to complete threw away a
    /// sign-in the user had already finished. The flag also carries no data (`Option<()>`):
    /// everything needed is behind `complete_mobile_auth(identity_id)`, and an invalid or
    /// expired id already fails there with a real error.
    #[func]
    fn complete_mobile_connect_account(&mut self, identity_id: GString, auth_request_id: GString) {
        self.with_session(|s| s.take_pending_mobile_auth());

        let Some(handle) = Core::try_handle() else {
            panic!("tokio runtime not initialized")
        };

        let instance_id = self.base().instance_id();
        let identity_id = identity_id.to_string();
        let attempt = self.with_session(|s| s.mobile_auth_attempt());
        let store = VerifierStore::new(Core::get().data_dir());
        // Foreign ids are dropped by the deep-link router before this; one cancelled since then
        // is fetched without the header and the server decides.
        let pending = match store.select_pending(&auth_request_id.to_string()) {
            signin_verifier::Selection::Use(pending) => Some(pending),
            signin_verifier::Selection::Foreign => None,
        };
        let used_auth_request_id = pending.as_ref().map(|p| p.auth_request_id.clone());

        let complete_handle = handle.spawn(async move {
            let result = complete_mobile_auth(identity_id, pending.map(|p| p.verifier)).await;
            let status = result
                .as_ref()
                .err()
                .and_then(|e| e.downcast_ref::<IdentityStatusError>())
                .map(|e| e.0);
            // Transport errors and 5xx keep the verifier: the auth page can send the link again.
            if let Some(id) = used_auth_request_id
                .filter(|_| result.is_ok() || signin_verifier::is_terminal_status(status))
            {
                store.remove_pending(&id);
            }
            let Ok(this) = Gd::<DclPlayerIdentity>::try_from_instance_id(instance_id) else {
                return;
            };

            match result {
                Ok((ephemeral_auth_chain, chain_id)) => {
                    let address = ephemeral_auth_chain.signer();
                    let ephemeral_auth_chain_json_str =
                        serde_json::to_string(&ephemeral_auth_chain)
                            .expect("serialize ephemeral auth chain");

                    let address = format!("{:#x}", address);
                    on_main(this.instance_id(), move |node| {
                        node.mobile_auth_completed(
                            attempt,
                            &address,
                            chain_id as i64,
                            &ephemeral_auth_chain_json_str,
                        )
                    });
                }
                Err(err) => {
                    tracing::error!("Error completing mobile auth: {:?}", err);
                    let message = if status == Some(401) {
                        "AUTH_SIGN_IN_OTHER_REQUEST".to_string()
                    } else {
                        format!("Mobile auth completion error: {}", err)
                    };
                    on_main(this.instance_id(), move |node| {
                        node.mobile_auth_failed(attempt, &message)
                    });
                }
            }
        });

        // Abort rather than drop: dropping a tokio JoinHandle detaches the task.
        if let Some(previous) = self.try_connect_account_handle.replace(complete_handle) {
            previous.abort();
        }
    }

    /// Main-thread landing for a completed mobile sign-in, guarded by the attempt token so a
    /// result the user cancelled is discarded instead of applied.
    fn mobile_auth_completed(
        &mut self,
        attempt: u32,
        address: &str,
        chain_id: i64,
        ephemeral_auth_chain: &str,
    ) {
        if !self.with_session(|s| s.is_current_mobile_attempt(attempt)) {
            tracing::info!("Discarding a completed mobile sign-in: attempt was retired");
            return;
        }
        self.try_set_remote_wallet(address, chain_id, ephemeral_auth_chain);
    }

    /// Same guard for the failure arm: a cancelled attempt must not surface an error over
    /// whatever screen the user moved on to.
    fn mobile_auth_failed(&mut self, attempt: u32, error_message: &str) {
        if !self.with_session(|s| s.is_current_mobile_attempt(attempt)) {
            tracing::info!("Discarding a failed mobile sign-in: attempt was retired");
            return;
        }
        let message = error_message.to_string();
        self.run_deferred(move |this| this.error_getting_wallet(&message));
    }

    /// Returns true if there's a pending mobile auth waiting for deep link
    #[func]
    fn has_pending_mobile_auth(&self) -> bool {
        self.with_session(|s| s.has_pending_mobile_auth())
    }

    /// True if the user cancelled a browser sign-in in this process.
    #[func]
    fn was_mobile_auth_cancelled(&self) -> bool {
        self.with_session(|s| s.was_mobile_auth_cancelled())
    }

    /// Generates ephemeral identity data for external signing (e.g., WalletConnect).
    /// Returns a Dictionary with:
    /// - "message": The message to be signed by the wallet
    /// - "ephemeral_private_key": PackedByteArray of the ephemeral private key
    /// - "expiration_timestamp": Unix timestamp (seconds) when the auth expires
    #[func]
    fn generate_ephemeral_for_signing(&self) -> VarDictionary {
        let (ephemeral_message, signing_key_bytes, expiration) =
            generate_ephemeral_for_signing(AUTH_CHAIN_EXPIRATION_SECS);

        let expiration_timestamp = expiration
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let mut dict = VarDictionary::new();
        let _ = dict.insert("message", &ephemeral_message.to_variant());
        let _ = dict.insert(
            "ephemeral_private_key",
            &PackedByteArray::from(signing_key_bytes.as_slice()).to_variant(),
        );
        let _ = dict.insert("expiration_timestamp", &expiration_timestamp.to_variant());
        dict
    }

    /// Completes WalletConnect authentication using an externally-signed message.
    /// This should be called after getting a signature from a native wallet app.
    ///
    /// # Arguments
    /// * `signer_address` - The wallet address that signed the message (0x...)
    /// * `signature` - The signature hex string from the wallet
    /// * `ephemeral_private_key` - The ephemeral private key from generate_ephemeral_for_signing
    /// * `expiration_timestamp` - Unix timestamp from generate_ephemeral_for_signing
    /// * `original_message` - The exact message that was signed by the wallet
    ///
    /// # Returns
    /// true if authentication was successful, false otherwise
    #[func]
    fn try_set_walletconnect_auth(
        &mut self,
        signer_address: GString,
        signature: GString,
        ephemeral_private_key: PackedByteArray,
        expiration_timestamp: i64,
        original_message: GString,
    ) -> bool {
        let expiration = std::time::SystemTime::UNIX_EPOCH
            + std::time::Duration::from_secs(expiration_timestamp as u64);

        match create_ephemeral_from_external_signature(
            &signer_address.to_string(),
            &signature.to_string(),
            ephemeral_private_key.as_slice(),
            expiration,
            &original_message.to_string(),
        ) {
            Ok(ephemeral_auth_chain) => {
                let address = ephemeral_auth_chain.signer();
                let event =
                    self.with_session(|s| s.install_walletconnect(address, ephemeral_auth_chain));
                self.apply_event(event);

                tracing::info!("WalletConnect auth successful for address: {:#x}", address);
                true
            }
            Err(e) => {
                tracing::error!("WalletConnect auth failed: {}", e);
                let message = format!("WalletConnect auth error: {}", e);
                self.run_deferred(move |this| this.error_getting_wallet(&message));
                false
            }
        }
    }

    #[func]
    fn try_recover_account(&mut self, dict: VarDictionary) -> bool {
        let Some(account_address) = dict.get("account_address") else {
            return false;
        };
        let Some(chain_id) = dict.get("chain_id") else {
            return false;
        };
        let Some(ephemeral_auth_chain_str) = dict.get("ephemeral_auth_chain") else {
            return false;
        };
        let local_wallet = dict
            .get("local_wallet")
            .unwrap_or(PackedByteArray::new().to_variant());

        let Some(account_address) = account_address.to_string().as_h160() else {
            return false;
        };
        let Ok(chain_id) = chain_id.try_to::<i64>().map(|c| c as u64) else {
            return false;
        };
        let Ok(ephemeral_auth_chain) = serde_json::from_str::<EphemeralAuthChain>(
            ephemeral_auth_chain_str.to_string().as_str(),
        ) else {
            return false;
        };
        let Ok(local_wallet_bytes) = local_wallet.try_to::<PackedByteArray>() else {
            return false;
        };

        let is_local = !local_wallet_bytes.is_empty();
        let account = RecoverableAccount {
            account_address,
            chain_id,
            ephemeral_auth_chain,
            local_wallet: local_wallet_bytes.as_slice().to_vec(),
        };
        let Some(event) = self.with_session(|s| s.recover(account)) else {
            return false;
        };
        self.apply_event(event);
        if is_local {
            self.profile = None;
        }
        true
    }

    #[func]
    pub fn get_recover_account_to(&self, mut dict: VarDictionary) -> bool {
        let Some(account) = self.with_session(|s| s.recoverable_account()) else {
            return false;
        };

        if !account.local_wallet.is_empty() {
            let _ = dict.insert(
                "local_wallet",
                &PackedByteArray::from(account.local_wallet.as_slice()).to_variant(),
            );
        }

        let _ = dict.insert("account_address", &self.get_address_str().to_variant());
        let _ = dict.insert("chain_id", &(account.chain_id as i64).to_variant());
        let _ = dict.insert(
            "ephemeral_auth_chain",
            &serde_json::to_string(&account.ephemeral_auth_chain)
                .expect("serialize ephemeral auth chain")
                .to_variant(),
        );

        true
    }

    #[func]
    pub fn get_profile_or_null(&self) -> Option<Gd<DclUserProfile>> {
        self.profile.clone()
    }

    #[func]
    pub fn set_default_profile(&mut self) {
        let mut profile = UserProfile::default();
        profile.content.user_id = Some(self.get_address_str().to_string());
        profile.content.eth_address = self.get_address_str().to_string();
        let profile = DclUserProfile::from_gd(profile);
        self.profile = Some(profile.clone());
        tracing::info!("profile > set default profile",);

        self.run_deferred(move |this| this.signals().profile_changed().emit(&profile));
    }

    #[func]
    pub fn set_random_profile(&mut self) {
        let mut profile = UserProfile::randomize();
        profile.content.user_id = Some(self.get_address_str().to_string());
        profile.content.eth_address = self.get_address_str().to_string();
        let profile = DclUserProfile::from_gd(profile);
        self.profile = Some(profile.clone());
        tracing::info!("profile > set random profile",);

        self.run_deferred(move |this| this.signals().profile_changed().emit(&profile));
    }

    #[func]
    pub fn set_profile(&mut self, profile: Gd<DclUserProfile>) {
        self.profile = Some(profile.clone());
        tracing::info!("profile > set profile func",);

        self.run_deferred(move |this| this.signals().profile_changed().emit(&profile));
    }

    /// GDScript-callable logout used by the sign-out flow to fully forget the
    /// current identity (issue #1658). A bare `logout()` can't be called from
    /// GDScript because the name is taken by the `logout` signal, and the
    /// internal `logout()` fn is comms-only — so expose an explicitly-named
    /// entry point. Clears wallet/ephemeral/profile and emits `logout`.
    #[func]
    pub fn clear_identity(&mut self) {
        self.logout();
    }

    #[func]
    pub fn get_address_str(&self) -> GString {
        GString::from(&self.with_session(|s| s.address_string()))
    }

    #[func]
    pub fn async_get_ephemeral_auth_chain(&self) -> Gd<Promise> {
        let promise = Promise::new_alloc();

        if let Some(ephemeral_auth_chain) = self.try_get_ephemeral_auth_chain() {
            let auth_chain_str =
                serde_json::to_string(&ephemeral_auth_chain).unwrap_or_else(|_| "{}".to_string());
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .resolve_with_data(auth_chain_str.to_variant());
        } else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("No ephemeral auth chain available".into());
        }

        promise
    }

    pub fn get_ephemeral_auth_chain(&self) -> Option<EphemeralAuthChain> {
        self.try_get_ephemeral_auth_chain()
    }

    #[func]
    pub fn async_get_identity_headers(
        &self,
        uri: GString,
        metadata: GString,
        method: GString,
    ) -> Gd<Promise> {
        let promise = Promise::new_alloc();
        let promise_instance_id = promise.instance_id();

        // Check ephemeral auth chain before spawning
        let Some(ephemeral_auth_chain) = self.try_get_ephemeral_auth_chain() else {
            tracing::error!("ephemeral auth chain not initialized");
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Ephemeral auth chain not initialized".into());
            return promise;
        };

        if let Some(handle) = Core::try_handle() {
            let uri = match http::Uri::try_from(uri.to_string().as_str()) {
                Ok(uri) => uri,
                Err(e) => {
                    tracing::error!("Invalid URI: {}", e);
                    let mut promise_clone = promise.clone();
                    promise_clone
                        .bind_mut()
                        .reject(GString::from(&format!("Invalid URI: {}", e)));
                    return promise;
                }
            };

            let method = method.to_string();
            let metadata = metadata.to_string();
            handle.spawn(async move {
                // Parse metadata from string to JSON value
                let metadata_json = if metadata.is_empty() {
                    serde_json::Value::Null
                } else {
                    match serde_json::from_str(&metadata) {
                        Ok(json) => json,
                        Err(e) => {
                            tracing::error!("Failed to parse metadata as JSON: {}", e);
                            let Ok(mut promise) =
                                Gd::<Promise>::try_from_instance_id(promise_instance_id)
                            else {
                                tracing::error!("error getting promise");
                                return;
                            };
                            promise.reject_deferred(GString::from(&format!(
                                "Invalid metadata JSON: {}",
                                e
                            )));
                            return;
                        }
                    }
                };

                let headers = super::wallet::sign_request(
                    method.as_str(),
                    &uri,
                    &ephemeral_auth_chain,
                    metadata_json,
                )
                .await;

                let mut dict = VarDictionary::default();
                for (key, value) in headers {
                    dict.set(key, value);
                }

                let Ok(mut promise) = Gd::<Promise>::try_from_instance_id(promise_instance_id)
                else {
                    tracing::error!("error getting promise");
                    return;
                };

                promise.resolve_with_data_deferred(dict.to_variant());
            });
        } else {
            let mut promise_clone = promise.clone();
            promise_clone
                .bind_mut()
                .reject("Tokio runtime not initialized".into());
        }

        promise
    }

    #[func]
    pub(super) fn _update_profile_from_lambda(&mut self, response: Gd<RequestResponse>) -> bool {
        let base_url = DclGlobal::singleton()
            .bind()
            .get_realm()
            .bind()
            .get_profile_content_url()
            .to_string();

        let request_response = response.bind();

        match UserProfile::from_lambda_response(&request_response, base_url.as_str()) {
            Ok(profile) => {
                // Never replace the local profile with an OLDER copy. Every realm change
                // re-fetches the profile (PlayerIdentity._on_realm_changed) and the lambda
                // can still serve the pre-deploy version right after the user saved an
                // avatar change — applying it would revert the just-equipped wearables
                // (#2489). Mirrors the peer-profile version guard in message_processor.
                // Returns true: a stale response is handled, not a parse failure (false
                // would make the GDScript caller reset to the default profile).
                if let Some(current) = self.profile.as_ref() {
                    let current_version = current.bind().inner.version;
                    if profile.version < current_version {
                        tracing::warn!(
                            "profile > ignoring stale lambda profile v{} (local is v{})",
                            profile.version,
                            current_version
                        );
                        return true;
                    }
                }

                let new_profile = DclUserProfile::from_gd(profile);
                self.profile = Some(new_profile.clone());
                tracing::info!("profile > set profile from lambda",);

                self.run_deferred(move |this| this.signals().profile_changed().emit(&new_profile));
                true
            }
            Err(e) => {
                tracing::error!("error updating profile {:?}", e);
                false
            }
        }
    }
}

impl DclPlayerIdentity {
    /// The account state lives in the core, which the sign-in flows also drive.
    fn with_session<R>(&self, f: impl FnOnce(&mut Session) -> R) -> R {
        Core::get().with_session(f)
    }

    /// Emits the signal for a session event on the main thread and mirrors `is_guest`.
    fn apply_event(&mut self, event: SessionEvent) {
        match event {
            SessionEvent::WalletConnected {
                address,
                chain_id,
                is_guest,
            } => {
                self.run_deferred(move |this| {
                    this.signals()
                        .wallet_connected()
                        .emit(&address, chain_id as i64, is_guest)
                });
                self.is_guest = is_guest;
            }
            SessionEvent::Logout => {
                self.run_deferred(move |this| this.signals().logout().emit());
            }
        }
    }

    fn install_local_wallet(&mut self, bytes: &[u8], ephemeral_auth_chain: EphemeralAuthChain) {
        match self.with_session(|s| s.install_local(bytes, ephemeral_auth_chain)) {
            Ok(event) => {
                self.apply_event(event);
                self.profile = None;
            }
            Err(e) => tracing::error!("invalid local wallet key: {e}"),
        }
    }

    pub fn try_get_ephemeral_auth_chain(&self) -> Option<EphemeralAuthChain> {
        self.with_session(|s| s.ephemeral_auth_chain().cloned())
    }

    pub fn clone_profile(&self) -> Option<UserProfile> {
        self.profile.as_ref().map(|v| v.bind().inner.clone())
    }

    pub fn try_get_address(&self) -> Option<H160> {
        self.with_session(|s| s.try_address())
    }

    pub fn get_address(&self) -> H160 {
        self.try_get_address().expect("wallet not initialized")
    }

    // is not exposed to godot, because it should only be called by comms
    pub fn logout(&mut self) {
        let Some(event) = self.with_session(|s| s.logout()) else {
            return;
        };
        self.profile = None;
        self.apply_event(event);
    }

    pub fn send_async(
        &self,
        mut body: CreateRequest,
        response: RpcResultSender<Result<serde_json::Value, String>>,
    ) {
        let url_sender = DclGlobal::singleton()
            .bind()
            .get_dcl_tokio_rpc()
            .bind()
            .get_sender();
        let Some(auth_chain) = self.try_get_ephemeral_auth_chain() else {
            response.send(Err("no identity".to_string()));
            return;
        };
        body.auth_chain = Some(auth_chain.auth_chain().clone());

        if self
            .signing_request_in_flight
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            response.send(Err("another signing request is pending".to_string()));
            return;
        }
        let in_flight = self.signing_request_in_flight.clone();
        if let Some(handle) = Core::try_handle() {
            handle.spawn(async move {
                let result = do_request(body, url_sender).await.map(|(_, result)| result);
                in_flight.store(false, Ordering::Release);
                response.send(result.map_err(|err| err.to_string()));
            });
        } else {
            in_flight.store(false, Ordering::Release);
        }
    }
}
