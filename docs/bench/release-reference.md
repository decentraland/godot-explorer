# Compare two mobile commits on one phone

An agent-facing workflow (phone detection, lab queue reservation and command examples) is in
[`.claude/skills/mobile-benchmark/SKILL.md`](../../.claude/skills/mobile-benchmark/SKILL.md).

Run from the repository root. `BASE` is the commit you trust. `CURRENT` is the one you want to check. `PHONE` is the USB serial or hardware UDID of the **same physical phone** for both measurements. No model is hardcoded. Use full commit SHAs or unique local abbreviations of at least seven hex digits.

```sh
python3 scripts/bench/reference.py commits "$BASE" "$CURRENT" --device "$PHONE"
```

On Android this fetches the signed `main` CI APK for each **needed** commit. For iOS, or to supply Android builds yourself, add `--builds "$DIR"` to the same command. Put `<full-sha>.app` (signed for that device) or `<full-sha>.apk` there. The iOS CI handoff for signing is not an installable app. The command never starts CI, builds a patched client or substitutes a different commit.

| What is already saved for this phone and base SHA? | What the command does |
| --- | --- |
| Nothing | Installs the base, primes the guest/cache, measures three launches and repeats three more. Only if all seven metrics agree within noise does it save `baseline.json`. Then it measures the current commit. |
| Valid reference | Skips the base entirely: no download, install, warmup or measurement of that commit. Measures the current commit only. |
| Invalid, noisy, or incompatible reference | Stops with a reason. Never silently replaces a reference or compares different phones. |

The current build gets one unscored priming launch plus three valid measurements. The table shows the saved reference, current medians, percent changes, noise bands and verdicts. A **regression** is a valid measurement. `REJECTED` means there is no valid conclusion. Read the discard reasons; do not treat missing data as an improvement.

## Before the first run

- Use a dedicated, unlocked lab phone, a lab guest and a trusted, isolated LAN. Get exclusive access first. Authorize USB debugging, local network access and OS prompts in advance. Keep display refresh, power mode and charging state unchanged. Do not tap, rotate, lock or background the app. On shared hardware, reserve the phone with the lab's queue before any device access. Run the command inside that reservation, without nested locks. The runner starts a preview on a free port and cold-restarts the selected app.
- Use Python 3.11+, Node 24/npm 11, `tar`, and `gh` with read access to `decentraland-scenes/Genesis-Plaza-2025`. Allow several GB of temporary space and network access to npm, GitHub, CI artifacts and guest services. If the default network route is a VPN or otherwise unsuitable, pass `--host` with the host computer's LAN IPv4 reachable from the phone.
- Android: `adb devices -l` lists serials. Installations need `apkanalyzer`. iOS: use Xcode 16+, Developer Mode, `xcrun xctrace list devices` for the hardware UDID, and `devicectl` access to the app's Documents container. Override ID detection with `--platform Android` or `--platform iOS` if necessary.
- **Start with an empty app slot** for automated installation. The runner only updates an installation it created and can still identify using its local `installation.json` receipt. It never clears storage, uninstalls, replaces an unmanaged app or forces a downgrade. Choose compatible signatures and increasing build numbers. If the OS refuses installation, stop and have the lab owner provision the phone.
- Both builds must include the release telemetry in this change. Use unmodified CI releases from the same environment. The client must report release mode, a 2.x version with build number, environment and the requested full SHA. Older clients cannot supply missing measurements retroactively. Mandatory updates, access restrictions and permissions are not bypassed.

## Save, reuse and share

Each phone has a separate reference. The key is a hash of its USB ID, **not** the model. The command prints the exact paths it writes:

```text
bench-results/<phone-key>/<base-sha>/baseline.json
bench-results/<phone-key>/<current-sha>/run-<unique-id>.json
```

To create a reference from an already installed CI build, without changing the installation, pass its SHA twice. To compare an installed later build against that reference, change the second SHA:

```sh
python3 scripts/bench/reference.py commits "$BASE" "$BASE" --device "$PHONE" --installed
python3 scripts/bench/reference.py commits "$BASE" "$CURRENT" --device "$PHONE" --installed
```

