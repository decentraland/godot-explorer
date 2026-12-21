use std::{
    collections::BTreeMap,
    fs::{self, File},
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    time::{Duration, Instant},
};

use serde_json::{json, Value};

use super::{
    reference::{
        aggregate, check_baseline, compare_commits, pin, random_hex, reduce_run, report, require,
        root, save, Preflight, ReduceOpts, FIXED, SDK,
    },
    sha256::{sha256_file, sha256_hex},
};

use super::BResult;

pub const APP: &str = "org.decentraland.godotexplorer";

fn is_ios_id(value: &str) -> bool {
    let hex = |c: char| c.is_ascii_hexdigit();
    if value.len() == 40 && value.chars().all(hex) {
        return true;
    }
    value.len() == 25
        && value.chars().enumerate().all(|(index, character)| {
            if index == 8 {
                character == '-'
            } else {
                hex(character)
            }
        })
}

fn command(
    program: &str,
    args: &[String],
    timeout: u64,
    cwd: Option<&Path>,
    envs: &[(&str, String)],
) -> BResult<String> {
    let token = random_hex(8);
    let stdout_path = std::env::temp_dir().join(format!("gpbench-cmd-{token}.out"));
    let stderr_path = std::env::temp_dir().join(format!("gpbench-cmd-{token}.err"));
    let stdout_file = File::create(&stdout_path).map_err(|error| format!("{program}: {error}"))?;
    let stderr_file = File::create(&stderr_path).map_err(|error| format!("{program}: {error}"))?;
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout_file))
        .stderr(Stdio::from(stderr_file));
    if let Some(directory) = cwd {
        command.current_dir(directory);
    }
    for (key, value) in envs {
        command.env(key, value);
    }
    let child = command
        .spawn()
        .map_err(|error| format!("{program}: {error}"));
    let mut child = match child {
        Ok(child) => child,
        Err(error) => {
            let _ = fs::remove_file(&stdout_path);
            let _ = fs::remove_file(&stderr_path);
            return Err(error);
        }
    };
    let status = match wait_status(&mut child, timeout, program) {
        Ok(status) => status,
        Err(error) => {
            let _ = fs::remove_file(&stdout_path);
            let _ = fs::remove_file(&stderr_path);
            return Err(error);
        }
    };
    let stdout = fs::read(&stdout_path).unwrap_or_default();
    let stderr = fs::read(&stderr_path).unwrap_or_default();
    let _ = fs::remove_file(&stdout_path);
    let _ = fs::remove_file(&stderr_path);
    if !status.success() {
        let text = if stderr.is_empty() { stdout } else { stderr };
        let text = String::from_utf8_lossy(&text);
        let tail: String = text
            .chars()
            .rev()
            .take(500)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        return Err(format!("{program}: {tail}"));
    }
    Ok(String::from_utf8_lossy(&stdout).trim().to_string())
}

fn run(
    program: &str,
    args: &[&str],
    timeout: u64,
    cwd: Option<&Path>,
    envs: &[(&str, String)],
) -> BResult<String> {
    let owned: Vec<String> = args.iter().map(|value| value.to_string()).collect();
    command(program, &owned, timeout, cwd, envs)
}

pub fn try_output(program: &str, args: &[&str]) -> String {
    run(program, args, 30, None, &[]).unwrap_or_default()
}

fn wait_status(child: &mut Child, timeout: u64, program: &str) -> BResult<ExitStatus> {
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) => {
                if started.elapsed() >= Duration::from_secs(timeout) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{program} timeout"));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(error) => return Err(format!("{program}: {error}")),
        }
    }
}

fn run_to_file(program: &str, args: &[&str], timeout: u64, destination: &Path) -> BResult<()> {
    let file =
        File::create(destination).map_err(|error| format!("{}: {error}", destination.display()))?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::from(file))
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("{program}: {error}"))?;
    let status = wait_status(&mut child, timeout, program)?;
    if !status.success() {
        return Err(format!("{program}: failed"));
    }
    Ok(())
}

