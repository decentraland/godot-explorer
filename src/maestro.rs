//! `cargo run -- maestro`: builds the full app (Godot + React Native, release engine), installs it
//! on the connected phone and runs the Maestro flows in `rn/.maestro/app` with maestro-runner (the
//! `rn/` dev dependency). `--target ios` does it on an iPhone connected by USB. `--no-godot` builds
//! the Android app without the engine (mock bridge) and runs the mock-bound flows in
//! `rn/.maestro/flows`.

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use crate::{
    build_config,
    consts::EXPORTS_FOLDER,
    export, rn_app,
    rn_app::ANDROID_APK_NAME,
    run,
    ui::{print_message, MessageType},
};

const APP_FLOWS_FOLDER: &str = "./rn/.maestro/app/";
const MOCK_FLOWS_FOLDER: &str = "./rn/.maestro/flows/";
const RUNNER: &str = "./rn/node_modules/.bin/maestro-runner";
const REPORT_FOLDER: &str = "./exports/maestro/";
const ANDROID_PACKAGE: &str = "org.decentraland.godotexplorer";
/// Where `rn_app::build_ios(false)` leaves the device build.
const IOS_APP: &str = "./exports/build-rn/Build/Products/Release-iphoneos/DclRn.app";
/// The Decentraland Foundation team that signs the iOS app; maestro-runner signs its agent with it.
const IOS_TEAM_ID: &str = "8T73XM973P";

/// Every flow of `folder` in file-name order, or the ones whose file name starts with one of
/// `selected` (`04`, `04-discover` and `04-discover.yaml` all pick the same file).
fn resolve_flows(folder: &str, selected: &[String]) -> anyhow::Result<Vec<PathBuf>> {
    let mut all: Vec<PathBuf> = fs::read_dir(folder)?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "yaml"))
        .collect();
    all.sort();
    if selected.is_empty() {
        return Ok(all);
    }
    selected
        .iter()
        .map(|name| {
            all.iter()
                .find(|path| {
                    path.file_name()
                        .is_some_and(|file| file.to_string_lossy().starts_with(name.as_str()))
                })
                .cloned()
                .ok_or_else(|| anyhow::anyhow!("No flow in {folder} starts with `{name}`"))
        })
        .collect()
}

fn connected_android_device() -> anyhow::Result<String> {
    let output = Command::new("adb").arg("devices").output().map_err(|_| {
        anyhow::anyhow!(
            "adb not found: install the Android SDK platform tools and add them to PATH"
        )
    })?;
    let listing = String::from_utf8_lossy(&output.stdout);
    let devices: Vec<&str> = listing
        .lines()
        .skip(1)
        .filter_map(|line| line.strip_suffix("\tdevice"))
        .collect();
    match devices.as_slice() {
        [device] => Ok(device.to_string()),
        [] => Err(anyhow::anyhow!(
            "No Android phone connected (see `adb devices`)"
        )),
        _ => Err(anyhow::anyhow!(
            "Several devices connected ({}): pick one with --device <id>",
            devices.join(", ")
        )),
    }
}

/// The iPhone on the USB cable: maestro-runner reaches a real iPhone through usbmux, so one that
/// is paired only over the network does not count.
fn connected_iphone() -> anyhow::Result<String> {
    let listing = std::env::temp_dir().join("dcl-maestro-devicectl.json");
    Command::new("xcrun")
        .args(["devicectl", "list", "devices", "--json-output"])
        .arg(&listing)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(&listing)?)?;
    let iphones: Vec<(String, String, String)> = json["result"]["devices"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|device| device["hardwareProperties"]["reality"] == "physical")
        .map(|device| {
            let text = |value: &serde_json::Value| value.as_str().unwrap_or_default().to_string();
            (
                text(&device["hardwareProperties"]["udid"]),
                text(&device["deviceProperties"]["name"]),
                text(&device["connectionProperties"]["transportType"]),
            )
        })
        .collect();
    let wired: Vec<&(String, String, String)> = iphones
        .iter()
        .filter(|(_, _, transport)| transport == "wired")
        .collect();
    match wired.as_slice() {
        [(udid, _, _)] => Ok(udid.clone()),
        [] if !iphones.is_empty() => Err(anyhow::anyhow!(
            "{} is paired over the network only: connect it with a USB cable",
            iphones[0].1
        )),
        [] => Err(anyhow::anyhow!("No iPhone connected")),
        _ => Err(anyhow::anyhow!(
            "Several iPhones connected: pick one with --device <udid>"
        )),
    }
}

/// A local build is signed with the local key, so it cannot replace a CI build: that app is
/// removed first. The flows clear the app's data anyway.
fn install_android(device: &str, apk: &Path) -> anyhow::Result<()> {
    print_message(MessageType::Step, "Installing the build");
    let install = || {
        Command::new("adb")
            .args(["-s", device, "install", "-r"])
            .arg(apk)
            .status()
    };
    if install()?.success() {
        return Ok(());
    }
    print_message(
        MessageType::Warning,
        "The installed app is another build: removing it and installing again",
    );
    Command::new("adb")
        .args(["-s", device, "uninstall", ANDROID_PACKAGE])
        .status()?;
    if !install()?.success() {
        return Err(anyhow::anyhow!("Failed to install {}", apk.display()));
    }
    Ok(())
}

