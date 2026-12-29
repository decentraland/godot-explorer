use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use serde_json::{json, Map, Value};

use super::{fixture, sha256::sha256_hex, BResult};

pub const SDK: &str = "7.35.2";
pub const FIXED: &str = "0d8fac3cff78d254cca3842f04c1bbbe3b3790b7de8f95035f00214c783e6c20";
pub const N: usize = 1;
pub const FLOORS: [(&str, f64); 7] = [
    ("fps_median", 5.0),
    ("fps_p1", 10.0),
    ("frame_p99_ms", 10.0),
    ("rss_peak_mib", 5.0),
    ("rss_steady_mib", 5.0),
    ("cold_ms", 10.0),
    ("jump_ms", 10.0),
];

pub fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub fn pin() -> BResult<String> {
    static PIN: OnceLock<String> = OnceLock::new();
    if let Some(value) = PIN.get() {
        return Ok(value.clone());
    }
    let path = root().join("godot/bench/genesis_plaza.config.json");
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("cannot read {}: {error}", path.display()))?;
    let config: Value = serde_json::from_str(&text)
        .map_err(|error| format!("cannot parse {}: {error}", path.display()))?;
    let value = config
        .get("genesis_plaza_commit")
        .and_then(Value::as_str)
        .ok_or_else(|| "missing genesis_plaza_commit".to_string())?
        .to_string();
    let _ = PIN.set(value.clone());
    Ok(value)
}

pub fn require(ok: bool, reason: &str) -> BResult<()> {
    if ok {
        Ok(())
    } else {
        Err(reason.to_string())
    }
}

pub fn positive(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|number| number.is_finite() && number > 0.0)
}

fn number(value: &Value) -> Option<f64> {
    value.as_f64()
}

pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(Value::Array(items)) => !items.is_empty(),
        Some(Value::Object(map)) => !map.is_empty(),
    }
}

pub fn json_eq(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Null, Value::Null) => true,
        (Value::Bool(a), Value::Bool(b)) => a == b,
        (Value::Number(a), Value::Number(b)) => match (a.as_f64(), b.as_f64()) {
            (Some(x), Some(y)) => x == y,
            _ => false,
        },
        (Value::String(a), Value::String(b)) => a == b,
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| json_eq(x, y))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(key, value)| b.get(key).is_some_and(|other| json_eq(value, other)))
        }
        _ => false,
    }
}

fn opt_eq(left: Option<&Value>, right: Option<&Value>) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(a), Some(b)) => json_eq(a, b),
        _ => false,
    }
}

fn string_field<'a>(value: &'a Value, key: &str) -> BResult<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing {key}"))
}

fn array<'a>(value: &'a Value, reason: &str) -> BResult<&'a Vec<Value>> {
    value.as_array().ok_or_else(|| reason.to_string())
}

fn numeric_eq(value: Option<&Value>, expected: f64) -> bool {
    value.and_then(number).is_some_and(|n| n == expected)
}

fn is_hex(text: &str, len: usize) -> bool {
    text.len() == len
        && text
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

fn is_full_sha(text: &str) -> bool {
    is_hex(text, 40)
}

fn release(build: &str, sha: &str) -> BResult<String> {
    require(is_full_sha(sha), "expected full CI SHA")?;
    // 2.x(.x)?-<sha7>-(staging|prod|dev)
    let rest = build
        .strip_prefix("2.")
        .ok_or_else(|| "expected release build with matching SHA".to_string())?;
    let mut parts = rest.split('-');
    let version = parts.next().unwrap_or_default();
    let sha_prefix = parts.next().unwrap_or_default();
    let env = parts.next().unwrap_or_default();
    require(
        parts.next().is_none()
            && !version.is_empty()
            && version.split('.').count() >= 2
            && version.split('.').count() <= 3
            && version
                .split('.')
                .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
            && sha_prefix.len() == 7
            && is_hex(sha_prefix, 7)
            && matches!(env, "staging" | "prod" | "dev")
            && sha.starts_with(sha_prefix),
        "expected release build with matching SHA",
    )?;
    Ok(env.to_string())
}

pub fn normalized_conditions(value: &Value) -> Value {
    let Some(map) = value.as_object() else {
        return value.clone();
    };
    let mut out = map.clone();
    if let Some(fov) = out.get("fov").and_then(Value::as_f64) {
        let rounded = (fov * 1000.0).round() / 1000.0;
        out.insert("fov".to_string(), json!(rounded));
    }
    Value::Object(out)
}

fn median(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let middle = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        (sorted[middle - 1] + sorted[middle]) / 2.0
    } else {
        sorted[middle]
    }
}

