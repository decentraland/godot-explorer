mod fixture;
mod mobile;
mod reference;
mod sha256;
#[cfg(test)]
mod tests;

use std::{path::PathBuf, process::exit};

use clap::ArgMatches;
use serde_json::json;

use self::mobile::CaptureArgs;

pub type BResult<T> = Result<T, String>;

pub fn run(matches: &ArgMatches) -> Result<(), anyhow::Error> {
    let outcome = run_inner(matches);
    if let Err(error) = outcome {
        eprintln!("REJECTED: {error}");
        exit(1);
    }
    Ok(())
}

fn run_inner(matches: &ArgMatches) -> BResult<()> {
    let (name, sub) = matches
        .subcommand()
        .ok_or_else(|| "missing bench subcommand".to_string())?;
    match name {
        "phones" => phones(sub.is_present("json")),
        "check-content" => mobile::check_content(),
        "compare" => {
            let reference_path = PathBuf::from(sub.value_of("reference").unwrap_or_default());
            let candidate_path = PathBuf::from(sub.value_of("candidate").unwrap_or_default());
            let baseline = reference::read_json(&reference_path)?;
            if baseline.get("kind").and_then(|value| value.as_str()) == Some("device") {
                reference::check_baseline(&baseline, "device")?;
            }
            let candidate = reference::read_json(&candidate_path)?;
            reference::report(&baseline, &candidate)?;
            Ok(())
        }
        "demo" => {
            let out = PathBuf::from(sub.value_of("out").unwrap_or("bench-results/demo"));
            reference::demo(&out)
        }
        "commits" => {
            let mut args = CaptureArgs {
                command: "commits".to_string(),
                base: Some(sub.value_of("base").unwrap_or_default().to_string()),
                current: Some(sub.value_of("current").unwrap_or_default().to_string()),
                device: sub.value_of("device").unwrap_or_default().to_string(),
                platform: sub.value_of("platform").map(String::from),
                host: sub.value_of("host").map(String::from),
                builds: sub.value_of("builds").map(PathBuf::from),
                installed: sub.is_present("installed"),
                sha: None,
                baseline: false,
                against: None,
                install: None,
                out: None,
            };
            mobile::capture(&mut args)
        }
        "run" => {
            let mut args = CaptureArgs {
                command: "run".to_string(),
                base: None,
                current: None,
                device: sub.value_of("device").unwrap_or_default().to_string(),
                platform: sub.value_of("platform").map(String::from),
                host: sub.value_of("host").map(String::from),
                builds: None,
                installed: sub.is_present("installed"),
                sha: sub.value_of("sha").map(String::from),
                baseline: sub.is_present("baseline"),
                against: sub.value_of("against").map(PathBuf::from),
                install: sub.value_of("install").map(PathBuf::from),
                out: sub.value_of("out").map(PathBuf::from),
            };
            mobile::capture(&mut args)
        }
        other => Err(format!("unknown bench command: {other}")),
    }
}

fn phones(json_output: bool) -> BResult<()> {
    let mut android = Vec::new();
    for line in mobile::try_output("adb", &["devices", "-l"]).lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 2 && parts[1] == "device" && !parts[0].starts_with("emulator-") {
            let model = parts
                .iter()
                .find_map(|part| part.strip_prefix("model:"))
                .unwrap_or("unknown");
            android.push(json!({"serial": parts[0], "model": model}));
        }
    }
    let mut ios = Vec::new();
    let devices = mobile::try_output("xcrun", &["xctrace", "list", "devices"]);
    let before_simulators = devices.split("== Simulators ==").next().unwrap_or_default();
    for line in before_simulators.lines() {
        if let Some(entry) = parse_xctrace_line(line) {
            ios.push(entry);
        }
    }
    let cli = std::env::var("HOME")
        .ok()
        .map(|home| PathBuf::from(home).join(".local/bin/dcl-phone"));
    let queue = cli.filter(|path| path.is_file()).map(|path| {
        mobile::try_output(&path.to_string_lossy(), &["status"])
            .trim()
            .to_string()
    });
    let result = json!({"android": android, "ios": ios, "queue": queue});
    if json_output {
        println!(
            "{}",
            serde_json::to_string_pretty(&result).map_err(|error| error.to_string())?
        );
        return Ok(());
    }
    println!("Android phones (adb serials):");
    for phone in result["android"].as_array().into_iter().flatten() {
        println!(
            "  {}  {}",
            phone["serial"].as_str().unwrap_or_default(),
            phone["model"].as_str().unwrap_or_default()
        );
    }
    if result["android"].as_array().is_none_or(Vec::is_empty) {
        println!("  none");
    }
    println!("iPhone hardware UDIDs (xcrun xctrace):");
    for phone in result["ios"].as_array().into_iter().flatten() {
        println!(
            "  {}  {}  iOS {}",
            phone["udid"].as_str().unwrap_or_default(),
            phone["name"].as_str().unwrap_or_default(),
            phone["os"].as_str().unwrap_or_default()
        );
    }
    if result["ios"].as_array().is_none_or(Vec::is_empty) {
        println!("  none");
    }
    if let Some(queue) = result["queue"].as_str() {
        println!("Lab queue:");
        for line in queue.lines() {
            println!("  {line}");
        }
    }
    Ok(())
}

fn parse_xctrace_line(line: &str) -> Option<serde_json::Value> {
    if !line.ends_with(')') || line.contains("Simulator") {
        return None;
    }
    let last_open = line.rfind(" (")?;
    let udid = &line[last_open + 2..line.len() - 1];
    let valid_udid = (8..=40).contains(&udid.len())
        && udid.chars().next().is_some_and(|c| c.is_ascii_hexdigit())
        && udid.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if !valid_udid {
        return None;
    }
    let prefix = &line[..last_open];
    let os_open = prefix.rfind(" (")?;
    if !prefix.ends_with(')') {
        return None;
    }
    let os = &prefix[os_open + 2..prefix.len() - 1];
    let name = prefix[..os_open].trim();
    if name.is_empty() || os.contains('(') || os.contains(')') {
        return None;
    }
    Some(json!({"name": name, "os": os, "udid": udid}))
}