With two different SHAs, `--installed` requires an existing baseline. A newly measured current build never silently replaces it. To reprint a report without any device, use `python3 scripts/bench/reference.py compare "$BASELINE_JSON" "$RUN_JSON"`.

For the team's first shared reference, review a **real main CI** `kind: device` baseline with the independent repeat. Copy only that JSON to `docs/bench/references/<phone-key>/<base-sha>/baseline.json`. Reviewed references take priority over local ones. Never commit receipts, device serials, dumps, logs, screenshots or fixtures. A changed OS, different content or changed render settings need a fresh, separately reviewed reference, not a wider threshold.

## Try the workflow without a phone

```sh
D=$(mktemp -d)
python3 scripts/bench/reference.py demo --out "$D"
python3 scripts/bench/reference.py demo --out "$D"
```

The first command after `mktemp` checks repeatability, writes a **synthetic** baseline and compares a simulated later build. The second prints `Using saved reference` and measures only the simulated later build. Both use the actual comparison and persistence logic. The JSON is marked `fixture` and cannot seed a phone comparison. `python3 scripts/bench/test_reference.py -v` tests both paths. `python3 scripts/bench/reference.py check-content` separately builds two real previews on the host; it does not benchmark a phone.

## Measurement contract

- **Content:** `godot/bench/genesis_plaza.config.json` pins Genesis Plaza. Build `central-plaza` with its declared SDK, `sdk-commands@7.35.2` and `asset-packs@2.15.3` in production mode. Both `--skip-build` and `--no-watch` prevent the server from rewriting the bundle with machine-specific source maps. Verify the bytes of every published file by normalized path. Separately match the running client's file-ID map to this preview; SDK IDs themselves contain paths and mtimes. No LIVE fallback.
- **Entry and rendering:** cold preview at `0,0`, guest entry without avatar creation or tutorial. Require one scene, no glTF container still loading (import failures are counted in `failed_models` and must stay equal across the run and between builds), nonempty draws/primitives, active camera, player `(2.5, 0.5, 6.7)` and camera `(2.5, 2, 9.7)` facing `(8, 1.5, -28)` in Godot coordinates. High requires profile 3, scale 1.0, LOD 2 and far plane 300 m. Dynamic graphics and its thermal cap off, engine cap 0, actual vsync matched. Fixed sky clock 0.625 = 15:00. Match viewport, FOV, power, model, OS, device, environment and content across runs.
- **Cooling:** wait up to 15 minutes. Android `thermalservice` status 0 before and during collection, battery ≤35 °C before launch and below 40 °C in app, starting spread ≤3 °C across the pair. iOS probes `ProcessInfo.thermalState` before launch and reports no battery temperature in °C. Both must stay nominal; unknown is not cool.
- **Windows:** each cold process keeps primed storage. Settle, warm up for 30 s and measure for 30 s. Each result is fetched by unique tag, not shared logs: Android app-specific external `files/gp-benchmark`, iOS `Documents/output/gp-benchmark`. Timeout is six minutes per run plus an in-flight command.
- **Frames and memory:** linear percentiles of instantaneous fps (`1e6 / interval_us`) and p99 frame time from monotonic engine intervals, not the HUD or compositor. Peak and steady RSS are the maximum and median process resident memory sampled per frame during the window, in MiB. Android uses VmRSS; iOS uses `proc_pid_rusage` resident size, not footprint. Missing/zero RSS or missing required metrics reject the run. Optional texture memory is never scored; zero, missing or ≥64 GiB is unavailable.
- **Startup:** `cold_ms` runs from native core installation before RN to the automatic Jump In access check, excluding earlier OS time. `jump_ms` runs from that check until the first observed drawn-frame advance after loading and `InWorld`. These are app-side boundaries, not a physical tap or display scanout.
- **Noise:** take medians of three valid launches, at most five attempts per block. Spread is the largest percent deviation from the median. Use the larger of reference spread and a provisional floor (5% for median fps and RSS; 10% for tails and startup). Reject either block above twice its floor. The repeat must show no change on all seven metrics. These thresholds are not statistical confidence intervals. Delta is `(current / reference − 1) × 100`; higher fps is better, lower time and RSS are better. Recheck a regression with another run.