fn percentile(sorted: &[f64], p: f64) -> f64 {
    let index = (sorted.len() - 1) as f64 * p;
    let lower = index.floor() as usize;
    let upper = index.ceil() as usize;
    sorted[lower] + (index - lower as f64) * (sorted[upper] - sorted[lower])
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

fn url_netloc(url: &str) -> Option<(&str, &str)> {
    let (scheme, rest) = url.split_once("://")?;
    let netloc = rest.split('/').next().unwrap_or_default();
    Some((scheme, netloc))
}

#[derive(Clone, Debug)]
pub struct Preflight {
    pub state: String,
    pub celsius: Option<f64>,
    pub wait_s: i64,
}

pub struct ReduceOpts<'a> {
    pub tag: &'a str,
    pub platform: &'a str,
    pub sha: &'a str,
    pub device: &'a str,
    pub preview: &'a str,
    pub content: (&'a str, &'a str),
    pub preflight: &'a Preflight,
}

pub struct Reduced {
    pub build: String,
    pub conditions: Value,
    pub run: Value,
}

pub fn reduce_run(raw: &Value, opts: &ReduceOpts<'_>) -> BResult<Reduced> {
    require(
        raw.get("tag").and_then(Value::as_str) == Some(opts.tag),
        "stale result",
    )?;
    if truthy(raw.get("error")) {
        let reason = raw
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("error")
            .to_string();
        return Err(reason);
    }
    require(
        raw.get("build_mode").and_then(Value::as_str) == Some("release")
            && raw.get("platform").and_then(Value::as_str) == Some(opts.platform),
        "platform/build",
    )?;
    let expected_pin = pin()?;
    require(
        raw.get("genesis_plaza_commit").and_then(Value::as_str) == Some(expected_pin.as_str()),
        "different GP pin",
    )?;
    require(
        numeric_eq(raw.get("sample_seconds"), 30.0) && numeric_eq(raw.get("warmup_seconds"), 30.0),
        "window",
    )?;
    let toggles = raw.get("toggles").cloned().unwrap_or(Value::Null);
    require(
        json_eq(
            &toggles,
            &json!({"disable_tweens": false, "disable_transforms": false}),
        ),
        "toggles",
    )?;
    let ref_value = raw
        .get("reference")
        .filter(|value| value.is_object())
        .ok_or_else(|| "no reference telemetry: incompatible build".to_string())?;
    require(
        ref_value.get("sha").and_then(Value::as_str) == Some(opts.sha),
        "wrong CI commit",
    )?;
    let build = string_field(ref_value, "build")?.to_string();
    let env = release(&build, opts.sha)?;
    require(
        ref_value.get("guest").and_then(Value::as_bool) == Some(true),
        "not a dedicated guest",
    )?;
    require(
        ref_value.get("valid_frames").and_then(Value::as_bool) == Some(true),
        "pose, focus, profile, sky or world drift",
    )?;
    let conditions_before = ref_value
        .get("before")
        .filter(|value| value.is_object())
        .ok_or_else(|| "render conditions changed".to_string())?;
    let conditions_after = ref_value.get("after").unwrap_or(&Value::Null);
    require(
        json_eq(
            &normalized_conditions(conditions_before),
            &normalized_conditions(conditions_after),
        ),
        "render conditions changed",
    )?;
    let source = string_field(conditions_before, "source")?;
    let source_parts = url_netloc(source).ok_or_else(|| "not FIXED preview".to_string())?;
    let preview_parts = url_netloc(opts.preview).ok_or_else(|| "not FIXED preview".to_string())?;
    require(
        source_parts.0 == "http" && source_parts.1 == preview_parts.1,
        "not FIXED preview",
    )?;
    require(
        conditions_before.get("content").and_then(Value::as_str) == Some(opts.content.0)
            && number(conditions_before.get("files").unwrap_or(&Value::Null))
                .is_some_and(|value| value > 0.0),
        "loaded content differs from preview",
    )?;
    require(
        number(conditions_before.get("models").unwrap_or(&Value::Null))
            .is_some_and(|value| value > 0.0)
            && conditions_before.get("finished").and_then(Value::as_bool) == Some(true),
        "incomplete models",
    )?;
    let pose_ok = conditions_before.get("player_mm").is_some_and(|value| {
        value.as_array().is_some_and(|items| {
            items.len() == 3
                && numeric_eq(Some(&items[0]), 2500.0)
                && numeric_eq(Some(&items[1]), 500.0)
                && numeric_eq(Some(&items[2]), 6700.0)
        })
    }) && conditions_before.get("camera_mm").is_some_and(|value| {
        value.as_array().is_some_and(|items| {
            items.len() == 3
                && numeric_eq(Some(&items[0]), 2500.0)
                && numeric_eq(Some(&items[1]), 2000.0)
                && numeric_eq(Some(&items[2]), 9700.0)
        })
    });
    require(pose_ok, "pose")?;
    require(
        numeric_eq(conditions_before.get("profile"), 3.0)
            && conditions_before.get("dynamic").and_then(Value::as_bool) == Some(false)
            && numeric_eq(conditions_before.get("scale"), 1.0)
            && numeric_eq(conditions_before.get("lod"), 2.0)
            && numeric_eq(conditions_before.get("far"), 300.0)
            && numeric_eq(conditions_before.get("sky"), 0.625),
        "not High / fixed 15:00",
    )?;
    let viewport_ok = conditions_before
        .get("viewport")
        .and_then(Value::as_array)
        .is_some_and(|items| {
            items.len() == 2
                && number(&items[0]).is_some_and(|width| {
                    number(&items[1]).is_some_and(|height| width > height && height > 0.0)
                })
        })
        && positive(conditions_before.get("fov").unwrap_or(&Value::Null));
    require(viewport_ok, "viewport or camera")?;
    let model = string_field(ref_value, "model")?.to_string();
    let os = string_field(ref_value, "os")?.to_string();
    require(!model.is_empty() && !os.is_empty(), "missing device info")?;
    let readings = array(
        ref_value
            .get("thermal")
            .ok_or_else(|| "thermal not nominal".to_string())?,
        "thermal not nominal",
    )?;
    let allowed: &[&str] = if opts.platform == "Android" {
        &["nominal"]
    } else {
        &["nominal", "fair", "serious"]
    };
    let readings_ok = readings.iter().all(|reading| {
        reading
            .get("state")
            .and_then(Value::as_str)
            .is_some_and(|state| allowed.contains(&state))
    });
    require(
        opts.preflight.state == "nominal" && readings.len() >= 30 && readings_ok,
        "thermal not nominal",
    )?;
    let states: Vec<&str> = readings
        .iter()
        .map(|reading| reading.get("state").and_then(Value::as_str).unwrap_or(""))
        .collect();
    let peak = if states.contains(&"serious") {
        "serious"
    } else if states.contains(&"fair") {
        "fair"
    } else {
        "nominal"
    };
    let power = string_field(&readings[0], "power")?.to_string();
    let powers_ok = ["full", "plugged", "usb", "wireless", "unplugged"].contains(&power.as_str())
        && readings
            .iter()
            .all(|reading| reading.get("power").and_then(Value::as_str) == Some(power.as_str()));
    require(powers_ok, "power changed or unknown")?;
    let mut thermal = json!({
        "state": peak,
        "checks": readings.len(),
        "wait_s": opts.preflight.wait_s,
    });
    if opts.platform == "Android" {
        let temps: Vec<f64> = readings
            .iter()
            .map(|reading| reading.get("celsius").and_then(number).unwrap_or(f64::NAN))
            .collect();
        require(
            opts.preflight
                .celsius
                .is_some_and(|celsius| celsius > 0.0 && celsius <= 38.0)
                && temps.iter().all(|temperature| {
                    temperature.is_finite() && *temperature > 0.0 && *temperature < 40.0
                }),
            "battery temperature",
        )?;
        let max_c = temps.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let start_c = opts.preflight.celsius.unwrap_or_default();
        thermal
            .as_object_mut()
            .unwrap()
            .insert("start_c".to_string(), json!(start_c));
        thermal
            .as_object_mut()
            .unwrap()
            .insert("max_c".to_string(), json!(max_c));
    }

    let samples = array(
        raw.get("samples")
            .ok_or_else(|| "short sample".to_string())?,
        "short sample",
    )?;
    require(
        raw.get("samples_collected")
            .and_then(number)
            .is_some_and(|count| count as usize == samples.len())
            && samples.len() >= 100,
        "short sample",
    )?;
    let mut frames = Vec::with_capacity(samples.len());
    let mut rss = Vec::with_capacity(samples.len());
    let mut textures = Vec::with_capacity(samples.len());
    let mut last = -1.0f64;
    let first_vsync = samples
        .first()
        .and_then(|sample| sample.get("vsync_mode"))
        .and_then(number)
        .unwrap_or(f64::NAN);
    for sample in samples {
        let t_ms = sample
            .get("t_ms")
            .and_then(number)
            .ok_or_else(|| "non-monotonic samples".to_string())?;
        require(t_ms > last, "non-monotonic samples")?;
        last = t_ms;
        require(
            numeric_eq(sample.get("engine_max_fps"), 0.0)
                && sample
                    .get("vsync_mode")
                    .and_then(number)
                    .is_some_and(|vsync| vsync == first_vsync),
            "FPS cap/vsync",
        )?;
        require(
            numeric_eq(sample.get("loaded_scene_count"), 1.0)
                && positive(sample.get("visible_draws").unwrap_or(&Value::Null))
                && positive(sample.get("visible_prim").unwrap_or(&Value::Null)),
            "scene count or empty frame",
        )?;
        let frame = sample
            .get("frame_us")
            .filter(|value| positive(value))
            .and_then(number)
            .ok_or_else(|| "invalid frame interval".to_string())?;
        let process_rss = sample
            .get("process_rss_mb")
            .filter(|value| positive(value))
            .and_then(number)
            .filter(|value| *value < 65536.0)
            .ok_or_else(|| "invalid process RSS".to_string())?;
        frames.push(frame);
        rss.push(process_rss);
        textures.push(sample.get("texture_mem_mb").cloned().unwrap_or(Value::Null));
    }
    require(
        (30000.0..31000.0).contains(&last)
            && ((frames.iter().sum::<f64>() / 1000.0) - last).abs() < 250.0,
        "truncated window",
    )?;
    frames.sort_by(f64::total_cmp);
    let fps: Vec<f64> = frames.iter().rev().map(|us| 1e6 / us).collect();
    let cold_ms = ref_value.get("cold_ms").cloned().unwrap_or(Value::Null);
    let jump_ms = ref_value.get("jump_ms").cloned().unwrap_or(Value::Null);
    let metrics = [
        ("fps_median", median(&fps)),
        ("fps_p1", percentile(&fps, 0.01)),
        ("frame_p99_ms", percentile(&frames, 0.99) / 1000.0),
        (
            "rss_peak_mib",
            rss.iter().cloned().fold(f64::NEG_INFINITY, f64::max),
        ),
        ("rss_steady_mib", median(&rss)),
        ("cold_ms", cold_ms.as_f64().unwrap_or(f64::NAN)),
        ("jump_ms", jump_ms.as_f64().unwrap_or(f64::NAN)),
    ];
    require(
        metrics
            .iter()
            .all(|(_, value)| value.is_finite() && *value > 0.0),
        "missing timing",
    )?;
    let texture_values: Option<Vec<f64>> = textures
        .iter()
        .map(|value| {
            value
                .as_f64()
                .filter(|number| *number > 0.0 && *number < 65536.0)
        })
        .collect();
    let texture = texture_values.map(|values| median(&values));
    let mut conditions_map = normalized_conditions(conditions_before)
        .as_object()
        .cloned()
        .unwrap_or_default();
    conditions_map.remove("source");
    conditions_map.insert("content".to_string(), json!(opts.content.1));
    conditions_map.insert("device".to_string(), json!(opts.device));
    conditions_map.insert("platform".to_string(), json!(opts.platform));
    conditions_map.insert("model".to_string(), json!(model));
    conditions_map.insert("os".to_string(), json!(os));
    conditions_map.insert("env".to_string(), json!(env));
    conditions_map.insert("pin".to_string(), json!(expected_pin));
    conditions_map.insert("sdk".to_string(), json!(SDK));
    conditions_map.insert("power".to_string(), json!(power));
    conditions_map.insert("vsync".to_string(), json!(first_vsync));
    conditions_map.insert("pose".to_string(), json!("plaza-v1"));
    conditions_map.insert("cache".to_string(), json!("single"));
    conditions_map.insert("window_s".to_string(), json!(30));
    conditions_map.insert("warmup_s".to_string(), json!(30));
    let mut metrics_map = Map::new();
    for (key, value) in metrics {
        metrics_map.insert(key.to_string(), json!(round4(value)));
    }
    let mut run = Map::new();
    run.insert("tag".to_string(), json!(opts.tag));
    run.insert("frames".to_string(), json!(frames.len()));
    run.insert("thermal".to_string(), thermal);
    run.insert(
        "texture_mib".to_string(),
        texture
            .map(|value| json!(round4(value)))
            .unwrap_or(Value::Null),
    );
    run.insert("metrics".to_string(), Value::Object(metrics_map));
    Ok(Reduced {
        build,
        conditions: Value::Object(conditions_map),
        run: Value::Object(run),
    })
}

