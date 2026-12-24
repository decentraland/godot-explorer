//! Deep links: routes one with the pure router, then does the parts that belong to the account
//! (finishing a browser sign-in, resuming one parked by a cold start) and the log filter. What is
//! left (navigation, settings the engine owns, analytics) goes back to the shell.

use std::sync::Arc;

use crate::{
    app::State,
    deep_link::parse_deep_link,
    deep_link_route::AuthSnapshot,
    deep_link_route::{
        ConfigParam, DeepLinkRouter, Effect, MonotonicClock, PendingSignIn, RouteContext, Routed,
        StartKind,
    },
    Platform,
};

use super::Hub;

/// The result of routing one link.
pub struct LinkOutcome {
    pub routed: Routed,
    /// A browser sign-in the caller must finish now with `complete_browser`.
    pub complete_sign_in: Option<PendingSignIn>,
}

/// Aims the services at the gateway of the link that launched the app. Here and not only in the
/// engine: a sign-in can open the browser before the engine starts. `--gateway` wins.
fn select_link_gateway(url: &str) {
    if crate::env::gateway().is_some() {
        return;
    }
    let gateway = parse_deep_link(url).and_then(|l| crate::env::allowed_gateway(&l.gateway));
    if let Some(gateway) = gateway {
        crate::env::set_gateway(gateway);
    }
}

impl Hub {
    pub(super) fn new_router(clock: Arc<dyn MonotonicClock>) -> DeepLinkRouter {
        DeepLinkRouter::new(clock)
    }

    fn route_context(&self, platform: Platform) -> RouteContext {
        let (signed_out, in_flow) = self.with_app(|app| {
            (
                matches!(app.state(), State::SignedOut),
                matches!(app.state(), State::SigningIn { .. }),
            )
        });
        let (pending, cancelled, connected) = self.with_session(|s| {
            (
                s.has_pending_mobile_auth(),
                s.was_mobile_auth_cancelled(),
                s.try_address().is_some(),
            )
        });
        RouteContext {
            real_mobile: platform != Platform::Desktop,
            production: self.production.load(std::sync::atomic::Ordering::Relaxed),
            current_dclenv: crate::env::get_environment().suffix().to_string(),
            dclenv_explicit: false,
            marketplace_awaiting_return: false,
            auth: AuthSnapshot {
                sign_in_cancelled: cancelled && (signed_out || in_flow),
                pending_mobile_auth: pending,
                wallet_connected: connected,
            },
            pending_auth_requests: self.verifiers.pending_ids(),
        }
    }

    pub fn route_deep_link(&self, url: &str, start: StartKind, platform: Platform) -> LinkOutcome {
        let context = self.route_context(platform);
        if matches!(start, StartKind::Cold) && !context.production {
            select_link_gateway(url);
        }
        let mut routed = self
            .router
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .handle(url, start, &context);

        let mut complete_sign_in = None;
        let mut rest = Vec::with_capacity(routed.effects.len());
        for effect in routed.effects.drain(..) {
            match effect {
                Effect::CompleteMobileSignIn { identity_id } => {
                    let auth_request_id = parse_deep_link(url)
                        .and_then(|link| {
                            link.params
                                .into_iter()
                                .rfind(|(key, _)| key == "authRequestId")
                        })
                        .map(|(_, value)| value)
                        .unwrap_or_default();
                    complete_sign_in = Some(PendingSignIn {
                        identity_id,
                        auth_request_id,
                    })
                }
                Effect::SignInParked => {
                    complete_sign_in = complete_sign_in.or_else(|| self.resume_parked_sign_in());
                }
                Effect::Config {
                    param: ConfigParam::RustLog { filter },
                } => {
                    if let Err(e) = crate::logging::set_filter(&filter) {
                        tracing::warn!("deep link log filter: {e}");
                    }
                }
                Effect::Config {
                    param: ConfigParam::EnableUpgradedDeletion,
                } => self.allow_upgraded_deletion(),
                Effect::Config {
                    param: ConfigParam::ControlsFtueShow,
                } => crate::ftue::force_controls(),
                Effect::Config {
                    param: ConfigParam::FtueTutorialStart,
                } => crate::ftue::force_tutorial(),
                Effect::Config {
                    param: ConfigParam::FakeOwnedWearables { urns },
                } => crate::avatar::set_fake_owned(urns),
                Effect::Config {
                    param: ConfigParam::DisableProfileDeploy,
                } => crate::profile::global().set_deploy_disabled(true),
                // The shell also hears it: a preview launch signs in silently.
                Effect::SetPreviewUrl { url } => {
                    self.with_app(|app| {
                        app.control(crate::app::Control::SetPreviewUrl { url: url.clone() })
                    });
                    rest.push(Effect::SetPreviewUrl { url });
                }
                other => rest.push(other),
            }
        }
        routed.effects = rest;
        LinkOutcome {
            routed,
            complete_sign_in,
        }
    }

    /// The identity of a sign-in a cold start parked, if the user is signed out to take it. Called
    /// again after boot, since the link can arrive before the saved account was looked up.
    pub fn resume_parked_sign_in(&self) -> Option<PendingSignIn> {
        if !matches!(self.with_app(|app| app.state().clone()), State::SignedOut) {
            return None;
        }
        self.router
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take_pending_signin()
    }
}
