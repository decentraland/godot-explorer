---
name: mobile-benchmark
description: Run the repeatable mobile release benchmark on a connected Android phone or iPhone and compare two commits, saving or reusing a per-phone baseline. Use when asked to benchmark or compare release performance on connected phones, detect the phones available for a benchmark, save a phone baseline, or report regressions between two commits/builds.
---

# Mobile release benchmark

The runner is `scripts/bench/reference.py`; the measurement contract and every rule live in
[`docs/bench/release-reference.md`](../../../docs/bench/release-reference.md). Run everything from the
repository root with the normal user environment (do **not** source build/isolated-HOME scripts).

## 1. Detect a phone

On a shared lab host, phones are serialized by the cooperative `~/.local/bin/dcl-phone` queue:

```sh
~/.local/bin/dcl-phone status
```

Only use a phone the queue reports `free` (or wait your turn). Every command that touches the device —
identifying it, `adb -s`, `devicectl`, installing, launching, pulling results — must run **inside** a
reservation turn, never outside it or nested:

```sh
~/.local/bin/dcl-phone run android <owner> -- bash /path/to/turn.sh
~/.local/bin/dcl-phone run ios <owner> -- bash /path/to/turn.sh
```

Inside a turn (or on your own USB host without the queue), list connected physical phones:

```sh
python3 scripts/bench/phones.py
```

- **Android:** use the `adb` serial as `PHONE` and `--platform Android` only if needed. Reject
  `emulator-*` (`ro.kernel.qemu=1`) and unauthorized devices.
- **iPhone:** pass the hardware UDID shown by `xcrun xctrace list devices`
  (e.g. `00008140-...`) as `PHONE`; do **not** use the CoreDevice UUID from
  `xcrun devicectl list devices`. Confirm it with
  `xcrun devicectl device info details --device <CoreDevice-UUID> | grep udid`.
  `--platform iOS` overrides detection if necessary.

Never hard-code a serial, UDID or owner in committed files; phone keys are hashes.

## 2. Save the baseline, then get the comparison

This is a manual tool run on a connected phone (no CI runner or fixed CI device). `BASE` is the
trusted commit, `CURRENT` the commit/build to check; both are full 40-character SHAs or unique local
abbreviations of at least seven hex digits. Both measurements must come from the same physical
phone.

Each invocation measures **one launch** (30 s warmup + 30 s sample) and targets **under 5 minutes
per phone**. The FIXED preview is built once on the host under `bench-results/fixed-preview/` and
reused.

```sh
# First time for this phone + BASE: save the initial baseline (one launch)
python3 scripts/bench/reference.py commits "$BASE" "$BASE" --device "$PHONE" --installed

# Compare CURRENT against the saved baseline (one launch)
python3 scripts/bench/reference.py commits "$BASE" "$CURRENT" --device "$PHONE" --installed
```

`BASE CURRENT` with no saved baseline is rejected: run `BASE BASE` first. Choose how builds are
supplied:

- **`--builds "$DIR"`:** `<full-sha>.apk` or a signed `<full-sha>.app` directory. iOS always uses
  this or `--installed`. The build must be a release build whose telemetry carries the requested
  full SHA; manual release builds (`...-dev`, `...-staging`, `...-prod`) are accepted, and the
  environment must match between baseline and current.
- **`--installed`:** use the app already installed. With `BASE == CURRENT` this creates the
  baseline; with a saved baseline it measures the installed app as `CURRENT`. On a shared dev phone
  where overwriting Explorer is authorized, install the signed app **inside the queue turn**, verify
  package/version/SHA and foreground, then run with `--installed`. Android refuses to replace
  unmanaged apps and clears nothing; do not uninstall or clear data to get around it.
- **Android without either flag:** tries the signed `main` CI APK for the SHA as a convenience;
  not required for this manual workflow. Never start CI or substitute a different commit.
- **`--host <LAN IPv4>`:** pass the host's LAN address when the default route is not reachable from
  the phone.

What happens automatically:

1. **No saved reference, `BASE == CURRENT`:** measures BASE once and saves
   `bench-results/<phone-key>/<base-sha>/baseline.json`.
2. **No saved reference, `BASE != CURRENT`:** stops and asks for `BASE BASE` first.
3. **Valid saved reference:** skips BASE completely and measures CURRENT once:
   `bench-results/<phone-key>/<current-sha>/run-<id>.json`.
4. **Invalid/incompatible reference:** stops with a reason; it never silently replaces a reference
   or compares different phones.
5. Reviewed team references under `docs/bench/references/<phone-key>/<base-sha>/baseline.json`
   take priority over the local cache. Copy only a verified `kind: device` `baseline.json` there —
   never receipts, serials, logs, dumps or fixtures.

Read the printed table: per metric it shows the reference value, current value, delta %, noise band
and verdict. A **regression** is a valid finding; **REJECTED** gives no conclusion (never treat
missing data as an improvement). Recheck a regression with another run.

## 3. Conditions and pitfalls

- Keep the phone stationary, unlocked, screen awake, charging state unchanged, on an isolated trusted
  network; the runner refuses invalid/thermal/window/pose conditions and waits up to 2 minutes for
  nominal thermals and battery temperature.
- The runner builds the byte-pinned FIXED Genesis Plaza preview itself once (`gh` access to
  `decentraland-scenes/Genesis-Plaza-2025`, npm, Node; no LIVE fallback), caches it and verifies
  the bytes and the loaded content on every run. Never edit the pin, FIXED hash, thresholds or
  validation to make a run pass.
- `--host` requires a private LAN IPv4 reachable from the phone; do not use loopback or a VPN address.
- The run produces only compact `kind: device` records; a run with a different OS, content, render
  settings or model is incomparable and needs its own reviewed reference.
- To reprint a comparison without a phone:
  `python3 scripts/bench/reference.py compare <baseline.json> <run.json>`.
- `python3 scripts/bench/reference.py demo --out <dir>` is a synthetic fixture and never a phone
  baseline. `python3 scripts/bench/reference.py check-content` verifies FIXED bytes on the host only.
