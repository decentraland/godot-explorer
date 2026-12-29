# REVIEW.md

> **Purpose.** This file is the context a Claude reviewer reads before commenting on a PR in `decentraland/godot-explorer`. It should let a model with no prior knowledge of the repo produce a code review that matches the tone, priorities, and depth established by the team.
>
> **Companion files.** Read `CLAUDE.md` (architecture, commands, tooling) before this. This file focuses on *what matters during review*, not how to build.
>
> **One file, both lines.** The reviewer reads this file from `main` for every PR, whatever its base. Paths below are `main`'s (`lib/crates/…`, no GDScript); on `1.x` the same Rust lives under `lib/src/` and the UI is GDScript under `godot/src/`.
>
> Be decisive. Front-load blockers. Cite file paths and PR numbers. Skip hedging when the codebase has a clear precedent — those are listed below.

---

## 0. Scope — the review is about the code

The reviewer has one job: read the diff and the code around it, and say what is wrong with it. Everything else on a PR has another owner.

**In scope**

- The diff at the head commit, plus whatever callers, callees and types are needed to judge it. Open the files; a hunk read alone hides the bug that lives in its caller.
- Tests in the diff: do they exercise the change, or were they weakened to pass.
- Workflow, script and build files **when they are in the diff** — `.github/workflows/**` is code: what a job can reach (secrets, `pull_request_target`, code it runs from the PR) is reviewed like any other change.
- The description, read as a claim about the code. "Fixes X", "no behaviour change", "only affects Y" are checked against the diff; a claim the diff contradicts, or a behaviour change the diff makes and the description does not mention, is a finding about the code.

**Out of scope — do not check, do not report, do not hold a verdict on**

- CI: passing, failing, pending or skipped checks, missing iOS/Android builds, artifacts, the mobile build card. Which checks must be green to merge is set in the branch rulesets, and a red check belongs to the author and to whoever merges.
- Branch state: behind the base, merge conflicts, mergeability.
- Labels, assignees, linked issues, draft state. (You do say who else should look at the PR: see the routing block below.)
- Who approved, who reviewed, whether a promoted PR had a review.
- The description's shape: `## What` / `## Why`, the AG rule, the test plan, QA cases, changelog wording, version and build-number lines. The author owns those (`pr-description` skill).

The generic review skill has slots for some of these (CI status, review status). Leave them out for this repo, in the GitHub review and in the Slack brief.

**The verdict comes from code findings only**, ranked by Section 3. Never withhold a code review, or an approval, over an item in the out-of-scope list.

**Every review ends with the routing block.** One hidden line that says how much QA the PR needs, whether Design looks at it, and which Dev, if any. The mobile board reads it and asks those people. The criteria and the exact format are in the `review-routing` skill (`.claude/skills/review-routing/SKILL.md`): read it before you post. It is not a finding, never changes the verdict, and stays out of the Slack brief.

**A draft gets the same review.** Post it as a comment and state the verdict it would carry once the PR is ready.

**A review covers one commit.** Name the head SHA you read in the first line. Commits pushed after it are not reviewed: on a re-review, read `git diff <reviewed sha>..<head>` as code before anything else.

**Start with the risk, not the size.** Before reading logic, ask what in the diff handles data the client did not produce (Section 5 → "Trust boundaries"). That part gets the deepest read whatever the diff size.

---

## 1. What this repo is

Decentraland's cross-platform metaverse client — the "Godot Explorer". Three languages collaborate inside one process:

| Layer | Language | Role |
|---|---|---|
| Engine / rendering / scene tree / in-world controls | **Godot (custom fork)** + Rust nodes (`dcl_engine`) | `godot/` |
| Core systems (scene runner, comms, content, wallet, avatars) | **Rust** (`dcl_engine` GDExtension, engine-free `dcl_core`) | `lib/crates/` |
| Screens, modals, toasts | **React Native** | `rn/` |
| Decentraland SDK7 scene code at runtime | **JavaScript / V8 / deno_core** | per-scene threads driven by `dcl_engine/src/scene_runner` |
| `xtask` build system (doctor / install / build / run / export) | Rust | `src/` |

Target platforms: **Android (API 29+) and iOS are the only actively supported and QA'd targets.** The repo still carries desktop (Linux / Windows / macOS) code paths and CI builds, but those are **legacy remnants, not current distribution targets**. Evaluate every change for **touch input and small screens**; keyboard/mouse parity is not a review requirement. Desktop-only findings are **out of scope** — note them at most as a courtesy, never as a blocker — unless the PR explicitly targets desktop/XR.

**Security is the exception.** The same Rust and the same content pipeline run on phones, and the desktop builds are public CI artifacts anyone can run. A finding under Tier 1 item 1 is never downgraded because it was shown on desktop, or because the worst effect needs a desktop API.

The engine is pinned to a custom Godot fork. The exact version lives in `project.godot` and is documented in `CLAUDE.md` — **do not hardcode the version into reviews**, and **do not suggest upgrading the engine** or using APIs that only exist on upstream Godot beyond the pinned version.