fn percent_encode(value: &str) -> String {
    let mut encoded = String::new();
    for byte in value.bytes() {
        let character = byte as char;
        if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.' | '~') {
            encoded.push(character);
        } else if character == ' ' {
            encoded.push('+');
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn digest_mapping(mapping: &BTreeMap<String, String>) -> BResult<String> {
    let text = serde_json::to_string(mapping).map_err(|error| error.to_string())?;
    Ok(sha256_hex(text.as_bytes()))
}

fn hash_paths(paths: &[PathBuf]) -> BResult<Vec<String>> {
    let mut hashes = Vec::with_capacity(paths.len());
    for chunk in paths.chunks(100) {
        let path_args: Vec<String> = chunk
            .iter()
            .map(|path| path.to_string_lossy().to_string())
            .collect();
        let mut shasum_args = vec!["-a".to_string(), "256".to_string()];
        shasum_args.extend(path_args.clone());
        let output = command("shasum", &shasum_args, 120, None, &[])
            .or_else(|_| command("sha256sum", &path_args, 120, None, &[]));
        match output {
            Ok(text) => {
                let lines: Vec<&str> = text.lines().collect();
                require(lines.len() == chunk.len(), "unexpected hash output")?;
                for line in lines {
                    let hash = line.split_whitespace().next().unwrap_or_default();
                    require(is_hex(hash, 64), "unexpected hash output")?;
                    hashes.push(hash.to_string());
                }
            }
            Err(_) => {
                for path in chunk {
                    hashes.push(sha256_file(path)?);
                }
            }
        }
    }
    Ok(hashes)
}

fn is_hex(text: &str, len: usize) -> bool {
    text.len() == len
        && text
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn fingerprint(url: &str, scene: &Path) -> BResult<(String, String)> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .post(format!("{url}/content/entities/active"))
        .header("Content-Type", "application/json")
        .body(r#"{"pointers":["0,0"]}"#)
        .send()
        .map_err(|error| error.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("HTTP {status}"));
    }
    let entities: Value = response.json().map_err(|error| error.to_string())?;
    let list = entities
        .as_array()
        .ok_or_else(|| "wrong preview scene".to_string())?;
    require(list.len() == 1, "wrong preview scene")?;
    let pointers = list[0]
        .get("pointers")
        .and_then(Value::as_array)
        .ok_or_else(|| "wrong preview scene".to_string())?;
    require(
        pointers
            .iter()
            .any(|pointer| pointer.as_str() == Some("0,0")),
        "wrong preview scene",
    )?;
    let content = list[0]
        .get("content")
        .and_then(Value::as_array)
        .ok_or_else(|| "missing built content".to_string())?;
    let mut files = BTreeMap::new();
    for entry in content {
        let file = entry
            .get("file")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing built content".to_string())?
            .to_lowercase();
        let hash = entry
            .get("hash")
            .and_then(Value::as_str)
            .ok_or_else(|| "missing built content".to_string())?;
        files.insert(file, hash.to_string());
    }
    require(
        files.contains_key("bin/index.js") && files.contains_key("main.crdt"),
        "missing built content",
    )?;
    let mut local = BTreeMap::new();
    for entry in walkdir::WalkDir::new(scene).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = match entry.path().strip_prefix(scene) {
            Ok(path) => path,
            Err(_) => continue,
        };
        if relative
            .components()
            .any(|component| component.as_os_str() == "node_modules")
        {
            continue;
        }
        local.insert(
            relative.to_string_lossy().replace('\\', "/").to_lowercase(),
            entry.path().to_path_buf(),
        );
    }
    let names: Vec<&String> = files.keys().collect();
    let paths: Vec<PathBuf> = names
        .iter()
        .map(|name| {
            local
                .get(*name)
                .cloned()
                .ok_or_else(|| format!("missing local file: {name}"))
        })
        .collect::<BResult<Vec<_>>>()?;
    let digests = hash_paths(&paths)?;
    let mut hashes = BTreeMap::new();
    for (name, digest) in names.iter().zip(digests) {
        hashes.insert((*name).clone(), digest);
    }
    Ok((digest_mapping(&files)?, digest_mapping(&hashes)?))
}

pub fn fixed_scene() -> BResult<PathBuf> {
    let pin = pin()?;
    let cache = root()
        .join("bench-results")
        .join("fixed-preview")
        .join(format!("{pin}-{SDK}"));
    let scene = cache.join("central-plaza");
    if cache.join(".ready").is_file() {
        return Ok(scene);
    }
    if let Some(parent) = cache.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?;
    }
    let parent = cache
        .parent()
        .ok_or_else(|| "bad preview cache path".to_string())?;
    let tmp = parent.join(format!("fixed-{}", random_hex(8)));
    fs::create_dir_all(&tmp).map_err(|error| format!("{}: {error}", tmp.display()))?;
    let result = build_fixed_scene(&tmp, &cache);
    if result.is_err() {
        let _ = fs::remove_dir_all(&tmp);
        return result.map(|value| value.0);
    }
    let built = result.unwrap().0;
    Ok(built)
}

