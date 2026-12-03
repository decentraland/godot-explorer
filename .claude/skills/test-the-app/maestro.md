# Maestro on the full app

Maestro checks what players get, so it runs on the full app (Godot + React Native) on a phone.
That is what `cargo run -- maestro` does by default. The flows are Maestro YAML; the executor is
[maestro-runner](https://github.com/devicelab-dev/maestro-runner), pinned in `rn/package.json`,
because official Maestro does not drive physical iPhones (2.11+ refuses them). On Android it uses
the open `uiautomator2` driver: its default DeviceLab agent stopped answering while the engine
loaded a world in 3 of 8 runs, `uiautomator2` passed 4 of 4 (~75 s against ~55 s). QA runs the suite
and reports it on GitHub with the `qa-e2e` skill; there is no CI for it. The mock-bound suite
(`cargo run -- maestro --no-godot`, `rn/.maestro/flows`) is the UI-only tier (SKILL.md §2).

## Run

```bash
adb devices                                  # one phone; --device <id> when there are more
cargo run -- maestro                         # build the full app (release engine), install, run rn/.maestro/app/*
cargo run -- maestro --target ios            # the same on the iPhone connected by USB
cargo run -- maestro 01                      # only the flows whose file name starts with 01
cargo run -- maestro --skip-build            # on the build already installed (a CI APK, a previous run)
cargo run -- maestro --no-godot [NN…]        # the mock build and rn/.maestro/flows, only when asked
```

One line per flow; `exports/maestro/` holds `report.json`, `report.html`, `junit-report.xml` and
the failure screenshots. `rn/node_modules/.bin/maestro-runner hierarchy` prints what the runner
sees on the current screen. The xtask turns maestro-runner's telemetry and update check off.

- **Ask before running on someone's phone.** Every flow starts with `clearState` (`pm clear`), and
  a local build has another signing key, so the command uninstalls a CI or store install first.
  Either way the phone's session is gone.
- **Physical phones.** Android: any phone `adb devices` lists. iOS: an iPhone on a **USB cable**
  (maestro-runner reaches it through usbmux; a Wi-Fi-only pairing fails). The first run signs the
  runner's agent with the team `8T73XM973P` and caches it. Each start of the agent asks for Face ID or
  the passcode on the iPhone; unanswered, the run fails with "Authentication canceled". The iOS
  simulator has no engine, so the full app never runs there.
- **`clearState` on an iPhone reinstalls the app** from the `.app` the build left
  (`exports/build-rn/...`), so `--skip-build` on iOS needs one earlier build on this machine.

## Which build

A **bundled** build with the **release** engine template, the nearest local thing to what QA
installs. `cargo run -- maestro` builds exactly that (the steps of `run --target android -r`). To
test a `main` commit without building, install its CI APK
(`.claude/skills/bug-hunter/scripts/latest-main-apk.sh --install`) and pass `--skip-build`.

Not the Metro dev build (SKILL.md §1.2). Dev-mode JS is slower, LogBox toasts sit over the bottom
of the screen where Maestro can match or tap them, a dropped Metro connection turns the screen red
and fast refresh can reload in the middle of a flow; a pass there says nothing about the bundle
that ships. Drafting a flow against the dev build while you edit RN code is fine. The run that
counts is on the bundled build. Editing only a flow's YAML needs no rebuild: `--skip-build`.

Not the debug engine template: at 11–15 fps every wait stretches and timeouts become noise.

## What exists

- `rn/.maestro/app/`: the full-app flows. `01-smoke` signs in as the device's guest (either branch),
  opens Genesis Plaza from Discover, waits for the world's FPS label and leaves; en, es and pt_BR.
  About 1 min on a Moto Edge 60 Pro and on an iPhone 14 Pro.
- `rn/.maestro/subflows/leave-world.yaml`: every full-app flow leaves the world through it and
  ends on Discover. Android dismisses the tutorial and the controls hint, presses Back and
  confirms `LEAVE`. iOS has no Back key and no button that leaves the world, so it stops and
  relaunches the app.
- `rn/.maestro/flows/` with `subflows/`: 15 flows written for the mock build. They assert mock
  data by name (`.*mock.*FPS.*`, the mock catalog and profile, the email code `123456`) and toggle
  Favorite/Like on places, which the mock keeps in memory. On the full app they fail, and those
  toggles would write to the real places service as the guest. Port a flow to `app/` instead of
  pointing it at the full app.

## Writing a full-app flow

- File `rn/.maestro/app/NN-name.yaml`; the number is the run order and the prefix selects it.
- **Entry**: `clearState`, `launchApp`, then the guest entry as `01-smoke` does it.
- **The guest is the device's, not a new one.** The guest wallet comes from the platform anchor
  (Android SSAID per signing key, iOS Keychain), which survives `clearState` and reinstalls. After
  the first run a phone is welcomed back (`Let’s Go` → Discover); the new-guest path (look, name,
  first-run places) runs once per phone and signing key. Handle both branches, and remember that
  what a flow saves to the profile is still there on the next run.
- **Waits**: the engine boots and the first world downloads content; use `extendedWaitUntil` with
  60–180 s timeouts as `01-smoke` does, not the mock's 15 s.
- **Engine-drawn things are invisible to Maestro.** Godot renders on its own surface: the world,
  the joystick, jump, the emote wheel and the avatar preview are not in the hierarchy. Where the
  engine surface sits above RN (the avatar screen, the Backpack) a text match on an RN button
  misses too. Tap by `point` with a one-line comment saying why, and check engine state with a
  screenshot or the debug hub, not with `assertVisible`.
- **Language**: the phone may not be in English. Match alternatives
  (`"(?i).*(skip|pular|saltar).*"`) or say in the flow's header that it needs English.
- **Live data**: places, events, search and the catalog change daily. Check structure (a rail has
  content under its title), never a place or item name.
- **Writes are real.** A flow plays as the device's guest on production services: keep votes,
  favorites, chat messages, profile deploys and account deletion out unless the flow is about
  them. Never sign in with a real account in a flow.
- **Landscape**: entering a world rotates the app, and maestro-runner keeps portrait coordinates
  ("element rect not tappable"). `setOrientation: LANDSCAPE_LEFT` before tapping in the world,
  `PORTRAIT` after leaving it, as `leave-world.yaml` does.
- **Back**: `pressKey: back`. On Android the world screen ignores maestro-runner's `back`; the key
  event reaches it and asks `Leave this world?`.
- **Conditions cost time**: a `runFlow: when: visible:` that is false waits ~5–7 s before
  skipping (as in Maestro); `when: platform:` costs nothing. Keep branches to the ones the app
  really has.
- **Permissions**: `launchApp` grants the app's permissions, so the notifications prompt never
  shows in a run (it does when you launch the app by hand).
- **Both platforms**: iOS has no Back key (`back` there taps a button labelled "back"), so
  steps that need it go in `runFlow: when: platform: Android` with the iOS path next to it.
- **Stay portable**: no syntax only maestro-runner understands (the `else` of `runFlow when`),
  so the flows keep running on official Maestro (Android) too.
