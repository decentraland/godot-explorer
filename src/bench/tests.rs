use std::{fs, path::PathBuf};

use serde_json::{json, Value};

use super::*;
use super::{fixture, mobile, reference::*, sha256};

fn temp_dir(label: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("gpbench-test-{label}-{}", random_hex(8)));
    fs::create_dir_all(&path).expect("temp dir");
    path
}

fn reduce(raw: &Value, tag: &str, platform: &str, candidate: bool) -> BResult<Reduced> {
    fixture::reduce_fixture(raw, tag, platform, candidate, "synthetic")
}

#[test]
fn intervals_not_hud_and_rss_not_allocator() {
    for platform in ["Android", "iOS"] {
        let mut raw = fixture::fixture_raw("A", false, platform);
        raw["samples"][0]["fps"] = json!(1);
        raw["samples"][0]["memory_rss_mb"] = json!(0);
        raw["samples"][0]["texture_mem_mb"] = json!(2f64.powi(44));
        let reduced = reduce(&raw, "A", platform, false).expect("fixture");
        assert_eq!(reduced.run["texture_mib"], Value::Null);
        let expected = json!({
            "fps_median": 50,
            "fps_p1": 25,
            "frame_p99_ms": 40,
            "rss_peak_mib": 1200,
            "rss_steady_mib": 1000,
            "cold_ms": 1200,
            "jump_ms": 5200,
        });
        for (key, value) in expected.as_object().unwrap() {
            assert_eq!(
                reduced.run["metrics"][key].as_f64().unwrap(),
                value.as_f64().unwrap(),
                "{platform} {key}"
            );
        }
    }
}

#[test]
fn invalid_conditions_and_missing_values() {
    for (key, value) in [
        ("process_rss_mb", json!(0)),
        ("process_rss_mb", Value::Null),
        ("frame_us", json!(-1)),
        ("engine_max_fps", json!(18)),
        ("loaded_scene_count", json!(0)),
        ("visible_prim", json!(0)),
    ] {
        let mut raw = fixture::fixture_raw("bad", false, "Android");
        raw["samples"][11][key] = value;
        assert!(reduce(&raw, "bad", "Android", false).is_err(), "{key}");
    }
    for (key, value) in [
        ("cold_ms", Value::Null),
        ("jump_ms", json!(0)),
        ("valid_frames", json!(false)),
        ("guest", json!(false)),
        ("sha", json!(format!("{}2", "1".repeat(39)))),
        ("build", json!("2.0.0.1-2222222-staging")),
    ] {
        let mut raw = fixture::fixture_raw("bad", false, "Android");
        raw["reference"][key] = value;
        assert!(reduce(&raw, "bad", "Android", false).is_err(), "{key}");
    }
    let mut raw = fixture::fixture_raw("bad", false, "Android");
    raw["reference"]["thermal"][20]["state"] = json!("fair");
    let error = reduce(&raw, "bad", "Android", false)
        .err()
        .expect("thermal");
    assert!(error.contains("thermal"), "{error}");
    for (key, value) in [
        ("source", json!("https://peer.decentraland.org")),
        ("profile", json!(0)),
        ("far", json!(200)),
        ("camera_mm", json!([0, 0, 0])),
        ("dynamic", json!(true)),
        ("sky", json!(0)),
        ("finished", json!(false)),
        ("content", json!("wrong")),
    ] {
        let mut raw = fixture::fixture_raw("bad", false, "Android");
        raw["reference"]["before"][key] = value.clone();
        raw["reference"]["after"][key] = value;
        assert!(reduce(&raw, "bad", "Android", false).is_err(), "{key}");
    }
}

#[test]
fn fov_rounding_accepts_float_noise() {
    let mut raw = fixture::fixture_raw("fov", false, "Android");
    raw["reference"]["before"]["fov"] = json!(60.00000762939453);
    raw["reference"]["after"]["fov"] = json!(60.000003814697266);
    let reduced = reduce(&raw, "fov", "Android", false).expect("fov");
    assert_eq!(reduced.conditions["fov"].as_f64().unwrap(), 60.0);
}

