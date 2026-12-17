# Mobile release reference · #3419

Compare **two CI builds on one physical phone**. This is not the FIXED vs LIVE profiling experiment. There is no LIVE mode, desktop score, Perfetto dependency or pre-populated device baseline. The first reference needs a `main` CI release containing the new telemetry. Older APKs/IPAs cannot provide these measurements retroactively. Never patch a build to make it pass.

## Prepare a dedicated lab phone

* Use a Galaxy A54 and one iPhone, separately. Get exclusive use from QA first. Keep the phone unlocked, foreground, on the same network, with unchanged display refresh, power mode and charging state. Use only a lab guest. Pair USB and authorize debugging, local network access and any OS prompts once, before unattended work. Never point this at someone's phone. The runner cold-restarts the selected package and takes `/tmp/pi-s32-device-<id>.lock`; it never clears data, uninstalls, replaces an install or grants permissions. Do not remove somebody else's lock.
* From the repo root use Python 3.11+, Node 24/npm 11, `tar` and `gh` with read access to `decentraland-scenes/Genesis-Plaza-2025`. Allow several GB of temporary space, npm/GitHub access and inbound TCP from the phone to the host's LAN IPv4. The preview binds a free port on all interfaces: use a trusted, isolated LAN. No live realm is substituted; guest account services still need internet.
* Android: use `adb devices -l` to get the exact USB serial. Installing also needs `apkanalyzer`. iOS: use Xcode 16+ with Developer Mode, `xcrun xctrace list devices` for the **hardware UDID**, and `devicectl` access to copy `Documents` from the app data container. Use a signed device-installable CI `.app`, not a simulator bundle or an App Store IPA. For an already provisioned CI install, use `--installed`. If distribution policy denies container access, report blocked, not zero.
* Get the actual **full commit SHA** and matching release artifact from the CI build card. No local builds. A release string must include the build number, short SHA and `staging` or `prod`; the in-app full SHA must also match. This checks identity, not signing provenance: confirm the CI source yourself. Network failures, mandatory updates and permission dialogs are not bypassed.

## Run

Example for Android. Set `MAIN_VERSION` and `NEXT_VERSION` to the corresponding CI versions including build numbers. Set `HOST`, `PHONE`, `MAIN_SHA`, `NEXT_SHA` and `APK` to the LAN IPv4, serial, two 40-digit CI hashes and path to the first CI APK. For iPhone set `PLATFORM=iOS`, `PHONE` to its UDID, `LAB=iphone` and use the `.app` directory for `--install`. Reserve a unique lab alias per physical device. Keep the version/build in the filename as well as inside the record.

```sh
PLATFORM=Android
LAB=a54
REF="docs/bench/references/$LAB/$MAIN_VERSION-$MAIN_SHA.json"
NEXT="bench-results/$LAB/$NEXT_VERSION-$NEXT_SHA.json"
python3 scripts/bench/reference.py run --platform "$PLATFORM" --device "$PHONE" \
  --host "$HOST" --install "$APK" --sha "$MAIN_SHA" --baseline --out "$REF"
```

On a phone with that build already installed, replace `--install "$APK"` with `--installed`. `--install` refuses an occupied package. Let the lab owner provision the later CI build on the same phone, then:

```sh
python3 scripts/bench/reference.py run --platform "$PLATFORM" --device "$PHONE" \
  --host "$HOST" --installed --sha "$NEXT_SHA" --against "$REF" --out "$NEXT"
python3 scripts/bench/reference.py compare "$REF" "$NEXT"
```

The command opens a cold `decentraland://open` preview at `0,0`. The preview guest skips avatar creation; the returning guest can still be unnamed. The reference launch suppresses the controls/tutorial overlay. Do not tap, rotate, background or lock the phone. One unscored run primes the guest and content cache. Every scored run restarts the process **without** purging storage; cold means process cold, not first install. Allow at least seven launches for a baseline and four for a candidate, plus cooling. Each includes settling, 30 s warmup and 30 s measurement. Pulls are by unique tag, not a shared log: Android app-specific external `files/gp-benchmark`, iOS `Documents/output/gp-benchmark`. Transport times out after six minutes per run (plus any in-flight command).