fn build_fixed_scene(tmp: &Path, cache: &Path) -> BResult<(PathBuf, ())> {
    let pin = pin()?;
    let archive = tmp.join("fixed.tar.gz");
    run_to_file(
        "gh",
        &[
            "api",
            &format!("repos/decentraland-scenes/Genesis-Plaza-2025/tarball/{pin}"),
        ],
        600,
        &archive,
    )
    .map_err(|_| "cannot obtain FIXED scene; check gh repository access".to_string())?;
    let tmp_string = tmp.to_string_lossy().to_string();
    run(
        "tar",
        &[
            "-xzf",
            &archive.to_string_lossy(),
            "--strip-components",
            "1",
            "-C",
            &tmp_string,
        ],
        180,
        None,
        &[],
    )?;
    let built = tmp.join("central-plaza");
    let npm_cache = cache
        .parent()
        .unwrap_or(tmp)
        .join("npm")
        .to_string_lossy()
        .to_string();
    let envs = vec![
        ("npm_config_cache", npm_cache),
        ("CI", "true".to_string()),
        ("DCL_DISABLE_ANALYTICS", "true".to_string()),
    ];
    run(
        "npm",
        &[
            "install",
            "--no-save",
            "--no-audit",
            "--no-fund",
            "--ignore-scripts",
            &format!("@dcl/sdk-commands@{SDK}"),
            "@dcl/asset-packs@2.15.3",
        ],
        360,
        Some(&built),
        &envs,
    )?;
    let sdk = built.join("node_modules/.bin/sdk-commands");
    run(
        &sdk.to_string_lossy(),
        &["build", "--production", "--skip-install"],
        180,
        Some(&built),
        &envs,
    )?;
    if cache.exists() {
        fs::remove_dir_all(cache).map_err(|error| format!("{}: {error}", cache.display()))?;
    }
    fs::rename(tmp, cache).map_err(|error| format!("{}: {error}", cache.display()))?;
    fs::write(cache.join(".ready"), "").map_err(|error| error.to_string())?;
    Ok((cache.join("central-plaza"), ()))
}