#[test]
fn noise_and_direction() {
    let a = fixture::record("reference");
    let mut b = fixture::record("candidate");
    let verdicts: Vec<String> = compare(&a, &b)
        .unwrap()
        .into_iter()
        .map(|row| row.verdict)
        .collect();
    assert_eq!(
        verdicts,
        vec![
            "better",
            "regression",
            "regression",
            "no change",
            "no change",
            "no change",
            "regression"
        ]
    );
    assert_eq!(b["discarded"].as_array().unwrap().len(), 2);
    let repeat = fixture::record("repeat");
    assert!(compare(&a, &repeat)
        .unwrap()
        .iter()
        .all(|row| row.verdict == "no change"));
    let mut outside = repeat.clone();
    let cold = outside["runs"][0]["metrics"]["cold_ms"].as_f64().unwrap();
    outside["runs"][0]["metrics"]["cold_ms"] = json!(cold * 0.75);
    assert!(report(&a, &outside)
        .err()
        .unwrap()
        .contains("outside noise"));
    b["runs"][0]["metrics"]["rss_peak_mib"] = json!(2400);
    let rows = compare(&a, &b).unwrap();
    assert_eq!(
        rows.iter()
            .find(|row| row.key == "rss_peak_mib")
            .unwrap()
            .verdict,
        "regression"
    );
}

#[test]
fn no_false_comparisons() {
    let a = fixture::record("reference");
    let mut b = fixture::record("candidate");
    assert!(compare(&a, &a).err().unwrap().contains("reused"));
    for key in ["device", "content", "os", "power", "viewport", "pose"] {
        let mut changed = b.clone();
        changed["conditions"][key] = json!("changed");
        let error = compare(&a, &changed).err().expect(key);
        assert!(error.contains(key), "{error}");
    }
    b["runs"][0]["metrics"]
        .as_object_mut()
        .unwrap()
        .remove("fps_p1");
    assert!(compare(&a, &b).err().unwrap().contains("unavailable"));
}

#[test]
fn first_comparison_builds_reference_then_only_current_is_measured() {
    let base = "1".repeat(40);
    let current = "2".repeat(40);
    let folder = temp_dir("demo");
    let mut calls = Vec::new();
    compare_commits(
        &base,
        &base,
        "synthetic",
        &folder,
        |sha: &str| {
            calls.push(sha.to_string());
            Ok(fixture::record("reference"))
        },
        "fixture",
    )
    .unwrap();
    assert_eq!(calls, vec![base.clone()]);
    let path = folder.join(&base).join("baseline.json");
    let data = fs::read(&path).unwrap();
    check_baseline(&read_json(&path).unwrap(), "fixture").unwrap();
    calls.clear();
    compare_commits(
        &base,
        &base,
        "synthetic",
        &folder,
        |sha: &str| {
            calls.push(sha.to_string());
            Ok(fixture::record("reference"))
        },
        "fixture",
    )
    .unwrap();
    assert!(calls.is_empty());
    assert_eq!(fs::read(&path).unwrap(), data);
    calls.clear();
    compare_commits(
        &base,
        &current,
        "synthetic",
        &folder,
        |sha: &str| {
            calls.push(sha.to_string());
            Ok(fixture::record("candidate"))
        },
        "fixture",
    )
    .unwrap();
    assert_eq!(calls, vec![current.clone()]);
    assert_eq!(
        fs::read_dir(folder.join(&current))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().starts_with("run-"))
            .count(),
        1
    );
    let mut device_calls = 0;
    let error = compare_commits(
        &base,
        &current,
        "synthetic",
        &folder,
        |_| {
            device_calls += 1;
            Ok(fixture::record("candidate"))
        },
        "device",
    )
    .err()
    .unwrap();
    assert!(error.contains("device baseline"), "{error}");
    assert_eq!(device_calls, 0);
    let _ = fs::remove_dir_all(folder);
}