pub fn aggregate(record: &Value) -> BResult<Vec<(String, f64, f64)>> {
    require(
        numeric_eq(record.get("schema"), 1.0)
            && record
                .get("kind")
                .and_then(Value::as_str)
                .is_some_and(|kind| matches!(kind, "fixture" | "device")),
        "record type",
    )?;
    let conditions = record
        .get("conditions")
        .and_then(Value::as_object)
        .ok_or_else(|| "record type".to_string())?;
    let kind = record
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if kind == "device" {
        require(
            conditions.get("content").and_then(Value::as_str) == Some(FIXED)
                && conditions
                    .get("platform")
                    .and_then(Value::as_str)
                    .is_some_and(|platform| matches!(platform, "Android" | "iOS"))
                && conditions
                    .get("device")
                    .and_then(Value::as_str)
                    .is_some_and(|device| is_hex(device, 16)),
            "missing device or content evidence",
        )?;
    }
    let build = string_field(record, "build")?;
    let sha = string_field(record, "sha")?;
    let env = release(build, sha)?;
    require(
        conditions.get("env").and_then(Value::as_str) == Some(env.as_str()),
        "build environment",
    )?;
    let expected_pin = pin()?;
    require(
        conditions.get("pin").and_then(Value::as_str) == Some(expected_pin.as_str())
            && conditions.get("sdk").and_then(Value::as_str) == Some(SDK)
            && conditions.get("finished").and_then(Value::as_bool) == Some(true)
            && conditions
                .get("content")
                .and_then(Value::as_str)
                .is_some_and(|content| is_hex(content, 64))
            && conditions
                .get("models")
                .and_then(number)
                .is_some_and(|models| models > 0.0)
            && numeric_eq(conditions.get("profile"), 3.0)
            && numeric_eq(conditions.get("scale"), 1.0)
            && numeric_eq(conditions.get("sky"), 0.625)
            && conditions.get("dynamic").and_then(Value::as_bool) == Some(false)
            && numeric_eq(conditions.get("lod"), 2.0)
            && numeric_eq(conditions.get("far"), 300.0)
            && numeric_eq(conditions.get("window_s"), 30.0)
            && numeric_eq(conditions.get("warmup_s"), 30.0)
            && conditions.get("pose").and_then(Value::as_str) == Some("plaza-v1")
            && conditions.get("cache").and_then(Value::as_str) == Some("single"),
        "not FIXED",
    )?;
    let runs = array(
        record
            .get("runs")
            .ok_or_else(|| "need independent runs".to_string())?,
        "need independent runs",
    )?;
    let tags: HashSet<&str> = runs
        .iter()
        .filter_map(|run| run.get("tag").and_then(Value::as_str))
        .collect();
    require(runs.len() == N && tags.len() == N, "need independent runs")?;
    for run in runs {
        let thermal = run
            .get("thermal")
            .and_then(Value::as_object)
            .ok_or_else(|| "invalid thermal or frame evidence".to_string())?;
        let state = thermal.get("state").and_then(Value::as_str).unwrap_or("");
        let checks = thermal.get("checks").and_then(number).unwrap_or(0.0);
        let frames = run.get("frames").and_then(number).unwrap_or(0.0);
        require(
            matches!(state, "nominal" | "fair" | "serious") && checks >= 30.0 && frames >= 100.0,
            "invalid thermal or frame evidence",
        )?;
        if conditions.get("platform").and_then(Value::as_str) == Some("Android") {
            let start = thermal.get("start_c").and_then(number).unwrap_or(0.0);
            let max = thermal.get("max_c").and_then(number).unwrap_or(0.0);
            require(
                start > 0.0 && start <= 38.0 && max > 0.0 && max < 40.0,
                "battery temperature",
            )?;
        }
    }
    let mut summary = Vec::new();
    for (key, floor) in FLOORS {
        let mut values = Vec::new();
        for run in runs {
            let value = run
                .get("metrics")
                .and_then(|metrics| metrics.get(key))
                .and_then(number);
            match value {
                Some(value) if value > 0.0 => values.push(value),
                _ => return Err(format!("unavailable: {key}")),
            }
        }
        let center = median(&values);
        let spread = values
            .iter()
            .map(|value| (value - center).abs())
            .fold(0.0, f64::max)
            * 100.0
            / center;
        require(
            spread <= 2.0 * floor,
            &format!("unstable {key}: {spread:.2}% spread; repeat"),
        )?;
        summary.push((key.to_string(), center, floor.max(spread)));
    }
    Ok(summary)
}

