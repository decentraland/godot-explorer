---
name: test-the-app
description: Use whenever a change has to be tried, run, verified or tested in the app — "try it on the phone", "probalo en el celu", "test it", "run the app", "check it works", "did you verify it", "QA it locally", `cargo run -- maestro`, run or write Maestro flows, a smoke test, launch an emulator or simulator, a `--no-godot` build, Metro / fast refresh / Expo, or the desktop client. Decides where the test runs (default — a physical phone with the full app, Godot + React Native; the React Native-only emulator only when the user asks for it for UI-only work; the desktop Godot client for scenes), how to build and install each, the Metro dev loop with the engine inside, how to observe the app, and how to run Maestro against the full app (`maestro.md`).
---

# Test the app

The app players get is the React Native shell with the Godot engine inside (`rn/README.md`). A test
says something about it only when it runs on that, so the default is a physical phone with the full
app. The other two targets exist to iterate fast on one half.

## Where a test runs

| Goal | Where | Section |
|---|---|---|
| **Default:** anything a player sees or does | physical phone, full app (Godot + RN) | §1 |
| Iterate on RN code with fast refresh | physical phone, full-app debug build + Metro | §1.2 |
| Unattended check, regression, smoke | Android phone or iPhone on USB, full-app bundled build + Maestro flows (`cargo run -- maestro [--target ios]`); QA reports on GitHub with `qa-e2e` | `maestro.md` |
| **UI only, and the user asked for the emulator** | Android emulator / iOS simulator, RN without the engine | §2 |
| **Scenes only** (SDK scene behaviour, loading, rendering) | desktop Godot client | §3 |

- Never pick the emulator or simulator on your own. It runs `src/core/mock` for the core and
  `GodotPlaceholder` for the world and the avatar preview, with fixed data: it proves the RN layer
  and nothing else. The iOS simulator never links the engine at all.
- Desktop has no RN UI (D-4): no Discover, no menus, no sign-in. A scene that works there still
  needs the phone for anything mobile (touch, frame rate, memory, lifecycle, the HUD).
- Report where each check ran: "phone, full app, `2.0.0.<build>-<sha>`", "emulator, mock",
  "desktop client". A mock or desktop run is never reported as "verified on device".
- The tester's phone holds their login. Installing a build signed with another key needs an
  uninstall, which wipes it; Maestro flows start with `clearState`, which wipes it too. Ask first.

## 1. Phone, full app

### 1.1 Get a build on the phone

| Build | How | JS | Engine template | Signing |
|---|---|---|---|---|
| CI APK of a `main` commit | `.claude/skills/bug-hunter/scripts/latest-main-apk.sh --install` | bundled | release | CI key, same as Firebase/TestFlight installs: `adb install -r` keeps the session |
| Local, Android | `cargo run -- run --target android -r` (build, export, install, launch) | bundled | release (debug without `-r`) | `.bin/release.keystore` (`.bin/debug.keystore` without `-r`) |
| Local, iOS | `cargo run -- run --target ios -r` | bundled (Release config) | release | team `8T73XM973P` (never a personal team) |
| Dev, Android | §1.2 | Metro | the one the last export synced | `rn/android/app/debug.keystore` |

- Use `-r`. The debug engine template runs at 11–15 fps on phones (`rn/README.md` → Known
  limitations): timing, performance and Maestro waits are meaningless on it. Without `-r` you get
  the debug hub auto-dial (§1.3).
- Three local keys and the CI key are all different: switching between them is an uninstall.
- `--skip-export` reinstalls the last export, `--launch-only` only relaunches what is installed.
- iOS deploys as soon as `xcrun devicectl list devices` shows the iPhone `available` (asleep = gone).

### 1.2 Dev loop: Metro with the engine

Expo Go cannot load this app (the core is a custom native module), so "expo" / dev mode means a
**debug build that contains the engine, served by Metro**:

```bash
cargo run -- export --target android     # fills rn/android/app/godot; again after any Rust, Godot or native change
cd rn && npm start                       # Metro + fast refresh (terminal 1)
cd rn && npm run android                 # debug variant WITH the engine, installs on the phone (terminal 2)
adb reverse tcp:8081 tcp:8081            # when the app cannot reach Metro
```