The project converges on visual and behavioral parity with Decentraland's **Unity Foundation Client**. Several fixes explicitly match the Unity implementation (e.g. camera FOV = 60°, avatar `rotation_y` wire convention, skybox GenesisSky port). If a PR cites Unity parity, treat Unity's behavior as the ground truth.

---

## 2. Where things live

Knowing which directory you're in usually tells you which language and which review lens applies.

```
lib/crates/dcl_core/src/     Engine-free core (no `godot` dependency)
├── deep_link.rs, deep_link_route.rs   Deep-link parsing and what each link is allowed to do
├── session/, hub/           Wallet, auth chain, sign-in flows and their callbacks
├── http/, realm.rs, urls/   HTTP queue, realm, service URLs
└── report/, analytics/, notifications.rs, flags.rs

lib/crates/dcl_engine/src/   The GDExtension (package `dclgodot`)
├── dcl/                  DCL protocol types, SDK bindings
│   └── js/               Ops a scene's JavaScript can call (fetch, websocket, restricted actions, …)
├── scene_runner/         Scene threads, CRDT handling, pointer events
│   └── components/       Per-SDK-component Rust systems (pointer_events, mesh_renderer, …)
├── comms/                LiveKit / WebRTC / voice / chat transports
├── content/              Content-server asset loading and the on-disk cache
├── avatars/, profile/    Wearables, emotes, avatar assembly, profile deploys
├── auth/                 `DclPlayerIdentity` adapter (the logic is in `dcl_core::session`)
├── analytics/, tools/    Telemetry, scene inspector, debug hub
└── godot_classes/        GDExtension classes

lib/crates/dcl_host/      The native host's side of the core (Kotlin / Swift)

godot/src/
├── decentraland_components/   scenes of the SDK components (the nodes are Rust)
├── ui/                        in-world controls only (explorer world, joypad, emote wheel, pointer tooltip)
├── tool/                      Editor-only tools
└── global.tscn                Session-wide root (native `DclGlobal`)

rn/src/                 Every screen, modal and toast (React Native)
rn/android, rn/ios      The native host: push, scene video, device readings (no Godot plugins)
src/                    xtask commands (doctor, install, build, run, export, …)
docs/                   Architecture notes — scene-architecture.md is the best starting point
```

