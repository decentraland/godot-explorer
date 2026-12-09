---
name: qa-e2e
description: Use when QA (or anyone) asks to run the end-to-end Maestro suite on a real phone and report the result on GitHub — "run e2e", "corré los e2e", "qa-e2e", "run maestro on PR 1234", "test main on the iPhone", "end-to-end on Android and iOS". Checks out the commit to test (a PR, a branch, a SHA or main), builds or fetches the full app (Godot + React Native), runs `cargo run -- maestro` (maestro-runner) on the Android phone and/or the iPhone connected to this machine, publishes the full HTML report with screenshots, and comments the result on the PR (or on the commit). There is no CI for this: it runs on the requester's machine with their phones.
---

# QA end to end

Runs the full-app Maestro suite (`rn/.maestro/app/`) on phones connected to this machine and
posts the result on GitHub. How the suite works, how to write flows and their limits:
`.claude/skills/test-the-app/maestro.md`.

## 0. What to ask, once

- **What to test**: a PR number, a branch, a SHA or `main`. Default: the current branch's PR.
- **Where**: `android`, `ios` or `both`. Default: every phone that is connected.
- **Which flows**: all of `rn/.maestro/app/` unless a prefix is given (`01`, `02-discover`).
- **The phones get wiped**: every flow starts with `clearState`, so the app's session on the
  phone is lost. Confirm it once per session unless the requester already said so.
- **A full run deletes the phone's guest account** (`21-delete-account`), for good. Say so
  explicitly in that confirmation.

## 1. Preconditions

```bash
git status --short                      # must be clean apart from untracked files: you will check out another commit
adb devices                             # Android: one phone listed as `device`
xcrun devicectl list devices            # iOS: the iPhone `available`; it must also be on the USB cable
cd rn && npm ci                         # brings maestro-runner (pinned in rn/package.json)
```

- iPhone: Developer Mode on, unlocked, and on a **USB cable**. maestro-runner talks to it through
  usbmux, so a Wi-Fi-only pairing fails with "paired over the network only". Starting WebDriverAgent
  over Wi-Fi by hand and passing `--wda-url` does not help: the runner still looks the device up in usbmux.
- The first iOS run signs maestro-runner's agent with the team `8T73XM973P` (Xcode needs that
  account) and caches it. Later runs reuse it.
- Stay at the iPhone when an iOS run starts: iOS 27 asks for Face ID or the passcode before it lets
  the agent drive the phone. If nobody accepts it, the run fails within seconds with "Authentication
  canceled" ("Autenticación cancelada" on a Spanish phone).
- A machine that never built the app needs `cargo run -- install --targets android|ios` first
  (`CLAUDE.md`).

## 2. Check out what to test

Remember the current branch, then:

```bash
gh pr checkout <N> -R decentraland/godot-explorer     # a PR
git fetch origin && git checkout --detach <sha>       # a SHA, or origin/main
SHA=$(git rev-parse HEAD)
```

Go back to the remembered branch at the end (§6), also when something fails.

## 3. Run

Both builds take a long time the first time (Rust release + Godot export + Gradle/Xcode).
Run each target in the background and wait for it to finish:

```bash
cargo run -- maestro                       # Android: build, install, run rn/.maestro/app
cargo run -- maestro --target ios          # iPhone on USB
cargo run -- maestro --target ios 01       # only the flows starting with 01
```

- **Android without building**: when CI already built the commit (every push to `main` and
  `release`), install its APK and skip the build. The flows still come from the checked-out
  commit:
  ```bash
  BR=$(git rev-parse --abbrev-ref HEAD | tr '/' '-')   # main
  curl -fL -o /tmp/e2e.apk "https://mobile-artifacts.dclregenesislabs.xyz/android/$BR/$SHA/decentraland.godot.client.apk"
  adb install -r /tmp/e2e.apk && cargo run -- maestro --skip-build
  ```
- Each run replaces `exports/maestro/`. Before running the second target, copy the first one's
  folder to `/tmp/e2e-<platform>/` (or the scratchpad).
- A failed flow is a result, not an error to retry until green. Run it again only to tell a flaky
  failure from a real one, and say so in the report ("failed 1 of 2 runs").

## 4. Read the result

`exports/maestro/` holds `report.json` (device, app, summary, one entry per flow with `status`,
`duration` in ms and `error`), `report.html`, `junit-report.xml` and per-flow screenshots.

```bash
jq -r '.device | "\(.name) · \(.platform) \(.osVersion)"' exports/maestro/report.json
jq -r '.flows[] | "\(.status)\t\(.name)\t\(.duration/1000|floor)s\t\(.error // "")"' exports/maestro/report.json
```

Before reporting a failure, open its screenshot and say in one line what the screen shows (the
step it stopped at, what was on screen instead). A failure in a step that depends on live data or
the network is reported as such, not as a regression.

## 5. Publish and comment

1. **Full report** (screenshots and steps) on the artifacts host (`dcl-artifacts` skill). It
   needs `index.html` as the entry point:
   ```bash
   D=/tmp/e2e-report-$SHA && rm -rf $D && cp -R exports/maestro $D && cp $D/report.html $D/index.html
   npx -y @dcl-regenesislabs/artifacts push $D --name "E2E <platform> · <short sha>"
   ```
   With two platforms, push both folders under one directory (`android/`, `ios/`) with an
   `index.html` that links to each, or push them as two artifacts.
2. **Comment** with this shape, one section per platform:
   ```markdown
   ## 📱 E2E on device — ✅ 1/1 passed
   **Commit:** `<short sha>` · **Runner:** maestro-runner <version> · **Run by:** <github login, no @>

   **iOS** — iPhone 14 Pro, iOS 27.2.1
   | Flow | Result | Time | What happened |
   |---|---|---|---|
   | `01-smoke` | ✅ passed | 3m 12s | |

   **Full report (screenshots, every step):** <artifact link>
   ```
   Lead with ❌ and the failed count when anything failed, and put the failed rows first.
   - A PR: `gh pr comment <N> -R decentraland/godot-explorer --body-file <file>`
   - No PR (`main`, a SHA): comment on the commit:
     `gh api repos/decentraland/godot-explorer/commits/$SHA/comments -F body=@<file>`
3. Print the comment and the links in the reply.

## 6. Clean up

```bash
git checkout <remembered branch>
git status --short          # the export may rewrite godot/project.godot, rn/ios/Podfile.lock and project.pbxproj: `git checkout` them
```