- JS/TS edits reload live; anything under `lib/`, `godot/` or `rn/android` needs the export and
  `npm run android` again.
- `npm run android:no-godot` is the emulator mock (§2), not this loop.
- Debug builds include the gallery: `adb shell am start -a android.intent.action.VIEW -d
  "dclrn://preview/<id>"` opens one screen state, now with the engine behind it.
- A pass on the dev build is a pass for the RN change you were iterating on. The final check
  before saying "done" runs on a bundled build (§1.1), which is what QA installs.
- iOS: the Debug configuration links the engine too (`rn/ios/Project.xcconfig`), but nobody has
  run a Metro loop on an iPhone yet. Iterate on Android, then check iOS with `run --target ios -r`.
  If you get the iOS loop working (`cargo run -- export --target ios`, then `npm run ios --
  --device`), write it here.

### 1.3 Observe

- **Engine state** (scenes, avatar, UI tree, logs, screenshots): the `mobile-dev-debug-tool`
  skill. Local builds without `-r` dial the hub on their own (`adb reverse tcp:9231` via
  `hub-connect.sh`); staging CI and `-r` builds attach through the
  `decentraland://open?scene-inspector=ws://127.0.0.1:9231` link (#3400); `-prod` builds never do.
- **RN UI**: `.claude/skills/bug-hunter/scripts/android-ui.sh` (`dump`, `tap "<regex>"`,
  `state`, screenshots, through Maestro's hierarchy); `adb exec-out screencap -p > shot.png`.
  Godot draws the world and its HUD on its own surface, so engine-drawn controls are not in the
  hierarchy: tap them by point and check them with a screenshot or the hub.
- **Logs and crashes**: `adb logcat -d | grep " godot "`, `adb logcat -b crash -d`. CI builds
  print no JS console output.
- **iOS**: `xcrun devicectl`; screenshots and crash logs with `pymobiledevice3` (USB).

## 2. UI only: emulator or simulator (on request)

Only when the user asks for the emulator and the work touches the RN layer alone. Commands are in
`rn/README.md` → "Iterate on the UI without Godot":

```bash
cd rn && npm start && npm run android:no-godot    # emulator, Metro
cargo run -- run --target android --no-godot      # bundled mock build on the emulator
cargo run -- run --target ios --no-godot          # iOS simulator
cargo run -- maestro --no-godot                   # the mock-bound Maestro suite (rn/.maestro/flows)
```

- The Figma pixel loop (`figma-to-rn` skills, `npm run emulator:figma`) and the web gallery
  (`tools/ui-spec/ci_capture.sh`, what CI's visual snapshots use) live here.
- What the mock cannot show: the engine surface over RN (avatar screen, Backpack), the real
  world under the HUD, real data, load times, lifecycle with the engine running. Before calling a
  UI change done, open it once on the phone with the full app (§1).
- `cargo run -- maestro --no-godot` builds the mock and installs it over whatever app is on the device.

## 3. Scenes only: desktop client

For SDK scene behaviour, scene loading, rendering and the scene tests. It is the engine alone, in
a phone-shaped window (`--emulate-ios` by default), as a throwaway guest:

```bash
cargo run -- run -- --realm https://realm-provider-ea.decentraland.org/main --location 0,0
cargo run -- run -- --preview <url>                 # a scene served by the SDK preview
cargo run -- run -r                                 # release build, for anything about speed
scripts/ci/scene-tests.sh                           # scene tests, headless (docs/scene-tests.md)
scripts/qa-scene.sh <name>                          # one scene test as QA sees it
```

- When a person will look at the window, pass `--dev-intent` (`docs/dev-intent.md`).
- The debug hub works here too (`--scene-inspector=ws://127.0.0.1:9231`).
- Never change a reference image in `tests/snapshots/scenes/` to make a test pass (`CLAUDE.md`).
- A fix found on desktop is confirmed on the phone when it touches anything mobile.