Only commit the small reviewed `kind: device` reference JSON under `docs/bench/references/`. It includes a hashed serial, model/OS, build, SHA, conditions, three runs, independent repeat and discard reasons. Never commit device IDs, dumps, logs, screenshots, fixture outputs or candidate scratch data. Output is exclusive-create. No file on failed validation. A regression is a valid report, not a process error. Keep the previous reference until a new one passes review.

## Acceptance and interpretation

* **FIXED:** `godot/bench/genesis_plaza.config.json` pins the Plaza source. Build only `central-plaza` with the declared SDK, `sdk-commands@7.35.2` and `asset-packs@2.15.3`, in production mode. Both `--skip-build` and `--no-watch` are needed to keep the server from rewriting the bundle with machine-specific source maps. `check-content` tests two fresh builds. The digest covers the bytes of each published file, keyed by normalized path. A separate digest of SDK file IDs matches the running client's map to its own server (the IDs themselves include paths and mtimes). Do not relax the digest check after a dependency change. Review the pin and toolchain, rerun the byte check twice, then take new references.
* **Readback:** exactly one scene, completed glTF models, nonempty draws/primitives, active player camera, fixed player `(2.5, 0.5, 6.7)` and camera `(2.5, 2, 9.7)` facing `(8, 1.5, -28)` in Godot coordinates. High means profile 3 **and** 1.0 scale, LOD 2, far plane 300 m. Dynamic graphics and its thermal cap off, engine cap 0, actual vsync matched (drivers may refuse off). Fixed sky clock 0.625 = 15:00, overriding scene time. Match viewport, FOV, power, model, OS, device, environment and content across runs. Never infer quality from a settings label or reject a genuinely slow build based on fps alone.
* **Thermal:** wait up to 15 minutes. Android `thermalservice` status 0, battery ≤35 °C before launch, below 40 °C in app, starting spread ≤3 °C across the pair. iOS uses a separate `--gp-thermal` launch for `ProcessInfo.thermalState` before each measured launch. iOS exposes no battery temperature in °C. Both require nominal in-app readings throughout; unknown is not cool. Android also polls thermal status during collection.
* **Frames:** monotonic microseconds between consecutive engine process samples, not a 1 Hz HUD, CPU process time, or compositor presentation timestamps. Linear percentiles of instantaneous fps (`1e6 / interval`) and frame intervals in ms. **RSS:** maximum and median per frame within the steady window, in MiB; Android `/proc/self/status` VmRSS, iOS `proc_pid_rusage` resident size, not footprint, PSS or the Godot allocator. Missing/zero RSS or missing required metrics reject the run. Texture memory is optional, never scored; zero, missing or ≥64 GiB is unavailable.
* **Startup:** `cold_ms` runs from native core installation before RN to the first automatic Jump In access check (the shell can act); excludes OS time before host startup. `jump_ms` runs from that check to the first observed drawn-frame advance after loading and `InWorld`. These are app-side boundaries, not time to a physical tap or display scanout. Never use total benchmark duration or loading-session time instead.
* **Noise:** use medians of three valid launches, at most five attempts per block. Worst absolute departure from the median, in percent, is the observed spread. Noise is the larger of reference spread and a policy floor (5% for median fps and RSS; 10% for tails and startup). Either block above twice its floor is too noisy. These are provisional thresholds, not device calibration or statistical significance. A second independent block on the same build must show **no change on all seven** before saving. Never widen thresholds to pass A/A. Delta is `(candidate / reference − 1) × 100`; higher fps is better, lower time and RSS are better. Investigate regressions with a fresh repeat.

## Reproduce without a phone

```sh
python3 scripts/bench/reference.py check-content  # real scene build and preview; no app
python3 scripts/bench/test_reference.py -v
D=$(mktemp -d)
python3 scripts/bench/test_reference.py --fixtures "$D"
python3 scripts/bench/reference.py compare "$D/reference.json" "$D/repeat.json"
python3 scripts/bench/reference.py compare "$D/reference.json" "$D/candidate.json"
```

The final two commands use synthetic samples. Expect all seven unchanged for A/A; A/B shows higher median fps but worse tails and Jump In, plus discarded zero RSS and capped runs. They do **not** verify a phone, release, or baseline. A fixture cannot be passed to `run --against`.
