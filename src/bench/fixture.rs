use serde_json::{json, Value};

use super::BResult;

use super::reference::{pin, reduce_run, Preflight, ReduceOpts, Reduced};

pub const URL: &str = "http://192.168.1.2:4567";
pub const CONTENT_IDS: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
pub const CONTENT_BYTES: &str = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

pub fn sha(candidate: bool) -> String {
    if candidate {
        "2".repeat(40)
    } else {
        "1".repeat(40)
    }
}

pub fn fixture_raw(tag: &str, candidate: bool, platform: &str) -> Value {
    let sha = sha(candidate);
    let version = if candidate { 2 } else { 1 };
    let build = format!("2.0.0.{version}-{}-staging", &sha[..7]);
    let scene = json!({
        "source": format!("{URL}/content/contents/"),
        "files": 40,
        "content": CONTENT_IDS,
        "models": 12,
        "player_mm": [2500, 500, 6700],
        "camera_mm": [2500, 2000, 9700],
        "finished": true,
        "viewport": [1920, 1080],
        "scale": 1,
        "lod": 2,
        "far": 300,
        "fov": 75,
        "profile": 3,
        "sky": 0.625,
        "dynamic": false,
    });
    let celsius = if platform == "Android" {
        json!(33)
    } else {
        Value::Null
    };
    let thermal: Vec<Value> = (0..60)
        .map(|_| {
            json!({
                "state": "nominal",
                "power": "plugged",
                "celsius": celsius,
            })
        })
        .collect();
    let reference = json!({
        "model": "Fixture only",
        "os": "Test OS",
        "build": build,
        "sha": sha,
        "guest": true,
        "cold_ms": 1200,
        "jump_ms": if candidate { 6300 } else { 5200 },
        "thermal": thermal,
        "valid_frames": true,
        "before": scene,
        "after": scene,
    });
    let mut samples = Vec::new();
    let mut elapsed: i64 = 0;
    while elapsed < 30_000_000 {
        let tail = samples.len() % 50 == 0;
        let us = if candidate {
            if tail {
                50_000
            } else {
                18_000
            }
        } else if tail {
            40_000
        } else {
            20_000
        };
        elapsed += us;
        samples.push(json!({
            "frame_us": us,
            "t_ms": elapsed / 1000,
            "engine_max_fps": 0,
            "vsync_mode": 0,
            "loaded_scene_count": 1,
            "visible_draws": 80,
            "visible_prim": 1000,
            "process_rss_mb": if tail { 1200 } else if candidate { 980 } else { 1000 },
            "texture_mem_mb": null,
        }));
    }
    let count = samples.len();
    json!({
        "tag": tag,
        "platform": platform,
        "build_mode": "release",
        "reference": reference,
        "genesis_plaza_commit": pin().expect("pin"),
        "toggles": {"disable_transforms": false, "disable_tweens": false},
        "sample_seconds": 30,
        "warmup_seconds": 30,
        "samples": samples,
        "samples_collected": count,
    })
}

pub fn reduce_fixture(
    raw: &Value,
    tag: &str,
    platform: &str,
    candidate: bool,
    device: &str,
) -> BResult<Reduced> {
    let preflight = Preflight {
        state: "nominal".to_string(),
        celsius: Some(32.0),
        wait_s: 0,
    };
    reduce_run(
        raw,
        &ReduceOpts {
            tag,
            platform,
            sha: &sha(candidate),
            device,
            preview: URL,
            content: (CONTENT_IDS, CONTENT_BYTES),
            preflight: &preflight,
        },
    )
}

fn record_with_reduced(resolved: Reduced, candidate: bool, tag: &str) -> Value {
    let sha = sha(candidate);
    let mut discarded = Vec::new();
    if candidate {
        for (key, value) in [("process_rss_mb", json!(0)), ("engine_max_fps", json!(18))] {
            let invalid_tag = format!("invalid-{key}");
            let mut raw = fixture_raw(&invalid_tag, true, "Android");
            if let Some(sample) = raw
                .get_mut("samples")
                .and_then(Value::as_array_mut)
                .and_then(|samples| samples.get_mut(10))
            {
                sample[key] = value;
            }
            let result = reduce_fixture(&raw, &invalid_tag, "Android", true, "synthetic");
            if let Err(reason) = result {
                discarded.push(json!(reason));
            }
        }
    }
    let _ = tag;
    json!({
        "schema": 1,
        "kind": "fixture",
        "build": resolved.build,
        "conditions": resolved.conditions,
        "runs": [resolved.run],
        "sha": sha,
        "discarded": discarded,
    })
}

pub fn record(label: &str) -> Value {
    let candidate = label == "candidate";
    let tag = format!("{label}-0");
    let platform = "Android";
    let mut raw = fixture_raw(&tag, candidate, platform);
    if label == "repeat" {
        let cold = raw
            .pointer("/reference/cold_ms")
            .and_then(Value::as_f64)
            .unwrap_or(0.0);
        raw["reference"]["cold_ms"] = json!(cold * 1.02);
    }
    let reduced = reduce_fixture(&raw, &tag, platform, candidate, "synthetic").expect("fixture");
    record_with_reduced(reduced, candidate, &tag)
}