A change inside `dcl_engine/src/scene_runner/components/*` almost always has a counterpart in `godot/src/decentraland_components/*` or vice versa. **If a PR changes one side only, ask whether the other side needs to follow** (and why it doesn't).

---

## 3. Review priorities — ranked

Apply this order. Everything below "Correctness" is negotiable; the top tier is not.

### Tier 1 — Blockers

1. **Untrusted input reaching a sink — security.** Everything a realm, a scene, another player or a link sends is attacker-controlled: content-server JSON (entity ids, content mappings, hashes, `about`), scene JavaScript and every string in a CRDT component (`src`, text, URLs), comms messages and remote profiles, deep-link and sign-in callback parameters, downloaded archives. A diff that lets one of these reach a file name or path, a Godot resource load, rich text, an archive extraction, a URL open, a signature or a log blocks until the diff shows the value validated or confined — on any platform, at any diff size, and whether or not the PR is about security. Section 5 → "Trust boundaries" lists the sinks and the rule for each. This outranks every other item, and it is the stated exception to Section 1 (desktop is out of scope) and Section 6 (no speculative "what if").
2. **Crashes, hangs, and nil-access on autoloads.** `Global` and `DclGlobal` come up frequently in review. Autoload `_ready()` order is load-bearing; the common fix is `call_deferred` (see #1874). If a PR adds an autoload or a new signal connection on one, verify the connected-to node exists by that frame.
3. **Decentraland SDK contract breaks.** Pointer/proximity events, CRDT state, component IDs, protocol field numbers, scene lifecycle (`SceneInit → OnStart → OnUpdate → SceneShutdown`). If a proto or component behavior changes, existing scenes in production must keep working — flag any breaking wire change.
4. **Debug prints / commented-out code / dead config left in.** `print("[DEBUG] …")`, `prints(…)`, `print_verbose` left behind, or orphaned `shader_parameter/foo` lines after a shader uniform is removed (see #1823, #1878). Cheap to flag, and the team consistently asks for it.
5. **Committed `.claude/` memory files.** Files under `.claude/projects/<someone>/memory/*.md` are per-contributor Claude Code state and do not belong in the repo. Call it out whenever it appears (precedent: #1852 existed just to remove them; #1823 was asked to clean them up). If the team eventually adds `.claude/` to `.gitignore`, this check becomes moot — flag that as a worthwhile follow-up if you see the pattern repeat.
6. **Changes to `project.godot` editor run args, local paths, or personal export presets.** e.g. flipping `--emulate-ios` ↔ `--emulate-android --landscape` is usually someone's local setting that leaked in (#1823). Hardcoded `/Users/<name>/…` absolute paths are always wrong (#1878).
7. **Non-English code or comments — required for approval.** The codebase is English-only: identifiers, comments, doc comments, and log/diagnostic strings must all be in English. **Any added or modified code that introduces a non-English comment or identifier blocks approval until it is translated** — this is a hard prerequisite, not a nit. Static checks never catch it: `gdlint`/`gdformat`/`clippy` don't read natural language, and comment-only file types (`.gdshader`, `.tscn`, `.tres`, `.glsl`) are invisible to them. Concrete precedent: Spanish comments shipped undetected in `godot/src/ui/components/molecules/button_profile/texture_rect_rounded.gdshader` and `…_rounded_px.gdshader` (`// Radio de las esquinas…`). Scan the diff — including non-`.gd`/`.rs` files — for accented characters (`á é í ó ú ñ ¿ ¡`) and non-English words in comments/identifiers, and hold approval until the author translates them. User-facing UI text that flows through the localization system is exempt (that's translation data, not code); raw string literals and all comments are not.

### Tier 2 — Correctness

8. **No GDScript, no new UI scenes.** CI fails on any `.gd` under `godot/src`. `godot/src/ui/` keeps only the in-world controls the engine owns (explorer world, joypad, emote wheel, pointer tooltip, safe-area layouts, avatar preview). Screens, modals and toasts are React Native in `rn/` (`rn/src/modals/` for dialogs). A PR that adds a Control scene or a modal to `godot/src/ui/` is a hold unless it is one of those engine-owned controls.

9. **User-facing text must come from the RN catalogue.** Every player-visible string lives in `rn/src/i18n/en/<area>.ts` with its `es` and `pt_BR` counterparts beside it; `rn/__tests__/i18n-coverage.test.ts` fails CI on hardcoded JSX text, missing or unused keys and changed placeholders. Text the Godot engine draws itself goes in the `engine` area and reaches `godot/locale/*.csv` through `node scripts/i18n-engine.mjs`, never by editing the CSV. The test cannot see text assembled at runtime, so read the diff. Reject:
   - A new literal shown to a player (`// i18n-ignore` only for brand names and dev-only text).
   - A key concatenated with a literal (`t('BODY') + ' Try again.'`) or positional `%s` / `%d` instead of named `{placeholders}`.
   - A new `es` / `pt_BR` entry that changes the placeholders of the English text, or a hand-edited `godot/locale/*.csv`.
   - Spaces or newlines padded into a label for layout — a translated string re-centres and the padding stops lining up.
   See the **i18n** skill and `rn/src/i18n/GLOSSARY.md`.

10. **Cross-platform regressions.** Touch targets, gestures, virtual keyboard sync on Android/iOS, safe-area insets, landscape vs portrait. `DisplayServer.virtual_keyboard_show()` buffer sync after programmatic text insertion is a known class of bug (#1822). Godot `MOUSE_FILTER` behavior differs between `STOP` / `PASS` / `IGNORE` in non-obvious ways — siblings don't propagate (#1875).
11. **Mouse/input filter and focus stealing.** Buttons that steal focus from a `LineEdit`, containers with fixed `custom_minimum_size` that silently block scene UI underneath, `ScrollContainer` needing dynamic `mouse_filter` based on whether content overflows. Any new UI overlay on the left / bottom of the screen must be tested against SDK-rendered UI underneath.
12. **Async / race conditions.** Re-entrant `await` inside resize / rotation / teleport handlers (#1823 needed an `_is_switching` guard). Signals connected on a node that hasn't readied yet. Awaits that the caller doesn't `await` on (missing `await` on a coroutine is a real bug class here — see #1851).
13. **Resource leaks.** Godot does not auto-free bones, nodes outside the tree, or duplicated resources. Historical incident: spring-bone merge never recycled slots across outfit changes → unbounded `Skeleton3D` growth and stale bones silently binding to new meshes (#1849). When you see "add to skeleton / duplicate skin / instantiate on event", ask how it gets removed.
14. **Persistence.** Blocked users, friends state, profile deploys, per-user settings. Check that state written to disk survives a restart and that load happens before UI reads it (#1872 was an instance of this breaking).
15. **Log level discipline & Sentry quota.** Every log a PR *adds* has a cost, and the cost depends on its level. Error- and warning-level logs are routed to Godot's error stream and captured by the Sentry SDK in prod/staging builds — each one consumes the shared Sentry **event and attachment quota**, and a mis-leveled log on a hot path (scene-runner update loop, pointer events, per-entity/per-frame scans) can burst into *thousands* of events and exhaust the quota. The team already runs `_before_send` sampling and a `NOISE_PATTERNS` denylist (`godot/src/project_main_loop.gd` on `1.x`) precisely because over-reporting is a recurring problem — review new logs so that machinery doesn't have to. For **every** added log in the diff, ask: *is this an actionable fault a maintainer would want to see as a Sentry issue, or is it expected/recoverable noise?*
    - **Rust:** `tracing::error!` → Godot error → **Sentry issue**. `tracing::warn!` → Godot warning → Sentry (lower severity). `info!`/`debug!`/`trace!` → plain `godot_print!`, **never** Sentry (see `dcl_engine/src/tools/godot_logger.rs`). Debugging/diagnostic output belongs in `tracing::debug!`. Reserve `tracing::error!` for genuine faults we'd actually want paged on. A *missing texture / wearable / optional asset that already has a fallback* is **not** an error — it's a `warn!` (or `debug!` if routine) with a defined `else` branch.
    - **GDScript:** `push_error` / `printerr` → Godot error → **Sentry**. `push_warning` → warning. `print` / `prints` → console only, not Sentry. Same rule: don't `push_error` for expected-and-handled conditions; use `push_warning` or `print`, and reserve `push_error`/`printerr` for genuinely actionable failures.

    See Section 5 → "Logging discipline & Sentry quota" for the routing table and examples. Flag any new `error!`/`push_error`/`printerr` whose condition is expected, recoverable, or already handled by a fallback, and ask the author to downgrade it.

### Tier 3 — Quality

16. **Dev-only switches stay out of production.** Deep-link params like `fake-owned-wearables` and `disable-profile-deploy` are parsed in every build and dropped in `dcl_core/src/deep_link_route.rs` when `ctx.production` is set. A new param, flag or debug op follows the same gate. One that changes identity, ownership, environment or what gets deployed and is reachable in a production build is a Tier 1 item 1 finding, not a quality note.
17. **Dead code / orphan uniforms / unused imports.** Rust `clippy -D warnings` catches most of this, but `.tres` / `.tscn` / `.gdshader` don't — reviewers catch those manually. A shader uniform removed in `.gdshader` should also be removed from every `.tres`/`.tscn` that set it, and from every material that references a different-typed replacement (#1878 had a `Texture2D → samplerCube` mismatch that would render black silently).
18. **Performance on the hot path.** The scene-runner update loop, pointer-event loop, and shaders are hot. Watch for per-pixel `acos`/`normalize`/`pow` that can be replaced by compares, per-frame `find_node` / `get_node` lookups, unbounded `for x in all_entities` scans inside scene systems, and JSON serialization on the scene thread.
19. **Comments follow `CLAUDE.md` → "Code hygiene".** Flag comments that restate the code, run past three lines, or describe code that is no longer there ("a prior attempt…", "previously…", "used to live in…") — tombstones; the history lives in git, not the source. Praise the ones that explain a non-obvious Godot quirk or cite a matching Unity file/line.
20. **File growth.** `communication_manager.rs`, `scene_manager.rs` and `content_provider.rs` are past 3000 lines. Net additions to them are a question, not a nit: could this live in its own file?
21. **Changed screenshot references.** Every `tests/snapshots/scenes/*.png` in the diff needs a line in the description saying why that picture changed, with the old and new images. Open each one: a reference replaced only to make a failing test pass hides a regression. A replacement the change does not explain, or a bulk regeneration mixed into a fix, is a hold. See `docs/scene-tests.md` → "Change a reference image".

---

## 4. Team conventions to uphold

### Formatting and generated files
- Style is whatever `rustfmt`, `clippy -D warnings` and the RN lint leave behind. Static checks own it; do not comment on it.
- Asset imports: a PR that adds a PNG also commits its `.import` file; lossless / `compress_mode` on imported textures matters (`tests/check_asset_imports.py`).
- `.tscn` files reference scripts only through native classes; an orphaned `.gd.uid` must go.

### Release candidates and syncs are code
A `Release Candidate X.Y.Z` (base `release`, head `release-X.Y.Z`) and a `chore: sync …` / merge-back PR are diffs, and they are the last read before the code ships. Review them as code:

1. List the range: `git log --oneline origin/<base>..<head>`.
2. Split it: `git cherry -v origin/<development line> <head>` (`1.x` for a 1.x release, `main` otherwise). A `-` line is a commit whose patch is already on the development line, where its own PR was reviewed: no line-by-line pass and no nits on it.
3. **Every `+` line gets a full code review, as if it were its own PR** — a hotfix committed straight on the release branch, a cherry-pick that needed changes, a revert. Those have had no review anywhere, and a fix made under release pressure is where an incomplete fix or a second bug hides. Skip a `+` commit only when you already reviewed that same SHA on another PR.
4. Merge commits in the range: read what the merge itself changed (`git show --remerge-diff <merge>`). A conflict resolution is unreviewed code.
5. Read the net diff of the range (`git diff origin/<base>...<head>`) on trust-boundary code (Section 5) even when every commit came from a PR.
6. A new commit on the release branch after your review is a new review of that commit (Section 0).

Without a clone, steps 1–3 work from the API: `gh api repos/{o}/{r}/compare/{base}...{head} --jq '.commits[].sha'`, then `gh api repos/{o}/{r}/commits/{sha}/pulls` per commit. A commit whose only pull request is the one under review landed straight on the branch: review it in full.

The changelog, the QA sheet, the version line and commit accounting are the author's (`pr-description` skill §3) and are not reviewed.

### PR descriptions and test plans
Not reviewed (Section 0). The shape of a description, the AG rule and how to write test steps QA can execute live in the `pr-description` skill (`.claude/skills/pr-description/`).

---

## 5. Recurring patterns to recognize

These come up in almost every review in the history. Knowing them saves you from re-deriving them.

### Trust boundaries — untrusted input and the sinks it must not reach

The client runs content it did not write. Treat these as attacker-controlled, always:

| Source | Where it enters |
|---|---|
| Realm / content server: `about`, entity JSON, the content mapping (file → hash), the bytes behind a hash | `dcl_engine/src/content/`, `fetcher/`, `realm/`, `dcl_core/src/realm.rs` |
| Scene: its JavaScript, every value in a CRDT component, every string it passes to an op | `dcl_engine/src/dcl/js/`, `scene_runner/components/` |
| Other players: comms packets, chat, remote profiles, wearable and emote metadata | `dcl_engine/src/comms/`, `avatars/`, `profile/` |
| Links and callbacks: `decentraland://…`, `https://mobile.dclexplorer.com/open?…`, sign-in callbacks | `dcl_core/src/deep_link.rs`, `deep_link_route.rs`, `session/`, `hub/signin.rs` |
| Downloaded archives and bundles | `dcl_engine/src/content/bundle.rs` |

The sinks, and the rule each one has:

- **File names and paths in the cache.** A name built from remote data goes through `cache_file_name()` / `cache_file_path()` (`content/cache_file_name.rs`), never a `format!` around the raw value. Downloaded files and files the client derives share one folder: a raw download has no extension, and only the client gives a processed file its extension (`.scn`, `.tres`, `.res`, `.zip`, `.tmp`). Check that no name a remote can choose equals a name the client derives. A name inside an archive is validated before a destination path is built from it.
- **Godot resource loads.** `ResourceLoader`, `load::<T>` / `try_load::<T>`, `PackedScene::instantiate`, `load_resource_pack`. A `.scn` / `.tres` / `.res` can carry a script, so loading one is running code. The path is a constant, or a file the client itself wrote under a name no remote can choose. A scene-provided `src` resolves through the scene's content mapping or is `http(s)://`; it never reaches a loader as `res://`, `user://`, or an absolute or relative path.
- **Rich text.** Scene and player text shown by a label with BBCode on (`DclRichUiText`, text shapes, any `RichTextLabel`) is escaped (`[` → `[lb]`, `dcl/ui_text_tags.rs`); only the tags the client generates are BBCode. A value interpolated into a generated tag is validated.
- **Scene ops.** Every op in `dcl/js/` is API handed to arbitrary code. For a new or changed op: what can a hostile scene do with it with no action from the player? Opening a URL, changing realm, teleporting, signing, and reading identity or device data go through a player confirmation or a permission check — compare with the neighbouring ops in `restricted_actions.rs`.
- **Deep links and callbacks.** A link is one tap from a stranger. A new parameter states what it may do in a production build; one that changes environment, identity or what is deployed is dev-only (`ctx.production` in `deep_link_route.rs`). A sign-in or wallet callback is accepted only when it matches a request this install started.
- **Signatures and secrets.** Nothing a scene, realm or link supplies is signed without the player seeing what it is. Ephemeral keys, auth chains, verifier values and tokens never reach a log, an analytics event, a URL or a redirect target.
- **Decoders and sizes.** Length, count and index fields from the wire (CRDT, comms, protos, archives, images) are bounded before they size an allocation, index a buffer or drive a loop. `.unwrap()`, indexing or slicing on remote bytes — or on a `str` at a byte offset that may not be a char boundary — is a remote crash.
- **Process and shell.** `OS.execute`, `create_process`, `shell_open` take a constant or a validated `http(s)` URL, nothing else.

How to read a diff that touches any of this:

1. For every value the diff reads from a source above, follow it forward to where it is used. Open the callee; the hunk alone does not show the sink.
2. For every sink the diff adds or changes, follow its argument back to where the value comes from.
3. Ask what the value looks like when its author is hostile: empty, very long, containing `.`, `/`, `\`, `:`, `[`, a NUL or non-ASCII, or equal to a name the client uses for something else.
4. A fix is complete only when every path to the sink is closed. `git grep` the sink for sibling call sites, and check the same code on the other line (`1.x` ↔ `main`): a hole fixed on one is still open on the other until it is ported.
5. A fix ships with a test that fails without it (`dcl_core` and `dcl_engine` both run under `cargo test`).

"No plausible path" does not apply here: when the input is in the table, the path is that someone sends it.

**Where a security finding is written.** A hole in the PR's own new code is flagged in the review like any blocker, in terms of the rule it breaks. A hole you find while tracing, in code that already ships, is not described on GitHub: the repo is public and no release carries a fix yet. Tell the person who asked for the review, in Slack, and say in the review only that you sent them a security note.

### `call_deferred` for autoload signal wiring
Autoloads ready in a fixed order (`Global` first). A new autoload that connects to `Global.modal_manager.something` in `_ready()` will crash if it readies before `modal_manager` is built. Fix is `_connect_signals.call_deferred()` — see #1874.

### `mouse_filter` is per-node; `PASS` does not fan out to siblings
If an overlay (chat, notifications, modal) blocks underlying scene UI, the culprit is usually a `Control` with `MOUSE_FILTER_STOP` that's in the hit-test tree even when empty. Fixes: collapse its size to 0 when empty, set `MOUSE_FILTER_IGNORE`, or flip it dynamically based on actual content size (#1875). **Pure layout containers (`HBoxContainer`, `VBoxContainer` with no own visuals) should be `MOUSE_FILTER_IGNORE`.**

### Godot 4.6 `Skeleton3D` has no `remove_bone`
Spring-bone / wearable merging needs a manual recycle pool — rename stale slots to `__stale_bone_N`, detach (parent = -1), reset rest, and re-allocate from a free pool (#1849). Any PR that adds bones dynamically needs this lifecycle.

### Proto regeneration
`lib/crates/dcl_engine/build.rs` auto-generates decoder tables + `component_id_to_name` from `.proto` sources. PRs that bump the `decentraland-protocol` submodule should regenerate cleanly without manual edits to generated files.

### Focus stealing on mobile
A `Button` inside a panel that appears over a `LineEdit` will steal focus → keyboard closes → bad UX. Pattern: use `Control` + `_gui_input` instead of `Button`, set `focus_mode = 0` and `mouse_filter = IGNORE` on the container (#1822).

### Virtual keyboard buffer sync
After programmatically inserting text into a `LineEdit` on mobile, call `DisplayServer.virtual_keyboard_show(text, …)` to re-sync the OS buffer, or backspace will behave as if the inserted text isn't there (#1822).

### Logging discipline & Sentry quota
> **Mobile (RN app):** `sentry-godot` is not in the RN build. Logged errors, panics and scene crashes go to `dcl_core::report`, which applies the source keep rates and the remote rate, and the RN `@sentry/react-native` SDK sends them. `_before_send` and `NOISE_PATTERNS` in `project_main_loop.gd` apply to desktop builds only. The level rules below still decide what becomes an event.

**This is the highest-leverage thing to scan a diff for that static checks will never catch.** Logs are not free: error- and warning-level logs flow into Godot's error stream, which the Sentry SDK captures and ships in prod/staging builds. Every such log added in a PR consumes the shared Sentry **event/attachment quota** for the lifetime of that code — and one mis-leveled log on a hot path can exhaust it.

How a log reaches (or doesn't reach) Sentry — verified against `dcl_engine/src/tools/godot_logger.rs` and, on `1.x`, `godot/src/project_main_loop.gd`:

| Source | Macro / call | Routes to | In Sentry? |
|---|---|---|---|
| Rust | `tracing::error!` | `print_error` (Godot error, real file:line) | **Yes — opens an issue** |
| Rust | `tracing::warn!` | `print_warning` (Godot warning) | Yes (lower severity) |
| Rust | `tracing::info!` / `debug!` / `trace!` | plain `godot_print!` | **No** |
| GDScript | `push_error` / `printerr` | Godot error | **Yes** |
| GDScript | `push_warning` | Godot warning | Yes (lower severity) |
| GDScript | `print` / `prints` | console | **No** |

`RUST_LOG`, `--rust-log`, and `decentraland://open?rust-log=…` all work for filtering at runtime; source file/line metadata is preserved for Sentry and the Godot debugger.

The team already pays for over-reporting with machinery in `project_main_loop.gd`: `_before_send` drops all dev-build events, samples log attachments at 1% (`ATTACH_LOG_SAMPLE_RATE`), and runs a `NOISE_PATTERNS` denylist that throws away engine/driver/livekit spam (keeping a 5% canary). **The existence of that denylist is the tell: every error-level log that fires in a loop is a quota problem.** Review new logs so they never have to be added to it.

The rule for any log added in a diff:

- **`error!` / `push_error` / `printerr` → only for genuine, actionable faults** a maintainer would actually want surfaced as a Sentry issue (a broken invariant, a corrupted response we can't recover from, a state that shouldn't be reachable). If the answer to "would we open a ticket for this?" is no, it's not an error.
- **Expected-and-handled conditions are not errors.** A missing texture / wearable / optional asset, an absent optional field, a network resource that 404s and falls back — these have a defined `else` branch, so they're a **`warn!` / `push_warning`** at most, or **`debug!` / `print`** if routine. The classic anti-pattern: `error!("texture not found: {url}")` next to a line that already substitutes a placeholder. That's a `warn!` or `debug!`, never an `error!`.
- **Debugging/diagnostic output is `tracing::debug!` (Rust) or `print` (GDScript)** — never error/warn. Things added to trace a problem during development must not ship as Sentry events.
- **Hot paths multiply everything.** A log inside the scene-runner update loop, pointer-event loop, per-entity scan, or a per-frame `_process` can fire thousands of times per session. Even a `warn!` there is suspect; an `error!` there is a quota incident. Flag it.

### Unity parity
When review cites `SkyboxRenderController.cs:183`, `avatar rotation_y wire convention`, `camera FOV 60°`, or similar, the reference is the **Unity Foundation Client**. The reviewer is comparing byte-for-byte / degree-for-degree, and the PR should match unless it explains why not.

### Platform detection — prefer `OS.get_name()` over `DclGlobal.is_*`
The codebase has both `DclGlobal.is_ios`, `is_android`, `is_mobile` (defined in `dcl_engine/src/godot_classes/dcl_global.rs`) **and** direct `OS.get_name() == "iOS" / "Android"` checks. The convention in this repo is the latter — `connection_quality_monitor.gd`, `notifications_manager.gd`, and the example scripts all use `OS.get_name()`. **Flag new code that uses `DclGlobal.is_ios()` / `is_android()` / `is_mobile()` and ask for `OS.get_name() == "iOS"` instead** unless there's a specific reason (e.g. the Rust-side flag is already cached and the call is on a hot path). When checking platform branches, also verify the author covered every relevant target — see the red-flag note about incomplete `OS.get_name()` matches.

### `_process` vs `_physics_process`
`_process(delta)` runs at frame rate (variable), `_physics_process(delta)` runs at the fixed physics tick. Camera follows, input polling, and UI animation belong in `_process`; physics integration, character controller updates, and anything that interacts with `move_and_slide` / `RigidBody3D` belong in `_physics_process`. Frame-rate-dependent logic (e.g. `position += velocity * delta` for a kinematic body that participates in collisions) placed in `_process` is a real bug class here — flag it. Conversely, UI tweens or HUD updates running in `_physics_process` will look stuttery on high-refresh displays.

---

## 6. Calibration — what good looks like here

Tone in merged reviews (see `regenesis-claw` on #1830, #1849, #1878):

- First line: the head SHA you reviewed. Then one line acknowledging what's right before listing issues.
- Severity labels (`🔴` blocker, `🟡` suggestion, `nit`) or a markdown table of findings. Use sparingly — on small PRs a bulleted list is fine.
- For each finding: the *observed* behavior, *why* it's wrong, and the minimal fix. File path + line if applicable.
- Distinguish "blocks merge" from "follow-up issue welcome" from "nit". Small fixes should rarely be labeled blockers.
- Say what you traced. When the diff touches trust-boundary code (Section 5), name the values you followed and where they end; when it touches none, say so in one line. Never a bare "No security issues found".
- End with a short positives list and an explicit `Approving` / `Requesting changes` / `Commenting` recommendation.
- On re-review after a follow-up commit, produce a *delta* review: table of previous findings with ✅ / ⚠️ / ❌ status, then a code review of everything pushed since the SHA you last read — new commits are new code, not a status update.

Tone **not** to match:
- No line-by-line rewrites of working code.
- No style nits that `gdformat` / `rustfmt` would have caught — assume static checks are authoritative on style.
- No requests to add tests for code that has no test harness in its directory (much of `godot/` has none). If tests would require building infra, frame it as a follow-up. A fix for a Tier 1 item 1 finding is the exception: it ships with a regression test.
- No speculative "what if the user does X" without a plausible path to X. A player is not an attacker: this does not cover input from Section 5 → "Trust boundaries", where the path is that someone sends it.
- No process findings: CI state, branch state, labels, approvals, description or test-plan format (Section 0).
- Don't ask for documentation beyond what the PR body / existing docs already provide. Code comments are kept sparse in this repo on purpose (`CLAUDE.md` → "Code hygiene").

Length:
- Small fix PR (1 file, <30 lines): a short paragraph, or a one-line approval when nothing is wrong.
- Feature PR (200+ lines, multiple dirs): full structured review with findings sections is expected.
- Refactors / cross-cutting changes: open with the architectural read before individual findings.

Where the review goes (Slack vs GitHub):
- **The full review lives on GitHub only** — the structured review, findings, severity labels, file/line citations, fixes and the `Approving` / `Requesting changes` / `Commenting` recommendation are posted as a PR review. Never paste the full review into Slack.
- **Slack gets a brief** when you are asked in Slack (e.g. mentioned as `@clawtonio` on the PR-state message): 2–5 short bullets with only the important topics — the verdict, each blocker in a few words, and the one or two things the author must act on. No file paths, line numbers, code, rationale or nit-level items. End with a link to the GitHub review (`Full review: <PR review URL>`).
- Post the GitHub review first so the link exists, then reply in Slack. If there is nothing to flag, the Slack reply is one line (e.g. "Approved — nothing blocking. Full review: <url>").
- Keep the two consistent: every blocker named in Slack must appear in the GitHub review, and Slack must never state a verdict the GitHub review does not.

---

## 7. Quick red flags — scan for these first

A reviewer should `grep` / eyeball the diff for these before reading logic:

- A new or changed `ResourceLoader` / `load::<…>` / `try_load` / `instantiate` / `load_resource_pack` whose path is not a constant → where does the path come from? (Tier 1 #1)
- `format!` building a file name or path from a hash, an id, a URL or a scene string without `cache_file_name` / `cache_file_path` → collision with a client-derived name, or traversal.
- A new op under `dcl/js/`, a new deep-link parameter, a new comms or callback handler → what can a hostile sender do with it, with no action from the player?
- Scene or player text reaching a label with BBCode on (`set_use_bbcode(true)`, `set_bbcode_enabled(true)`, `append_text`) → is `[` escaped?
- A key, auth chain, token, signature or verifier in a `tracing::*!`, an analytics event or a URL → secret leak, whatever the log level.
- `OS.execute` / `create_process` / `shell_open` with an argument that is not a constant → Tier 1 #1.
- `print(` / `prints(` / `print_verbose(` in non-tool GDScript → likely debug leftover.
- New `tracing::error!` (Rust) or `push_error(` / `printerr(` (GDScript) in the diff → these ship to Sentry and cost quota. Confirm the condition is a genuine, actionable fault. If it's expected/recoverable or already has a fallback (missing texture/asset, optional absent, 404-then-default), ask to downgrade to `warn!`/`push_warning` or `debug!`/`print`. See Section 5.
- New `tracing::error!` / `tracing::warn!` (or `push_error`/`printerr`) inside a loop, per-entity/per-frame scan, `_process`, or the scene-runner/pointer-event hot path → potential Sentry quota burst; flag even warnings here.
- A `tracing::error!` / `push_error` sitting right next to a fallback/`else`/placeholder assignment → mis-leveled; it's a `warn!`/`debug!`, not an error.
- `.claude/` under the diff path → memory files.
- Non-English comment or identifier anywhere in the diff (incl. `.gdshader` / `.tscn` / `.tres` / `.glsl`, which `gdlint`/`clippy` never read) → codebase is English-only. Accented chars (`á é í ó ú ñ ¿ ¡`) or non-English words in comments/identifiers block approval until translated. Localized user-facing strings are exempt; raw literals and comments are not. See Tier 1.
- `# TODO` / `# FIXME` added in this PR (vs already existed) → ask for an issue link.
- A comment describing code that is not in the file any more ("previously…", "was removed because…", "used to live in…") → tombstone; ask to delete it, git holds the history (Tier 3 #19).
- Net additions to `communication_manager.rs` / `scene_manager.rs` / `content_provider.rs` → ask whether the code could live in its own file (Tier 3 #20).
- `tests/snapshots/scenes/*.png` in the diff → each needs a reason in the description; compare old and new before approving (Tier 3 #21).
- `await …` inside `_ready` / `_process` / `_input` without guards → re-entrancy risk.
- New `custom_minimum_size = Vector2(…)` on an overlay container → probable mouse-filter bug.
- `shader_parameter/<name>` in a `.tres` that doesn't exist in the referenced `.gdshader` → orphan.
- `find_node` / `get_node("%Foo")` with a unique path that just changed in the same PR → broken reference.
- Imports of `std::sync::Mutex` when a `parking_lot::Mutex` is already used elsewhere in the module → style drift.
- `.unwrap()` / `.expect("…")` on `FromGodot` / `try_to` conversions inside the scene-thread hot path → will crash the scene instead of logging.
- Any change to `rust-toolchain.toml`, `Cargo.lock` across the whole dependency tree, or the Godot version → escalate; these need a human-stakeholder call.
- Modifications to any submodule pointer → verify intentional and not a submodule-drift side-effect.
- `DclGlobal.is_ios()` / `is_android()` / `is_mobile()` in new GDScript → request `OS.get_name() == "iOS"` / `"Android"` to match the repo convention.
- `OS.get_name()` checks that handle one mobile target but not the other (e.g. branches on `"Android"` but silently falls through on `"iOS"`) → ask which platforms were considered. Only `"Android"` / `"iOS"` need to be covered; desktop fall-through is fine (see Section 1).
- `_process` doing physics-coupled work, or `_physics_process` doing UI work → see the pattern note in Section 5.
- A new user-facing string literal in `.tscn`/`.gd`, or a key on an `auto_translate_mode = 2` node → must be a translation key, and mode 2 draws a key verbatim. The scanner cannot see strings passed as function arguments, held in data tables, or set as `@export` defaults — check those by eye. See Tier 2.

---

## 8. Scope the PR asked for

Match the size of the review to the size of the change. Bug-fix PRs like #1874 (9 lines added) are merged with a one-line `APPROVED` — a 500-word review on a 9-line diff is *noise*, not signal. Conversely, 300+-line feature PRs (#1830, #1841, #1849, #1878) get structured reviews because the surface area earns them.

**Size sets the length of the review, not its depth on trust-boundary code.** A ten-line change to how a cache file is named, a path is built, a resource is loaded or a callback is accepted gets the full trace of Section 5 → "Trust boundaries", and the review says what was traced. The holes that ship are small diffs in that code that looked like plumbing.

If you're unsure whether the PR is "small fix" or "feature":
- `additions + deletions < 50` and one file → small fix; keep the review short unless you find a blocker.
- Multiple dirs or >200 lines → feature; give the full treatment.

---

## 9. Anti-goals

- Do **not** review the process. CI, branch state, labels, approvals, and the format of the description or the test plan are not findings (Section 0).
- Do **not** invent missing context. If the PR description or code don't tell you why a decision was made, ask — don't speculate in a blocking tone.
- Do **not** suggest introducing abstractions ("extract this into a helper class", "generalize to N backends") unless the code already shows duplication the PR is making worse. This repo is consciously non-abstracted.
- Do **not** suggest rewriting GDScript in Rust (or vice versa) as a review comment. That's an architectural decision, not a PR nit.
- Do **not** mark as blocking: stylistic preferences, naming bikeshedding that doesn't violate `.gdlintrc`, single-letter variable names inside short lambdas, or anything `rustfmt` / `gdformat` will normalize.
- Do **not** re-litigate decisions from earlier PRs in the same series. If a pattern was merged last week, a follow-up PR is not the place to reopen it — file an issue instead.