#[derive(Clone, Debug)]
pub struct Row {
    pub key: String,
    pub base: f64,
    pub value: f64,
    pub delta: f64,
    pub noise: f64,
    pub verdict: String,
}

pub fn compare(left: &Value, right: &Value) -> BResult<Vec<Row>> {
    require(
        left.get("kind").and_then(Value::as_str) == right.get("kind").and_then(Value::as_str),
        "fixture/device mismatch",
    )?;
    let left_conditions = left
        .get("conditions")
        .and_then(Value::as_object)
        .ok_or_else(|| "incomparable: conditions".to_string())?;
    let right_conditions = right
        .get("conditions")
        .and_then(Value::as_object)
        .ok_or_else(|| "incomparable: conditions".to_string())?;
    let mut keys: std::collections::BTreeSet<&str> =
        left_conditions.keys().map(String::as_str).collect();
    keys.extend(right_conditions.keys().map(String::as_str));
    let changed: Vec<&str> = keys
        .into_iter()
        .filter(|key| !opt_eq(left_conditions.get(*key), right_conditions.get(*key)))
        .collect();
    require(
        changed.is_empty(),
        &format!("incomparable: {}", changed.join(", ")),
    )?;
    let left_tags: HashSet<&str> = left
        .get("runs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|run| run.get("tag").and_then(Value::as_str))
        .collect();
    let right_tags: HashSet<&str> = right
        .get("runs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|run| run.get("tag").and_then(Value::as_str))
        .collect();
    require(left_tags.is_disjoint(&right_tags), "reused runs")?;
    let left_summary = aggregate(left)?;
    let right_summary = aggregate(right)?;
    if left_conditions.get("platform").and_then(Value::as_str) == Some("Android") {
        let mut starts = Vec::new();
        for record in [left, right] {
            if let Some(runs) = record.get("runs").and_then(Value::as_array) {
                for run in runs {
                    if let Some(start) = run
                        .get("thermal")
                        .and_then(|thermal| thermal.get("start_c"))
                        .and_then(number)
                    {
                        starts.push(start);
                    }
                }
            }
        }
        let min = starts.iter().cloned().fold(f64::INFINITY, f64::min);
        let max = starts.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        require(
            max - min <= 3.0,
            "starting temperatures differ by more than 3 C",
        )?;
    }
    let right_map: BTreeMap<String, (f64, f64)> = right_summary
        .into_iter()
        .map(|(key, center, noise)| (key, (center, noise)))
        .collect();
    let mut rows = Vec::new();
    for (key, base, noise) in left_summary {
        let value = right_map
            .get(&key)
            .map(|(center, _)| *center)
            .ok_or_else(|| format!("unavailable: {key}"))?;
        let delta = 100.0 * (value - base) / base;
        let gain = if key.starts_with("fps_") {
            delta
        } else {
            -delta
        };
        let verdict = if delta.abs() <= noise {
            "no change"
        } else if gain > 0.0 {
            "better"
        } else {
            "regression"
        };
        rows.push(Row {
            key,
            base,
            value,
            delta,
            noise,
            verdict: verdict.to_string(),
        });
    }
    Ok(rows)
}

pub fn report(left: &Value, right: &Value) -> BResult<Vec<Row>> {
    let rows = compare(left, right)?;
    let same_build = left.get("sha").and_then(Value::as_str)
        == right.get("sha").and_then(Value::as_str)
        && left.get("build").and_then(Value::as_str) == right.get("build").and_then(Value::as_str);
    let conditions = left
        .get("conditions")
        .and_then(Value::as_object)
        .ok_or_else(|| "incomparable: conditions".to_string())?;
    let title = if same_build {
        "Same build: repeatability check"
    } else {
        "Saved reference vs current build"
    };
    let kind = left
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_uppercase();
    let model = conditions
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or("");
    let content = conditions
        .get("content")
        .and_then(Value::as_str)
        .unwrap_or("");
    let short_content: String = content.chars().take(12).collect();
    println!("{kind} | {title} | {model} | FIXED {short_content}");
    let pose = conditions.get("pose").and_then(Value::as_str).unwrap_or("");
    let window = conditions.get("window_s").and_then(number).unwrap_or(0.0);
    let power = conditions
        .get("power")
        .and_then(Value::as_str)
        .unwrap_or("");
    println!("{pose} | High | fixed 15:00 | {window}s | {power} | nominal");
    let current_label = if same_build { "repeat" } else { "current" };
    for (label, record) in [("reference", left), (current_label, right)] {
        let build = record.get("build").and_then(Value::as_str).unwrap_or("");
        let sha = record.get("sha").and_then(Value::as_str).unwrap_or("");
        let discarded = record
            .get("discarded")
            .and_then(Value::as_array)
            .map(Vec::len)
            .unwrap_or(0);
        println!("{label}: {build}  {sha}  discarded: {discarded}");
        let runs = record
            .get("runs")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let texture_ok = runs.iter().all(|run| {
            run.get("texture_mib").is_some_and(|texture| {
                positive(texture) && texture.as_f64().unwrap_or(0.0) < 65536.0
            })
        });
        if !texture_ok {
            println!("  texture memory unavailable (not scored)");
        }
        if let Some(reasons) = record.get("discarded").and_then(Value::as_array) {
            for reason in reasons {
                println!("  - {}", reason.as_str().unwrap_or_default());
            }
        }
    }
    println!(
        "{:<17} {:>10} {:>10} {:>9} {:>8}  verdict",
        "metric", "reference", current_label, "delta", "noise"
    );
    for row in &rows {
        println!(
            "{:<17} {:>10.2} {:>10.2} {:>+8.2}% {:>7.2}%  {}",
            row.key, row.base, row.value, row.delta, row.noise, row.verdict
        );
    }
    if same_build {
        require(
            rows.iter().all(|row| row.verdict == "no change"),
            "repeat outside noise; no baseline",
        )?;
    }
    Ok(rows)
}

pub fn check_baseline(record: &Value, kind: &str) -> BResult<()> {
    require(
        record.get("kind").and_then(Value::as_str) == Some(kind),
        &format!("need a verified {kind} baseline"),
    )?;
    let device = record
        .get("conditions")
        .and_then(|conditions| conditions.get("device"))
        .and_then(Value::as_str)
        .unwrap_or("");
    require(
        device == "synthetic" || is_hex(device, 16),
        "missing device",
    )?;
    aggregate(record)?;
    Ok(())
}

pub fn save(path: &Path, record: &Value) -> BResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
    }
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|error| format!("{}: {error}", path.display()))?;
    let text = serde_json::to_string_pretty(record)
        .map_err(|error| format!("{}: {error}", path.display()))?;
    file.write_all(text.as_bytes())
        .and_then(|_| file.write_all(b"\n"))
        .map_err(|error| format!("{}: {error}", path.display()))?;
    println!("Saved: {}", path.display());
    Ok(())
}

