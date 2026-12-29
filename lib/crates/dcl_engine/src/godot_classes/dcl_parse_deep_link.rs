use godot::prelude::*;

use crate::deep_link;

#[derive(GodotClass)]
#[class(base=RefCounted)]
pub struct DclParseDeepLink {
    #[var(pub)]
    pub location: Vector2i,

    #[var(pub)]
    pub realm: GString,

    /// Preview URL for hot reloading (e.g., http://192.168.0.55:8000)
    /// When set, skips lobby and enables preview mode with WebSocket hot reload
    #[var(pub)]
    pub preview: GString,

    /// Dynamic scene loading mode (deep link param: dynamic-scene-loading=true)
    /// When true, uses continuous scene loading/unloading without terrain generation.
    /// Works for any realm including Genesis City.
    #[var(pub)]
    dynamic_scene_loading: bool,

    #[var(pub)]
    pub params: VarDictionary,

    /// The signin identity ID from deep link `decentraland://open?signin=${identityId}`
    #[var(pub)]
    signin_identity_id: GString,

    /// The environment parameter from deep link `decentraland://open?dclenv=zone`
    /// Valid values: "org", "zone", "today"
    #[var(pub)]
    dclenv: GString,

    /// The gateway deployment from deep link `decentraland://open?gateway=https://dcl.dev`
    #[var(pub)]
    gateway: GString,

    /// True if this is a WalletConnect callback that should be ignored
    #[var(pub)]
    is_walletconnect_callback: bool,

    /// Numbered profile slot for identity storage (e.g., "2" uses account_2/guest_profile_2)
    #[var(pub)]
    saved_profile: GString,

    /// Enable the multiplayer debug panel from deep link (multiplayer_debug=true;
    /// legacy alias: livekit_debug=true)
    #[var(pub)]
    multiplayer_debug: bool,

    /// The URL path component (e.g., "/jump", "/events", "/places", "/mobile")
    #[var(pub)]
    path: GString,

    /// The destination `path` names, collapsed to one name ("jump", "events",
    /// "places", "open", "mobile"). Route on this, not on `path`: the website
    /// nests its landing pages under /jump/<section>. See deep_link::section_for.
    #[var(pub)]
    section: GString,

    /// Dev/testing: short-circuit profile deploys (deep link param: disable-profile-deploy=true)
    #[var(pub)]
    disable_profile_deploy: bool,

    /// Dev/testing: URNs to inject into the backpack as fake-owned wearables
    /// (deep link param: fake-owned-wearables=urn1,urn2)

    #[var(pub)]
    fake_owned_wearables: PackedStringArray,

    /// Scene Inspector target: empty=off, "true"=auto, "ws://host:port"=custom target
    #[var(pub)]
    pub scene_inspector: GString,

    /// Whether to write JSONL Scene Inspector files to disk
    #[var(pub)]
    pub scene_inspector_file: bool,

    /// Simulate low-spec iPhone warnings from deep link (low_spec_warning=true)
    #[var(pub)]
    low_spec_warning: bool,

    /// Force the "device no longer supported" modal (end_of_device_support_warning=true, #2936)
    #[var(pub)]
    end_of_device_support_warning: bool,

    /// Force the "below minimum spec" modal (below_minspec_warning=true, #2935)
    #[var(pub)]
    below_minspec_warning: bool,

    /// Genesis Plaza profiling benchmark trigger (gp-benchmark=true).
    /// Mobile alternative to the desktop `--gp-benchmark` CLI flag.
    #[var(pub)]
    gp_benchmark: bool,

    /// Show transparent safe-area debug overlay (deep link param: safemargindebug=true)
    #[var(pub)]
    safe_margin_debug: bool,

    /// Force-enable the Scene Stats / limits overlay outside preview
    /// (deep link param: scene-stats=true). Never shown in production builds.
    #[var(pub)]
    scene_stats: bool,
}

#[godot_api]
impl IRefCounted for DclParseDeepLink {
    fn init(_base: Base<RefCounted>) -> Self {
        Self::default_fields()
    }
}

impl DclParseDeepLink {
    fn default_fields() -> Self {
        DclParseDeepLink {
            // Due to Option<Vector2i> isn't supported in godot-rust extension, we workaround it by setting ::MAX as invalid location
            //  Check is_location_defined
            location: Vector2i::MAX,
            realm: GString::new(),
            preview: GString::new(),
            dynamic_scene_loading: false,
            params: VarDictionary::new(),
            signin_identity_id: GString::new(),
            is_walletconnect_callback: false,
            dclenv: GString::new(),
            gateway: GString::new(),
            saved_profile: GString::new(),
            multiplayer_debug: false,
            path: GString::new(),
            section: GString::new(),
            disable_profile_deploy: false,
            fake_owned_wearables: PackedStringArray::new(),
            scene_inspector: GString::new(),
            scene_inspector_file: false,
            low_spec_warning: false,
            end_of_device_support_warning: false,
            below_minspec_warning: false,
            gp_benchmark: false,
            safe_margin_debug: false,
            scene_stats: false,
        }
    }

    fn from_result(r: deep_link::DeepLinkResult) -> Self {
        let mut params = VarDictionary::new();
        for (k, v) in &r.params {
            let _ = params.insert(&k.to_variant(), &v.to_variant());
        }

        DclParseDeepLink {
            location: match r.location {
                Some((x, y)) => Vector2i { x, y },
                None => Vector2i::MAX,
            },
            realm: GString::from(&r.realm),
            preview: GString::from(&r.preview),
            dynamic_scene_loading: r.dynamic_scene_loading,
            params,
            signin_identity_id: GString::from(&r.signin_identity_id),
            dclenv: GString::from(&r.dclenv),
            gateway: GString::from(&r.gateway),
            is_walletconnect_callback: r.is_walletconnect_callback,
            saved_profile: GString::from(&r.saved_profile),
            multiplayer_debug: r.multiplayer_debug,
            path: GString::from(&r.path),
            section: GString::from(&r.section),
            disable_profile_deploy: r.disable_profile_deploy,
            fake_owned_wearables: PackedStringArray::from_iter(
                r.fake_owned_wearables.iter().map(GString::from),
            ),
            scene_inspector: GString::from(&r.scene_inspector),
            scene_inspector_file: r.scene_inspector_file,
            low_spec_warning: r.low_spec_warning,
            end_of_device_support_warning: r.end_of_device_support_warning,
            below_minspec_warning: r.below_minspec_warning,
            gp_benchmark: r.gp_benchmark,
            safe_margin_debug: r.safe_margin_debug,
            scene_stats: r.scene_stats,
        }
    }
}

#[godot_api]
impl DclParseDeepLink {
    #[func]
    pub fn parse_decentraland_link(url_str: GString) -> Gd<DclParseDeepLink> {
        let url_string = url_str.to_string();
        let obj = match deep_link::parse_deep_link(&url_string) {
            Some(result) => Self::from_result(result),
            None => Self::default_fields(),
        };
        Gd::from_object(obj)
    }

    #[func]
    pub fn is_location_defined(&self) -> bool {
        self.location.x < 1000000
    }

    #[func]
    pub fn is_signin_request(&self) -> bool {
        !self.signin_identity_id.is_empty()
    }
}