#[test]
fn invalid_baseline_is_not_cached_and_corrupt_cache_is_not_replaced() {
    let base = "1".repeat(40);
    let current = "2".repeat(40);
    let folder = temp_dir("invalid");
    let path = folder.join(&base).join("baseline.json");
    let mut bad = fixture::record("reference");
    bad["runs"][0]["metrics"]["fps_median"] = json!(0);
    let error = compare_commits(
        &base,
        &base,
        "synthetic",
        &folder,
        |_| Ok(bad.clone()),
        "fixture",
    )
    .err()
    .unwrap();
    assert!(error.contains("unavailable"), "{error}");
    assert!(!path.exists());
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, serde_json::to_string(&bad).unwrap()).unwrap();
    let error = compare_commits(
        &base,
        &current,
        "synthetic",
        &folder,
        |_| Ok(fixture::record("candidate")),
        "fixture",
    )
    .err()
    .unwrap();
    assert!(error.contains("unavailable"), "{error}");
    assert_eq!(read_json(&path).unwrap(), bad);
    let _ = fs::remove_dir_all(folder);
}

#[test]
fn fixture_is_never_a_baseline() {
    let error = check_baseline(&fixture::record("reference"), "device")
        .err()
        .unwrap();
    assert!(error.contains("device baseline"), "{error}");
}

#[test]
fn stale_tag_truncation_and_identity() {
    for (key, value) in [
        ("tag", json!("stale")),
        ("sample_seconds", json!(10)),
        ("build_mode", json!("debug")),
        ("genesis_plaza_commit", json!("wrong")),
        ("samples_collected", json!(10)),
    ] {
        let mut raw = fixture::fixture_raw("test", false, "Android");
        raw[key] = value;
        assert!(reduce(&raw, "test", "Android", false).is_err(), "{key}");
    }
}

#[test]
fn deeplink_and_selected_phone() {
    let link = mobile::deeplink(fixture::URL, "A");
    assert!(link.starts_with("decentraland://open?"));
    assert!(link.contains("preview=http%3A%2F%2F192.168.1.2%3A4567"));
    assert!(link.contains("position=0%2C0"));
    assert!(link.contains("gp-benchmark=true"));
    assert!(!link.contains("realm="));
    assert_eq!(sha256_device_key("R5CW60624NE"), "25f6ed64e9036bd4");
    assert_eq!(
        mobile::Phone::new("Android", "USB-test", std::path::Path::new(".")).key,
        sha256_device_key("USB-test")
    );
}

#[test]
fn sha256_known_vectors() {
    assert_eq!(
        sha256::sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        sha256::sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        sha256::sha256_hex(b"R5CW60624NE")
            .chars()
            .take(16)
            .collect::<String>(),
        "25f6ed64e9036bd4"
    );
}

#[test]
fn reviewed_device_baselines_are_valid() {
    for (key, sha) in [
        (
            "25f6ed64e9036bd4",
            "d6542a1d993e47d8596de6076bb0da07556c5658",
        ),
        (
            "b2fed1a5d24a829c",
            "d6542a1d993e47d8596de6076bb0da07556c5658",
        ),
    ] {
        let path = root()
            .join("docs/bench/references")
            .join(key)
            .join(sha)
            .join("baseline.json");
        let record = read_json(&path).expect("baseline");
        check_baseline(&record, "device").expect("device baseline");
        aggregate(&record).expect("aggregate");
    }
}

#[test]
fn xctrace_parser_ignores_simulators_and_reads_physical() {
    let physical = "My iPhone (27.2.1) (00008140-000529060C82801C)";
    let parsed = super::parse_xctrace_line(physical).expect("physical");
    assert_eq!(parsed["name"], "My iPhone");
    assert_eq!(parsed["os"], "27.2.1");
    assert_eq!(parsed["udid"], "00008140-000529060C82801C");
    assert!(
        super::parse_xctrace_line("iPhone 16 Simulator (27.2) (12345678-1234567812345678)")
            .is_none()
    );
    assert!(super::parse_xctrace_line("MacBook Pro (15.0) (not-a-udid)").is_none());
}
