# Maestro on the full app

Maestro checks what players get, so it runs on the full app (Godot + React Native) on an Android
phone. That is what `cargo run -- maestro` does by default. The mock-bound suite
(`cargo run -- maestro --no-godot`, `rn/.maestro/flows`) is the UI-only tier (SKILL.md §2).

## Run

```bash
adb devices                                  # one phone; --device <id> when there are more
cargo run -- maestro                         # build the full app (release engine), install, run rn/.maestro/app/*
cargo run -- maestro 01                      # only the flows whose file name starts with 01
cargo run -- maestro --skip-build            # on the build already installed (a CI APK, a previous run)
cargo run -- maestro --no-godot [NN…]        # the mock build and rn/.maestro/flows, only when asked
```

One `PASS` / `FAIL` line per flow; JUnit report, logs and failure screenshot in
`exports/maestro/<flow>/`. `maestro hierarchy` prints what Maestro sees on the current screen.

- **Ask before running on someone's phone.** Every flow starts with `clearState` (`pm clear`), and
  a local build has another signing key, so the command uninstalls a CI or store install first.
  Either way the phone's session is gone.
- **Physical phones over USB.** Android: any phone `adb devices` lists, which is the default.
  iOS: Maestro itself does not drive a physical iPhone (2.11+ rejects one; the upstream PRs were
  closed) and the simulator has no engine, so the full app on an iPhone is checked by hand
  (SKILL.md §1) or through the debug hub. `maestro-runner` (devicelab-dev, Apache-2.0) runs the
  same YAML on a USB iPhone through WebDriverAgent; it is not set up here yet.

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

- `rn/.maestro/app/`: the full-app flows. `01-smoke` takes a new guest through Terms, the avatar
  screen and the tutorial into Genesis Plaza, then waits for the FPS label; en, es and pt_BR.
- `rn/.maestro/flows/` with `subflows/`: 15 flows written for the mock build. They assert mock
  data by name (`.*mock.*FPS.*`, the mock catalog and profile, the email code `123456`) and toggle
  Favorite/Like on places, which the mock keeps in memory. On the full app they fail, and those
  toggles would write to the real places service as the guest. Port a flow to `app/` instead of
  pointing it at the full app.

## Writing a full-app flow

- File `rn/.maestro/app/NN-name.yaml`; the number is the run order and the prefix selects it.
- **Entry**: `clearState`, `launchApp`, then the guest entry as `01-smoke` does it.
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
- **Writes are real.** A flow signs in as a new guest on production services: keep votes,
  favorites, chat messages, profile deploys and account deletion out unless the flow is about
  them. Never sign in with a real account in a flow.
- **Landscape**: entering a world rotates the app. Android Back in the world asks
  `Leave this world?` before going back to Discover.