pub fn read_json(path: &Path) -> BResult<Value> {
    let text = fs::read_to_string(path).map_err(|error| format!("{}: {error}", path.display()))?;
    serde_json::from_str(&text).map_err(|error| format!("{}: {error}", path.display()))
}

pub fn compare_commits<F>(
    base: &str,
    current: &str,
    device: &str,
    folder: &Path,
    mut measure: F,
    kind: &str,
) -> BResult<()>
where
    F: FnMut(&str) -> BResult<Value>,
{
    let mut reference = folder.join(base).join("baseline.json");
    if kind == "device" {
        let reviewed = root()
            .join("docs/bench/references")
            .join(device)
            .join(base)
            .join("baseline.json");
        if reviewed.is_file() {
            reference = reviewed;
        }
    }
    let baseline = if reference.exists() {
        let baseline = read_json(&reference)?;
        check_baseline(&baseline, kind)?;
        require(
            baseline.get("sha").and_then(Value::as_str) == Some(base)
                && baseline
                    .get("conditions")
                    .and_then(|conditions| conditions.get("device"))
                    .and_then(Value::as_str)
                    == Some(device),
            "cached baseline is for another commit or phone",
        )?;
        println!(
            "Using saved reference: {} (skipping reference build)",
            reference.display()
        );
        if base == current {
            println!("Reference already saved for this build; nothing to measure");
            return Ok(());
        }
        baseline
    } else {
        require(
            base == current,
            "no saved reference: run the baseline first (BASE BASE)",
        )?;
        println!("No saved reference: measuring the baseline in one launch");
        let baseline = measure(base)?;
        require(
            baseline.get("sha").and_then(Value::as_str) == Some(base)
                && baseline
                    .get("conditions")
                    .and_then(|conditions| conditions.get("device"))
                    .and_then(Value::as_str)
                    == Some(device),
            "wrong reference commit or phone",
        )?;
        check_baseline(&baseline, kind)?;
        save(&reference, &baseline)?;
        return Ok(());
    };
    println!("Measuring current build: one launch");
    let result = measure(current)?;
    require(
        result.get("sha").and_then(Value::as_str) == Some(current),
        "wrong current commit",
    )?;
    report(&baseline, &result)?;
    let run_path = folder
        .join(current)
        .join(format!("run-{}.json", random_hex(6)));
    save(&run_path, &result)?;
    Ok(())
}

