# Compare mobile release builds on one phone

An agent-facing workflow (phone detection, lab queue reservation and command examples) is in
[`.claude/skills/mobile-benchmark/SKILL.md`](../../.claude/skills/mobile-benchmark/SKILL.md).

This is a manual tool run on a connected lab phone. No CI runner, hosted device or fixed CI phone is
required. `BASE` is the commit you trust. `CURRENT` is the one you want to check. `PHONE` is the USB
serial or hardware UDID of the **same physical phone** for both measurements. Use full commit SHAs
or unique local abbreviations of at least seven hex digits. Do not hard-code a model.

```sh
# 1. Save the initial baseline for this phone and BASE (one launch)
cargo run -- bench commits "$BASE" "$BASE" --device "$PHONE" --installed

# 2. Measure CURRENT against the saved baseline (one launch)
cargo run -- bench commits "$BASE" "$CURRENT" --device "$PHONE" --installed
```

Each invocation measures **one launch** (30 s warmup + 30 s sample after the FIXED scene loads) and
is designed to finish in **under 5 minutes per phone**. The FIXED preview is built once on the host
under `bench-results/fixed-preview/` and reused on later runs. `BASE CURRENT` without a saved
baseline is rejected: run `BASE BASE` first. Re-run the comparison to check a suspected regression.

## Supply the builds

Instrumented release builds are required: `build_mode=release`, a 2.x version carrying the requested
full SHA in its telemetry, and release build version form `2.x(.x)?-<sha7>-(dev|staging|prod)`
(manual release builds are accepted; `staging`, `prod` and `dev` are separate environments and are
not compared with each other).

- **`--builds "$DIR"`**: installs `<full-sha>.apk` or a signed `<full-sha>.app` directory from
  `$DIR`. The runner only updates an installation it created and can identify; it never clears
  storage, uninstalls, replaces an unmanaged app or forces a downgrade.
- **`--installed`**: uses the app already installed without touching it. With `BASE BASE` this
  creates the baseline; with a saved baseline it measures the installed app as `CURRENT`.
  On a shared dev phone where overwriting Explorer is authorized, install the signed build **inside
  the queue turn**, verify package/version/SHA/foreground, then run with `--installed`. Do not
  uninstall or clear data to get around the runner's managed-slot check. iOS always needs
  `--builds` or `--installed` (the CI export handoff is unsigned, not installable).
- **Android without either flag** tries the signed `main` CI APK for the needed SHA at
  `https://mobile-artifacts.dclregenesislabs.xyz/android/main/<sha>/decentraland.godot.client.apk`
  as a convenience; it is not required by this manual workflow. Never start CI, build a patched
  client or substitute a different commit.

| What is saved for this phone and base SHA? | What the command does |
| --- | --- |
| Nothing, `BASE == CURRENT` | Installs if requested, measures one valid launch, saves `baseline.json`. |
| Nothing, `BASE != CURRENT` | Stops: run `BASE BASE` first. |
| Valid reference | Skips BASE completely (no install, launch or measurement). Measures CURRENT once and prints the comparison. |
| Invalid or incompatible reference | Stops with a reason. Never silently replaces a reference or compares different phones. |

The table shows reference values, current values, percent changes, noise bands and verdicts. A
**regression** is a valid measurement. `REJECTED` means there is no valid conclusion. Do not treat
missing data as an improvement.

## Before the first run

- Use an unlocked lab phone, a lab guest and a trusted, isolated LAN. Get exclusive access first.
  Authorize USB debugging, local network access and OS permission prompts in advance. Keep display
  refresh, power mode and charging state unchanged. Do not tap, rotate, lock or background the app.
  On shared hardware, reserve the phone with the lab's queue for the whole turn, without nested
  locks. The runner starts a preview on a free port and cold-restarts the selected app.
- Use the Rust toolchain (`cargo run -- bench ...`), Node 24/npm 11, `tar`, and `gh` with read access
to
  `decentraland-scenes/Genesis-Plaza-2025`. Allow a few GB for the cached preview and temporary
  files, network access to npm/GitHub/guest services, and pass `--host` with the host's LAN IPv4
  reachable from the phone if the default route is unsuitable.
- Android: `adb devices -l` lists serials; installations need `apkanalyzer`. iOS: use Xcode 16+,
  Developer Mode, `xcrun xctrace list devices` for the hardware UDID, and `devicectl` access to the
  app's Documents container. Override detection with `--platform Android|iOS` if needed.

## Save, reuse and share

Each phone has a separate reference keyed by a hash of its USB/hardware ID, not the model. The
command prints the paths it writes:

```text
bench-results/<phone-key>/<base-sha>/baseline.json
bench-results/<phone-key>/<current-sha>/run-<unique-id>.json
```

Reviewed team references under `docs/bench/references/<phone-key>/<base-sha>/baseline.json` take
priority over local scratch baselines. Copy only a verified `kind: device` `baseline.json` there —
never receipts, serials, logs, dumps, screenshots or fixtures. A changed OS, content, render
settings or build environment is incomparable and needs its own baseline.

To reprint a report without a device:

```sh
cargo run -- bench compare "$BASELINE_JSON" "$RUN_JSON"
```

List connected phones without touching the device:

```sh
cargo run -- bench phones
```

Try the workflow without a phone:

```sh
D=$(mktemp -d)
cargo run -- bench demo --out "$D"
cargo run -- bench demo --out "$D"
```

The first command saves a **synthetic** baseline and compares a simulated later build; the second
prints `Using saved reference` and measures only the simulated current build. The JSON is marked
`fixture` and cannot seed a phone comparison. `cargo test --bin xtask bench` tests both paths.
`cargo run -- bench check-content` validates the cached FIXED preview on the host; it does not
benchmark a phone. `cargo run -- bench phones` lists physically connected phones and the lab queue.

## Measurement contract

- **Content:** `godot/bench/genesis_plaza.config.json` pins Genesis Plaza. Build `central-plaza`
  with its declared SDK, `sdk-commands@7.35.2` and `asset-packs@2.15.3` in production mode. Both
  `--skip-build` and `--no-watch` prevent the server from rewriting the bundle with machine-specific
  source maps. Verify the bytes of every published file by normalized path. Separately match the
  running client's file-ID map to this preview; SDK IDs themselves contain paths and mtimes. No LIVE
  fallback.
- **Entry and rendering:** cold preview at `0,0`, guest entry without avatar creation or tutorial.
  Require one scene, no glTF container still loading (importer failures are counted in
  `failed_models` and must stay equal across the run and between builds; the pinned Plaza currently
  reports deterministic Godot importer failures on a subset of containers), nonempty
  draws/primitives, active camera, player `(2.5, 0.5, 6.7)` and camera `(2.5, 2, 9.7)` facing
  `(8, 1.5, -28)` in Godot coordinates. High requires profile 3, scale 1.0, LOD 2 and far plane
  300 m. Dynamic graphics and its thermal cap off, engine cap 0, actual vsync matched. Fixed sky
  clock 0.625 = 15:00. Match viewport, FOV, power, model, OS, device, environment and content.
- **Cooling:** wait up to 2 minutes for a cool starting state. Android requires `thermalservice`
  status 0 before launch, battery ≤38 °C before launch and below 40 °C in app, starting spread
  ≤3 °C across the pair. iOS probes `ProcessInfo.thermalState` before launch (must be nominal) and
  reports no battery temperature in °C; sustained load may later report `fair` or `serious`, whose
  peak is recorded in `thermal.state`, while `critical` or unknown is rejected.
- **Window:** each invocation performs one measured cold-process launch (app storage/guest data left
  by earlier installs stays on the phone). Settle after loading, warm up for 30 s and measure for
  30 s. The result is fetched by unique tag, not shared logs: Android app-specific external
  `files/gp-benchmark`, iOS `Documents/output/gp-benchmark`. Result timeout is 200 s; one valid
  launch is required (no retry in the same run). Keep thermal and OS state stable between runs.
- **Frames and memory:** linear percentiles of instantaneous fps (`1e6 / interval_us`) and p99
  frame time from monotonic engine intervals, not the HUD or compositor. Peak and steady RSS are the
  maximum and median process resident memory sampled per frame during the window, in MiB. Android
  uses VmRSS; iOS uses `proc_pid_rusage` resident size, not footprint. Missing/zero RSS or missing
  required metrics reject the run. Optional texture memory is never scored; zero, missing or ≥64 GiB
  is unavailable.
- **Startup:** `cold_ms` runs from native core installation before RN to the automatic Jump In
  access check, excluding earlier OS time. `jump_ms` runs from that check until the first observed
  drawn-frame advance after loading and `InWorld`. These are app-side boundaries, not a physical tap
  or display scanout.
- **Noise and verdicts:** one valid launch per record. Because there is no multi-launch median in
  the fast manual flow, the noise band is the provisional floor (5% for median fps and RSS; 10% for
  tails and startup). These thresholds are not statistical confidence intervals. Delta is
  `(current / reference − 1) × 100`; higher fps is better, lower time and RSS are better. Recheck a
  regression with another run.
