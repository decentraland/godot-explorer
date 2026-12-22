//! Firebase Analytics on iOS, reached through the Obj-C runtime: the plugin's .gdip embeds the
//! SDK, so no Firebase headers or prebuilt plugin changes are needed. Every call is a no-op
//! returning false until `configure` succeeds (SDK linked and GoogleService-Info.plist bundled).

use std::sync::atomic::{AtomicBool, Ordering};

use objc2::{
    exception, msg_send,
    rc::{autoreleasepool, Retained},
    runtime::{AnyClass, AnyObject},
};
use objc2_foundation::{ns_string, NSBundle, NSDictionary, NSNumber, NSObject, NSString};

static CONFIGURE_TRIED: AtomicBool = AtomicBool::new(false);
static AVAILABLE: AtomicBool = AtomicBool::new(false);

fn analytics_class() -> Option<&'static AnyClass> {
    if !AVAILABLE.load(Ordering::Acquire) {
        return None;
    }
    AnyClass::get(c"FIRAnalytics")
}

/// Configures the default FirebaseApp once. Must run on the main thread, which is where Godot
/// calls into Metrics on iOS.
pub fn configure() -> bool {
    if CONFIGURE_TRIED.swap(true, Ordering::AcqRel) {
        return AVAILABLE.load(Ordering::Acquire);
    }
    let (Some(app_class), Some(_)) = (AnyClass::get(c"FIRApp"), AnyClass::get(c"FIRAnalytics"))
    else {
        tracing::info!("[Firebase] SDK not linked in this build, Firebase disabled");
        return false;
    };
    let available = autoreleasepool(|_| {
        // FIRApp configure raises without the plist, so look for it first.
        let plist = NSBundle::mainBundle().pathForResource_ofType(
            Some(ns_string!("GoogleService-Info")),
            Some(ns_string!("plist")),
        );
        if plist.is_none() {
            tracing::info!(
                "[Firebase] GoogleService-Info.plist not in the app bundle, Firebase disabled"
            );
            return false;
        }
        // An invalid plist raises too; an Obj-C exception must not unwind into Rust.
        let configured = exception::catch(|| unsafe {
            let default_app: Option<Retained<AnyObject>> = msg_send![app_class, defaultApp];
            if default_app.is_none() {
                let _: () = msg_send![app_class, configure];
            }
            let default_app: Option<Retained<AnyObject>> = msg_send![app_class, defaultApp];
            default_app.is_some()
        });
        match configured {
            Ok(configured) => configured,
            Err(exception) => {
                tracing::warn!("[Firebase] configure raised {exception:?}, Firebase disabled");
                false
            }
        }
    });
    AVAILABLE.store(available, Ordering::Release);
    tracing::info!("[Firebase] configured (available={available})");
    available
}

pub fn is_available() -> bool {
    AVAILABLE.load(Ordering::Acquire)
}

/// The Analytics app instance id, or "" until Analytics has produced it (nil for a moment
/// after configure) and whenever Firebase is unavailable.
pub fn app_instance_id() -> String {
    let Some(analytics) = analytics_class() else {
        return String::new();
    };
    autoreleasepool(|_| {
        let id: Option<Retained<NSString>> = unsafe { msg_send![analytics, appInstanceID] };
        id.map(|id| id.to_string()).unwrap_or_default()
    })
}

/// Empty `user_id` clears it, like the Android bridge.
pub fn set_user_id(user_id: &str) -> bool {
    let Some(analytics) = analytics_class() else {
        return false;
    };
    autoreleasepool(|_| {
        let user_id = (!user_id.is_empty()).then(|| NSString::from_str(user_id));
        let _: () = unsafe { msg_send![analytics, setUserID: user_id.as_deref()] };
    });
    true
}

/// Empty `value` clears the property, like the Android bridge.
pub fn set_user_property(name: &str, value: &str) -> bool {
    let Some(analytics) = analytics_class() else {
        return false;
    };
    autoreleasepool(|_| {
        let name = NSString::from_str(name);
        let value = (!value.is_empty()).then(|| NSString::from_str(value));
        let _: () = unsafe {
            msg_send![analytics, setUserPropertyString: value.as_deref(), forName: &*name]
        };
    });
    true
}

/// `params_json` is a JSON object (or ""), converted the way the Android bridge does it.
pub fn log_event(name: &str, params_json: &str) -> bool {
    let Some(analytics) = analytics_class() else {
        return false;
    };
    autoreleasepool(|_| {
        let name = NSString::from_str(name);
        let params = params_from_json(params_json);
        let _: () = unsafe {
            msg_send![analytics, logEventWithName: &*name, parameters: params.as_deref()]
        };
    });
    true
}

fn params_from_json(params_json: &str) -> Option<Retained<NSDictionary<NSString, NSObject>>> {
    if params_json.is_empty() {
        return None;
    }
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str(params_json) else {
        tracing::warn!("[Firebase] failed to parse params json");
        return None;
    };
    let keys: Vec<Retained<NSString>> = map.keys().map(|key| NSString::from_str(key)).collect();
    let key_refs: Vec<&NSString> = keys.iter().map(|key| &**key).collect();
    let values: Vec<Retained<NSObject>> = map.values().map(param_value).collect();
    Some(NSDictionary::from_retained_objects(&key_refs, &values))
}

/// Strings stay strings, integers and floats become numbers, booleans 1 / 0, anything else
/// its JSON text.
fn param_value(value: &serde_json::Value) -> Retained<NSObject> {
    use serde_json::Value;
    let number = |number: Retained<NSNumber>| Retained::into_super(Retained::into_super(number));
    match value {
        Value::String(text) => Retained::into_super(NSString::from_str(text)),
        Value::Bool(flag) => number(NSNumber::new_i64(i64::from(*flag))),
        Value::Number(n) => match n.as_i64() {
            Some(int) => number(NSNumber::new_i64(int)),
            None => number(NSNumber::new_f64(n.as_f64().unwrap_or_default())),
        },
        other => Retained::into_super(NSString::from_str(&other.to_string())),
    }
}