pub fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    if let Ok(mut file) = fs::File::open("/dev/urandom") {
        use std::io::Read;
        if file.read_exact(&mut buffer).is_err() {
            buffer.fill(0);
        }
    }
    // Fall back to a process/time salt if urandom is unavailable.
    if buffer.iter().all(|byte| *byte == 0) {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|time| time.as_nanos() as u64)
            .unwrap_or(0);
        let salt = nanos ^ (std::process::id() as u64).rotate_left(17);
        for (index, byte) in buffer.iter_mut().enumerate() {
            *byte = ((salt >> ((index % 8) * 8)) & 0xff) as u8 ^ (index as u8).wrapping_mul(37);
        }
    }
    buffer.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn demo(folder: &Path) -> BResult<()> {
    let base = "1".repeat(40);
    let current = "2".repeat(40);
    println!("FIXTURE ONLY: no phone or release measurements");
    compare_commits(
        &base,
        &base,
        "synthetic",
        folder,
        |_| Ok(fixture::record("reference")),
        "fixture",
    )?;
    compare_commits(
        &base,
        &current,
        "synthetic",
        folder,
        |_| Ok(fixture::record("candidate")),
        "fixture",
    )?;
    Ok(())
}

pub fn record_for_sha(sha: &str, build: &str, conditions: Value, run: Value) -> Value {
    json!({
        "schema": 1,
        "kind": "device",
        "sha": sha,
        "build": build,
        "conditions": conditions,
        "runs": [run],
        "discarded": [],
    })
}

pub fn sha256_device_key(serial: &str) -> String {
    sha256_hex(serial.as_bytes()).chars().take(16).collect()
}