#[cfg(unix)]
fn spawn_process(command: &mut Command) -> std::io::Result<Child> {
    use std::os::unix::process::CommandExt;
    unsafe {
        command.pre_exec(|| {
            if libc::setpgid(0, 0) == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    command.spawn()
}

#[cfg(not(unix))]
fn spawn_process(command: &mut Command) -> std::io::Result<Child> {
    command.spawn()
}

fn terminate_child(child: &mut Child) {
    if child.try_wait().ok().flatten().is_some() {
        return;
    }
    #[cfg(unix)]
    {
        let pid = child.id() as i32;
        unsafe {
            libc::kill(-pid, libc::SIGTERM);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = child.kill();
    }
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(10) {
        if child.try_wait().ok().flatten().is_some() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    #[cfg(unix)]
    {
        let pid = child.id() as i32;
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    {
        let _ = child.kill();
    }
    let _ = child.wait();
}

pub fn with_preview_server<T, F>(work: &Path, host: &str, callback: F) -> BResult<T>
where
    F: FnOnce(&str, &(String, String)) -> BResult<T>,
{
    let scene = fixed_scene()?;
    let sdk = scene.join("node_modules/.bin/sdk-commands");
    let mut envs: Vec<(&str, String)> = Vec::new();
    let npm_cache = root()
        .join("bench-results/fixed-preview/npm")
        .to_string_lossy()
        .to_string();
    envs.push(("npm_config_cache", npm_cache));
    envs.push(("CI", "true".to_string()));
    envs.push(("DCL_DISABLE_ANALYTICS", "true".to_string()));
    let listener = std::net::TcpListener::bind("0.0.0.0:0")
        .map_err(|error| format!("preview port: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("preview port: {error}"))?
        .port();
    drop(listener);
    let url = format!("http://{host}:{port}");
    let log_path = work.join("preview.log");
    let log = File::create(&log_path).map_err(|error| error.to_string())?;
    let log_err = log.try_clone().map_err(|error| error.to_string())?;
    let mut command = Command::new(&sdk);
    command
        .args([
            "start",
            "--no-client",
            "--skip-build",
            "--no-watch",
            "--port",
            &port.to_string(),
        ])
        .current_dir(&scene)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    for (key, value) in &envs {
        command.env(key, value);
    }
    let mut child =
        spawn_process(&mut command).map_err(|error| format!("{}: {error}", sdk.display()))?;
    let deadline = Instant::now() + Duration::from_secs(180);
    let mut result: Option<BResult<T>> = None;
    while Instant::now() < deadline && result.is_none() {
        if child.try_wait().ok().flatten().is_some() {
            break;
        }
        match fingerprint(&url, &scene) {
            Ok(content) => {
                if child.try_wait().ok().flatten().is_some() {
                    result = Some(Err("preview exited".to_string()));
                    break;
                }
                if content.1 != FIXED {
                    result = Some(Err(format!(
                        "published bytes differ from FIXED: {}",
                        content.1
                    )));
                    break;
                }
                println!("FIXED {} | sdk {} | content {}", pin()?, SDK, content.1);
                result = Some(callback(&url, &content));
                break;
            }
            Err(_) => std::thread::sleep(Duration::from_secs(1)),
        }
    }
    let outcome = match result {
        Some(value) => value,
        None => {
            let tail = fs::read(&log_path)
                .map(|bytes| {
                    let text = String::from_utf8_lossy(&bytes);
                    let start = text.len().saturating_sub(500);
                    text[start..].to_string()
                })
                .unwrap_or_default();
            Err(format!("FIXED preview failed: {tail}"))
        }
    };
    terminate_child(&mut child);
    outcome
}

pub fn check_content() -> BResult<()> {
    let mut digests = Vec::new();
    for index in 0..2 {
        let tmp = std::env::temp_dir().join(format!("gpbench-content-{}-{index}", random_hex(6)));
        fs::create_dir_all(&tmp).map_err(|error| error.to_string())?;
        let result = with_preview_server(&tmp, "127.0.0.1", |url, content| {
            let actual = fingerprint(url, &fixed_scene()?)?;
            require(&actual == content, "preview changed while serving")?;
            Ok(actual.1)
        });
        let _ = fs::remove_dir_all(&tmp);
        digests.push(result?);
    }
    require(
        digests[0] == digests[1],
        "FIXED bytes differ across clean builds",
    )?;
    println!("PASS: same published bytes across two clean previews (host only, no device)");
    Ok(())
}

pub fn deeplink(url: &str, tag: &str) -> String {
    let pairs = [
        ("preview", url.to_string()),
        ("position", "0,0".to_string()),
        ("gp-benchmark", "true".to_string()),
        ("bench-reference", "1".to_string()),
        ("pulse", "false".to_string()),
        ("bench-tag", tag.to_string()),
        ("bench-warmup", "30".to_string()),
        ("bench-sample", "30".to_string()),
        ("force-graphic-profile", "3".to_string()),
        ("fixed-skybox-time", "true".to_string()),
    ];
    let query = pairs
        .iter()
        .map(|(key, value)| format!("{}={}", percent_encode(key), percent_encode(value)))
        .collect::<Vec<_>>()
        .join("&");
    format!("decentraland://open?{query}")
}

#[derive(Clone)]
pub struct Phone {
    pub platform: String,
    pub serial: String,
    pub key: String,
    pub android: bool,
    pub work: PathBuf,
}

impl Phone {
    pub fn new(platform: &str, serial: &str, work: &Path) -> Self {
        let key = super::reference::sha256_device_key(serial);
        Self {
            platform: platform.to_string(),
            serial: serial.to_string(),
            key,
            android: platform == "Android",
            work: work.to_path_buf(),
        }
    }

    fn adb(&self, args: &[&str]) -> BResult<String> {
        let mut owned = vec!["-s".to_string(), self.serial.clone()];
        owned.extend(args.iter().map(|arg| arg.to_string()));
        command("adb", &owned, 180, None, &[])
    }

    fn ios(&self, action: &str, sub: &str, args: &[&str], timeout: u64) -> BResult<String> {
        let mut owned = vec![
            "device".to_string(),
            action.to_string(),
            sub.to_string(),
            "--device".to_string(),
            self.serial.clone(),
        ];
        owned.extend(args.iter().map(|arg| arg.to_string()));
        command("xcrun", &owned, timeout, None, &[])
    }

    pub fn installation(&self) -> BResult<Option<String>> {
        if self.android {
            require(self.adb(&["get-state"])? == "device", "adb not ready")?;
            require(
                self.adb(&["shell", "getprop ro.kernel.qemu"])? != "1",
                "emulator",
            )?;
            let packages = self.adb(&["shell", &format!("pm list packages {APP}")])?;
            require(
                packages.lines().all(|line| line.starts_with("package:")),
                "cannot list installed apps",
            )?;
            if !packages
                .lines()
                .any(|line| line == format!("package:{APP}"))
            {
                return Ok(None);
            }
            let path = self.adb(&["shell", &format!("pm path {APP}")])?;
            let package = self.adb(&["shell", &format!("dumpsys package {APP}")])?;
            let updated = package
                .lines()
                .find_map(|line| {
                    line.find("lastUpdateTime=")
                        .map(|index| line[index + "lastUpdateTime=".len()..].trim_end())
                })
                .ok_or_else(|| "unknown installed package identity".to_string())?;
            require(
                path.starts_with("package:") && !updated.is_empty(),
                "unknown installed package identity",
            )?;
            let identity = format!("{path}{updated}");
            Ok(Some(sha256_hex(identity.as_bytes())))
        } else {
            require(
                is_ios_id(&self.serial),
                "use hardware UDID, not device name or CoreDevice UUID",
            )?;
            let apps = self.work.join(format!("apps-{}.json", random_hex(16)));
            let apps_string = apps.to_string_lossy().to_string();
            self.ios("info", "apps", &["--json-output", &apps_string], 30)?;
            let data = super::reference::read_json(&apps)?;
            let entries = data
                .get("result")
                .and_then(|result| result.get("apps"))
                .and_then(Value::as_array)
                .ok_or_else(|| "unknown installed app identity".to_string())?;
            let app = entries
                .iter()
                .find(|entry| entry.get("bundleIdentifier").and_then(Value::as_str) == Some(APP));
            let Some(app) = app else {
                return Ok(None);
            };
            let url = app
                .get("url")
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty());
            let version = app
                .get("bundleVersion")
                .and_then(Value::as_str)
                .filter(|value| !value.is_empty());
            let (Some(url), Some(version)) = (url, version) else {
                return Err("unknown installed app identity".to_string());
            };
            let identity = format!("{url}{version}");
            Ok(Some(sha256_hex(identity.as_bytes())))
        }
    }

    pub fn prepare(&self, install: Option<&Path>, managed: Option<&str>) -> BResult<()> {
        let installed = self.installation()?;
        let Some(install) = install else {
            require(installed.is_some(), "CI app not installed")?;
            return Ok(());
        };
        require(
            installed.is_none() || (managed.is_some() && managed == installed.as_deref()),
            "refusing to replace an existing app not installed by this runner",
        )?;
        if self.android {
            let path_string = install.to_string_lossy().to_string();
            require(
                run(
                    "apkanalyzer",
                    &["manifest", "application-id", &path_string],
                    60,
                    None,
                    &[],
                )? == APP,
                "wrong APK",
            )?;
            let absolute = fs::canonicalize(install).unwrap_or_else(|_| install.to_path_buf());
            let mode = if installed.is_some() { "-r" } else { "-R" };
            let output = self.adb(&["install", mode, &absolute.to_string_lossy()])?;
            require(output.contains("Success"), "install failed")?;
        } else {
            let plist = install.join("Info.plist");
            let identifier = run(
                "plutil",
                &[
                    "-extract",
                    "CFBundleIdentifier",
                    "raw",
                    "-o",
                    "-",
                    &plist.to_string_lossy(),
                ],
                30,
                None,
                &[],
            )?;
            require(identifier == APP, "wrong app")?;
            let absolute = fs::canonicalize(install).unwrap_or_else(|_| install.to_path_buf());
            self.ios("install", "app", &[&absolute.to_string_lossy()], 180)?;
        }
        Ok(())
    }

    pub fn provision(&self, sha: &str, builds: Option<&Path>, folder: &Path) -> BResult<()> {
        let receipt = folder.join("installation.json");
        let previous = if receipt.is_file() {
            super::reference::read_json(&receipt)?
        } else {
            json!({})
        };
        let installed = self.installation()?;
        if let Some(installed) = &installed {
            require(
                previous.get("identity").and_then(Value::as_str) == Some(installed.as_str()),
                "refusing to replace an unmanaged installation; use a clean lab phone",
            )?;
            if previous.get("sha").and_then(Value::as_str) == Some(sha) {
                return Ok(());
            }
        }
        let artifact = if let Some(builds) = builds {
            let suffix = if self.android { ".apk" } else { ".app" };
            let artifact = builds.join(format!("{sha}{suffix}"));
            require(
                artifact.exists(),
                &format!("missing CI artifact: {}", artifact.display()),
            )?;
            artifact
        } else {
            require(
                self.android,
                "iOS requires --builds with signed <sha>.app directories",
            )?;
            let artifact = self.work.join(format!("{sha}.apk"));
            let url = format!(
                "https://mobile-artifacts.dclregenesislabs.xyz/android/main/{sha}/decentraland.godot.client.apk"
            );
            println!("Fetching main CI APK for {sha}");
            let client = reqwest::blocking::Client::builder()
                .timeout(Duration::from_secs(180))
                .build()
                .map_err(|error| error.to_string())?;
            let mut response = client.get(&url).send().map_err(|error| {
                format!("cannot fetch CI APK for {sha}: {error}; supply --builds")
            })?;
            if !response.status().is_success() {
                return Err(format!(
                    "cannot fetch CI APK for {sha}: HTTP {}; supply --builds",
                    response.status()
                ));
            }
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&artifact)
                .map_err(|error| {
                    format!("cannot fetch CI APK for {sha}: {error}; supply --builds")
                })?;
            response.copy_to(&mut file).map_err(|error| {
                format!("cannot fetch CI APK for {sha}: {error}; supply --builds")
            })?;
            artifact
        };
        self.prepare(Some(&artifact), installed.as_deref())?;
        let identity = self
            .installation()?
            .ok_or_else(|| "cannot verify installation".to_string())?;
        fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        fs::write(
            &receipt,
            format!(
                "{}\n",
                serde_json::to_string(&json!({"identity": identity, "sha": sha}))
                    .map_err(|error| error.to_string())?
            ),
        )
        .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn pull(&self, name: &str, timeout: u64) -> BResult<Value> {
        let deadline = Instant::now() + Duration::from_secs(timeout);
        let mut error = "no result".to_string();
        while Instant::now() < deadline {
            let target = self.work.join(random_hex(16));
            let result = (|| -> BResult<Value> {
                if self.android {
                    self.adb(&[
                        "pull",
                        &format!("/sdcard/Android/data/{APP}/files/gp-benchmark/{name}"),
                        &target.to_string_lossy(),
                    ])?;
                } else {
                    let source = format!("Documents/{name}");
                    self.ios(
                        "copy",
                        "from",
                        &[
                            "--domain-type",
                            "appDataContainer",
                            "--domain-identifier",
                            APP,
                            "--source",
                            &source,
                            "--destination",
                            &target.to_string_lossy(),
                        ],
                        30,
                    )?;
                }
                let text = fs::read_to_string(&target)
                    .map_err(|error| error.to_string())?
                    .trim()
                    .to_string();
                if name.ends_with(".json") {
                    serde_json::from_str(&text).map_err(|error| error.to_string())
                } else {
                    Ok(Value::String(text))
                }
            })();
            match result {
                Ok(value) => return Ok(value),
                Err(reason) => {
                    error = reason;
                    std::thread::sleep(Duration::from_secs(3));
                }
            }
        }
        Err(format!(
            "{name} timeout: check foreground, permissions and release support: {error}"
        ))
    }

    fn thermal_status(&self) -> BResult<i64> {
        let status = self.adb(&["shell", "dumpsys thermalservice"])?;
        let marker = "Thermal Status:";
        let position = status
            .find(marker)
            .ok_or_else(|| "missing thermalservice".to_string())?;
        let rest = status[position + marker.len()..].trim_start();
        let digits: String = rest
            .chars()
            .take_while(|character| character.is_ascii_digit())
            .collect();
        require(!digits.is_empty(), "missing thermalservice")?;
        digits
            .parse::<i64>()
            .map_err(|_| "missing thermalservice".to_string())
    }

    pub fn wait_cool(&self) -> BResult<Preflight> {
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(120) {
            let (cool, celsius) = if self.android {
                let level = self.thermal_status()?;
                let battery = self.adb(&["shell", "dumpsys battery"])?;
                let marker = "temperature:";
                let position = battery
                    .find(marker)
                    .ok_or_else(|| "missing battery temperature".to_string())?;
                let rest = battery[position + marker.len()..].trim_start();
                let digits: String = rest
                    .chars()
                    .take_while(|character| character.is_ascii_digit())
                    .collect();
                let temperature: i64 = digits
                    .parse()
                    .map_err(|_| "missing battery temperature".to_string())?;
                require(temperature > 0, "missing battery temperature")?;
                let celsius = temperature as f64 / 10.0;
                (level == 0 && celsius <= 38.0, Some(celsius))
            } else {
                let token = random_hex(16).to_uppercase();
                let flag = format!("--gp-thermal={token}");
                self.ios(
                    "process",
                    "launch",
                    &["--terminate-existing", APP, "--", &flag],
                    30,
                )?;
                let state = self.pull(&format!("gp-thermal-{token}.txt"), 30)?;
                let state = state.as_str().unwrap_or_default().to_string();
                require(
                    matches!(state.as_str(), "nominal" | "fair" | "serious" | "critical"),
                    "unknown iOS thermal state",
                )?;
                (state == "nominal", None)
            };
            if cool {
                return Ok(Preflight {
                    state: "nominal".to_string(),
                    celsius,
                    wait_s: started.elapsed().as_secs_f64().round() as i64,
                });
            }
            println!("Waiting for nominal thermal state...");
            std::thread::sleep(Duration::from_secs(30));
        }
        Err("device did not cool within 2 min".to_string())
    }

    pub fn measure(
        &self,
        url: &str,
        content: &(String, String),
        sha: &str,
    ) -> BResult<(String, Value, Value)> {
        let tag = format!("ref-{}", random_hex(16));
        let link = deeplink(url, &tag);
        let preflight = self.wait_cool()?;
        if self.android {
            self.adb(&["shell", &format!("am force-stop {APP}")])?;
            let launch = self.adb(&[
                "shell",
                &format!("am start -W -a android.intent.action.VIEW -d '{link}' {APP}"),
            ])?;
            require(launch.contains("Status: ok"), "launch failed")?;
        } else {
            self.ios(
                "process",
                "launch",
                &["--terminate-existing", "--payload-url", &link, APP],
                30,
            )?;
        }
        let name = format!("{tag}.json");
        let remote = if self.android {
            name
        } else {
            format!("output/gp-benchmark/{name}")
        };
        let raw = self.pull(&remote, 200)?;
        let after = fingerprint(url, &fixed_scene()?)?;
        require(&after == content, "preview changed")?;
        let reduced = reduce_run(
            &raw,
            &ReduceOpts {
                tag: &tag,
                platform: &self.platform,
                sha,
                device: &self.key,
                preview: url,
                content: (&content.0, &content.1),
                preflight: &preflight,
            },
        )?;
        Ok((reduced.build, reduced.conditions, reduced.run))
    }
}

#[allow(dead_code)]
pub fn series(
    phone: &Phone,
    url: &str,
    content: &(String, String),
    sha: &str,
    identity: Option<&(String, Value)>,
) -> BResult<Value> {
    let (build, conditions, run) = phone.measure(url, content, sha)?;
    if let Some((expected_build, expected_conditions)) = identity {
        require(
            &build == expected_build && super::reference::json_eq(&conditions, expected_conditions),
            "build or conditions differ",
        )?;
    }
    let record = json!({
        "schema": 1,
        "kind": "device",
        "sha": sha,
        "build": build,
        "conditions": conditions,
        "runs": [run],
        "discarded": [],
    });
    aggregate(&record)?;
    if let Some(metrics) = record
        .get("runs")
        .and_then(|runs| runs.get(0))
        .and_then(|run| run.get("metrics"))
    {
        println!("{}", metrics);
    }
    Ok(record)
}

pub fn commit_sha(value: &str) -> BResult<String> {
    let valid = (7..=40).contains(&value.len())
        && value.chars().all(|character| character.is_ascii_hexdigit());
    require(valid, "expected commit SHA, not branch name")?;
    if value.len() == 40 {
        return Ok(value.to_lowercase());
    }
    let revision = format!("{value}^{{commit}}");
    run(
        "git",
        &["rev-parse", "--verify", &revision],
        60,
        Some(&root()),
        &[],
    )
}

pub struct CaptureArgs {
    pub command: String,
    pub base: Option<String>,
    pub current: Option<String>,
    pub device: String,
    pub platform: Option<String>,
    pub host: Option<String>,
    pub builds: Option<PathBuf>,
    pub installed: bool,
    pub sha: Option<String>,
    pub baseline: bool,
    pub against: Option<PathBuf>,
    pub install: Option<PathBuf>,
    pub out: Option<PathBuf>,
}

fn valid_serial(value: &str) -> bool {
    !value.is_empty()
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '_' || character == '-'
        })
}

fn is_private_ip(host: &str) -> bool {
    let Ok(address) = host.parse::<std::net::Ipv4Addr>() else {
        return false;
    };
    let octets = address.octets();
    let private = octets[0] == 10
        || (octets[0] == 172 && (16..=31).contains(&octets[1]))
        || (octets[0] == 192 && octets[1] == 168)
        || (octets[0] == 169 && octets[1] == 254);
    private && !address.is_loopback() && !address.is_unspecified()
}

pub fn capture(args: &mut CaptureArgs) -> BResult<()> {
    require(valid_serial(&args.device), "USB serial required")?;
    let platform = match args.platform.as_deref() {
        Some(value) => value.to_string(),
        None if is_ios_id(&args.device) => "iOS".to_string(),
        None => "Android".to_string(),
    };
    if platform == "iOS" {
        require(is_ios_id(&args.device), "expected iOS hardware UDID")?;
        args.device = if args.device.contains('-') {
            args.device.to_uppercase()
        } else {
            args.device.to_lowercase()
        };
    }
    let pair = args.command == "commits";
    let mut baseline: Option<Value> = None;
    let base;
    let current;
    if pair {
        base = commit_sha(
            args.base
                .as_deref()
                .ok_or_else(|| "missing base".to_string())?,
        )?;
        current = commit_sha(
            args.current
                .as_deref()
                .ok_or_else(|| "missing current".to_string())?,
        )?;
        require(
            platform == "Android" || args.builds.is_some() || args.installed,
            "iOS needs --builds or --installed",
        )?;
    } else {
        base = String::new();
        current = String::new();
        let sha = args.sha.clone().ok_or_else(|| "missing sha".to_string())?;
        require(
            sha.len() == 40
                && sha.chars().all(|character| {
                    character.is_ascii_hexdigit() && !character.is_ascii_uppercase()
                }),
            "expected full CI SHA",
        )?;
        let out = args.out.as_ref().ok_or_else(|| "missing out".to_string())?;
        require(!out.exists(), "output exists")?;
        if let Some(against) = &args.against {
            let value = super::reference::read_json(against)?;
            check_baseline(&value, "device")?;
            baseline = Some(value);
        }
    }
    let host = if let Some(host) = args.host.clone() {
        host
    } else {
        let socket = std::net::UdpSocket::bind("0.0.0.0:0")
            .map_err(|error| format!("host detection: {error}"))?;
        socket
            .connect("192.0.2.1:9")
            .map_err(|error| format!("host detection: {error}"))?;
        socket
            .local_addr()
            .map_err(|error| format!("host detection: {error}"))?
            .ip()
            .to_string()
    };
    require(
        is_private_ip(&host),
        "pass --host with a reachable LAN IPv4",
    )?;
    let tmp =
        std::env::temp_dir().join(format!("gpbench-{}-{}", std::process::id(), random_hex(8)));
    fs::create_dir_all(&tmp).map_err(|error| error.to_string())?;
    let outcome = with_preview_server(&tmp, &host, |url, content| {
        let phone = Phone::new(&platform, &args.device, &tmp);
        let folder = root().join("bench-results").join(&phone.key);
        for_measure_closure(
            pair, args, &phone, &folder, url, content, &base, &current, &baseline,
        )
    });
    let _ = fs::remove_dir_all(&tmp);
    outcome
}

#[allow(clippy::too_many_arguments)]
fn for_measure_closure(
    pair: bool,
    args: &CaptureArgs,
    phone: &Phone,
    folder: &Path,
    url: &str,
    content: &(String, String),
    base: &str,
    current: &str,
    baseline: &Option<Value>,
) -> BResult<()> {
    let mut measure = |sha: &str| -> BResult<Value> {
        if pair && !args.installed {
            phone.provision(sha, args.builds.as_deref(), folder)?;
        } else {
            let install = if pair { None } else { args.install.as_deref() };
            phone.prepare(install, None)?;
        }
        println!("Measuring {sha} (one launch: 30s warmup + 30s sample)");
        let (build, conditions, run) = phone.measure(url, content, sha)?;
        if let Some(reference) = baseline {
            require(
                super::reference::json_eq(
                    &conditions,
                    reference.get("conditions").unwrap_or(&Value::Null),
                ),
                "conditions differ from reference",
            )?;
        }
        let record = super::reference::record_for_sha(sha, &build, conditions, run);
        aggregate(&record)?;
        if let Some(metrics) = record
            .get("runs")
            .and_then(|runs| runs.get(0))
            .and_then(|run| run.get("metrics"))
        {
            println!("{}", metrics);
        }
        Ok(record)
    };
    if pair {
        compare_commits(base, current, &phone.key, folder, &mut measure, "device")
    } else {
        let sha = args.sha.as_deref().unwrap_or_default();
        let record = measure(sha)?;
        if args.baseline {
            check_baseline(&record, "device")?;
        } else {
            let reference = baseline
                .as_ref()
                .ok_or_else(|| "missing reference".to_string())?;
            report(reference, &record)?;
        }
        let out = args.out.as_ref().ok_or_else(|| "missing out".to_string())?;
        save(out, &record)?;
        Ok(())
    }
}