/// The same steps as `run --target <platform> -r`: host and target libraries, then the Godot
/// export, which builds the RN app around it. No baked deeplink, so the flows start from a plain
/// launch.
fn build_full_app(platform: &str) -> anyhow::Result<()> {
    build_config::write_build_config("")?;
    run::build(true, false, vec![], None, None)?;
    run::build(true, false, vec![], None, Some(platform))?;
    let format = if platform == "ios" { "ipa" } else { "apk" };
    export::export(Some(platform), format, true, None, false)?;
    if platform == "ios" {
        rn_app::build_ios(false)?;
    }
    Ok(())
}

/// One line per flow from maestro-runner's `report.json`; returns how many failed.
fn print_results(report: &Path) -> anyhow::Result<usize> {
    let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(report)?)?;
    let flows = json["flows"].as_array().cloned().unwrap_or_default();
    println!();
    for flow in &flows {
        let status = flow["status"].as_str().unwrap_or("unknown").to_uppercase();
        let seconds = flow["duration"].as_i64().unwrap_or(0) / 1000;
        let name = flow["name"].as_str().unwrap_or("?");
        println!("{status}  {name}  ({}m {:02}s)", seconds / 60, seconds % 60);
        if let Some(error) = flow["error"].as_str() {
            println!("      {error}");
        }
    }
    Ok(flows
        .iter()
        .filter(|flow| flow["status"] != "passed")
        .count())
}

pub fn run(
    selected: &[String],
    target: &str,
    device: Option<&str>,
    skip_build: bool,
    no_godot: bool,
) -> anyhow::Result<()> {
    let ios = target == "ios";
    if ios && no_godot {
        return Err(anyhow::anyhow!(
            "The mock-bound flows run on Android only (they use the system Back button)"
        ));
    }
    rn_app::ensure_node_modules()?;
    if !Path::new(RUNNER).exists() {
        return Err(anyhow::anyhow!("{RUNNER} is missing: run `npm ci` in rn/"));
    }
    let folder = if no_godot {
        MOCK_FLOWS_FOLDER
    } else {
        APP_FLOWS_FOLDER
    };
    let flows = resolve_flows(folder, selected)?;
    let device = match (device, ios) {
        (Some(device), _) => device.to_string(),
        (None, true) => connected_iphone()?,
        (None, false) => connected_android_device()?,
    };
    print_message(MessageType::Info, &format!("Using device: {device}"));

    if !skip_build {
        match (ios, no_godot) {
            (false, true) => {
                rn_app::build_android("apk", true, false)?;
            }
            _ => build_full_app(target)?,
        }
    }
    if !ios && !skip_build {
        install_android(&device, &Path::new(EXPORTS_FOLDER).join(ANDROID_APK_NAME))?;
    }
    if ios && !Path::new(IOS_APP).exists() {
        return Err(anyhow::anyhow!(
            "{IOS_APP} is missing: run without --skip-build once"
        ));
    }

    let output = Path::new(REPORT_FOLDER);
    if output.exists() {
        fs::remove_dir_all(output)?;
    }
    fs::create_dir_all(output)?;

    print_message(MessageType::Step, "Running the flows (maestro-runner)");
    let mut runner = Command::new(RUNNER);
    runner
        .env("MAESTRO_RUNNER_NO_TELEMETRY", "1")
        .env("MAESTRO_RUNNER_NO_UPDATE_CHECK", "1")
        .args(["--platform", target, "--device", &device, "--output"])
        .arg(output)
        .arg("--flatten");
    if ios {
        // On a real iPhone `clearState` reinstalls the app from this file.
        runner
            .args(["--team-id", IOS_TEAM_ID, "--app-file"])
            .arg(fs::canonicalize(IOS_APP)?);
        if skip_build {
            runner.arg("--no-app-install");
        }
    } else {
        // The default DeviceLab agent stops answering while the engine loads a world (3 of 8 runs).
        runner.args(["--driver", "uiautomator2"]);
    }
    runner.arg("test").args(&flows);
    let runner_passed = runner.status()?.success();

    let report = output.join("report.json");
    let failed = if report.exists() {
        print_results(&report)?
    } else {
        usize::from(!runner_passed)
    };
    let summary = format!(
        "{} of {} flows passed; report in {}",
        flows.len().saturating_sub(failed),
        flows.len(),
        output.join("report.html").display()
    );
    if failed > 0 || !runner_passed {
        print_message(MessageType::Error, &summary);
        return Err(anyhow::anyhow!("Maestro flows failed"));
    }
    print_message(MessageType::Success, &summary);
    Ok(())
}
