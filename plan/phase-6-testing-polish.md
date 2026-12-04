# Phase 6: fix, validate and polish

Full team, December, first. Polish comes before any new feature.

## Goal

December, right after the branch merges to `main`. The AI-ported migration is reviewed first: fix
everything it got wrong, validate that every part of the app is polished and check every screen, on
real devices with signed-in accounts and against the Figma designs. What comes out is 1.15 parity,
polished; phase 7 then builds the new features on top of it. The team comes out of it fluent in the three-layer
architecture: every engineer has shipped at least one core call, one RN screen change and one
engine-facing fix.

## Exit criteria

- [ ] The parity checklist (4.16) is green on the device matrix below.
- [ ] The upgrade test (6.3) passes with a guest and an email account.
- [ ] Genesis Plaza fps and memory within the phase-2 baseline (R-1) on both QA phones.
- [ ] Symbolicated frames for a deliberate crash from Rust and from a scene on both platforms (R-7).

## Work items

- [ ] **6.0 Onboarding**. Every engineer builds the app with and without the engine,
  reads `02-target.md`, `03-engine-api.md`, `04-core-api.md`, adds one core call end to end
  (Rust → generated bindings → RN screen) and fixes one item from the overflow list. Owners per
  layer and per domain assigned (D-30).
- [ ] **6.1 What the AI got wrong**. Whatever was not green at the gate, plus defects found by reading and running the ported code, taken first.
  Handed over from phase 5 (user decision, 17 Oct 2026; details in `phase-5-verification.md`): avatar snapshot references and the `--stest` / client reference images regenerated from the current build (the committed ones are old); lights against 1.15; HLS and LiveKit video, in background and foreground; creator preview (`-- --preview`); the RN `begin_sign_in` crash while `SignedIn`; reminders, error modals and settings relaunch on a phone; OTP / Google / Gmail logins, native wallets and friends; es / pt_BR strings for the entry flow and the two Idioma helper texts. Push notifications are dropped.
  Main #3041: the guided tutorial's reward card and the Vibe Coding claim need a typed signed `claim_reward` in the core and the guest Add Email upgrade; the card will use static art (D-11). Main #3032 and #3041: the controls overlay and the tutorial's highlights checked on a phone.
  Main #3015: with the `async-shader-compilation` flag on, a phone logs async shader compilation enabled and avatars appear only once drawn (no grey or half-built avatar on spawn). Main #3056: locomotion (slopes, edges, wall slide, platform follow, landing stun, IK, ghost reveal) seen in a world on a phone, and head-turn sync between two clients. The toon-material cache in `mesh_assembler.rs` outlives the engine at exit and aborts the process ("Godot engine not available"): clear it on engine shutdown.
  Main #3067 (7-day login streak) is not on 2.x yet: port it before 2.0.0. Main #3087: sign-in verifier needs a device round trip (Google/Apple, 401, app killed in the browser hop) once decentraland/auth#542 is deployed. Main #3068: the backface-culling flag has no `#[itest]`. Main #3110/#3046: ADR-290 profiles carry no picture URL on 2.x, so the edit-profile screen shows a placeholder; `app/snapshot.rs` is never driven.
  Main #3134: the seasonal skin's ambient track is not played on 2.x (menu music is engine-side, RN has no audio library): a core to engine request with the `ambient_url` already in `SeasonalSkin`, restore on leaving Discover. Main #3148: `first_social_action` has no friend request or accept hook until RN friends (6.9) calls `track_first_social_action`. Main #3115: head-sync changed meaning on the wire (world yaw), so old and new clients disagree on remote head angles until the old build ages out.
  Main #3155: the `RENDER_READY` probe is only unit-tested; check on a device that the event arrives after a load and after a graphics change, and that its `[RenderReady]` line reaches Sentry as a breadcrumb. Main #3152, ef7dc40843, 5a9370dcd4: the guest-upgrade nudge (6.8) must wait for the loading screen to end and orientation to settle, and close if a loading screen starts after it shows. Main #3138, #2481, f55c08a121: reward claims are not on 2.x (same gap as the streak).
  1.x #3198, #3379, #3337: Tenjin attribution, the iOS tracking prompt and the device/ad ids go into the RN host services the plugins migration (#3360) added: Tenjin SDK and ad ids in `rn/android` / `rn/ios`, `NSPrivacyTracking` with `track.tenjin.com` and the ATT purpose string (en/es/pt_BR) in the iOS app, the ids and `Attribution Init` (without `analytics_installation_id`) through `dcl_core::analytics`, the notification prompt moved to the Let's Go screens. Store privacy labels and the Segment destination filter go with it.
  1.x #3114: video focus mode needs a core event for "playing video under the crosshair", an RN overlay with the Nearby chat, and an engine-drawn video under it; the 1.x pointer claim on playing screens ships only together with that overlay.
  1.x #3169 (CI half), 3cc6dd1849, cf9a956c47, df8e8d77de, #3312: main's mobile workflows still build and sign in one job with repository-level secrets. Split them into secret-less build jobs and `mobile-release` sign/publish jobs, with the `pull_request_target` label flow and ios-wait through Apple processing, before the repository-level mobile secrets are removed (removing them first breaks main's mobile builds).
  1.x #3348: leaving a world silences its audio on Discover; muting the world while the in-world menu drawer shows Discover needs a core control and a product call on which drawer pages mute.
  1.x #3309: a reload from inside the world (the menu's Reload, `/reload`, the scene-crash RELOAD) and an in-world teleport show no loading cover: the core stays `InWorld` and RN restarts the cover only from its own Reload button. The Reload item's copy and pin icon were written for Figma's "Respawn" and wait for design; a portrait entry point stays open in #3229.
  1.x #3351 (scene NPC locomotion, `excludeIds` for plain ids) lands on main through #3345. 1.x #3130: tokio-tungstenite 0.24 refuses a WebSocket whose server does not echo the requested subprotocol; check comms connects on a phone.
- [ ] **6.2 Device matrix QA**. Moto Edge 60 Pro, a low-end Android (Mali, 4 GB), iPhone 14 Pro, an
  older iPhone, one tablet per platform. Each parity row run with a
  signed-in account, including the paths never tested on the branch: friends actions, notifications
  with data, account deletion, votes, reminders, push, IAP, deep links from a cold start.
- [ ] **6.3 Upgrade test** (R-6). A device on the store build of 1.15/1.16 updated to the branch build keeps
  its session, settings and cache. Repeated with a guest account and with an email account.
- [ ] **6.4 Polish**. Visual pass against the Figma frames (the gallery in `docs/rn-ui-spec/`
  gives one preview per frame), animation and loading states, empty and error states, safe areas
  on every device in the matrix, orientation transitions in and out of the world.
  - [ ] **Engine start policy tuning**. The policy is D-42, built in 3.2: check its three numbers on
    the device matrix (cold launch to the first RN screen, `engine_required` to the first 3D frame,
    memory in menus with the engine idle) and adjust when `engine_required` fires.
  - [ ] **Avatar/World resource pass**. On the device matrix, record CPU and peak/steady memory in
    Idle before the preview, with the avatar visible, in the first world, and after exit. Check time
    to the first usable avatar and first playable world, including a second enter/exit cycle. Trim
    resources retained by Idle or leaked by World, and verify that deferring world services does not
    cause an unacceptable first-scene delay.
- [ ] **6.5 Performance and stability**. GP benchmark on both phones vs 1.15; memory on the
  low-end Android through a 30-minute session; thermal and fps-cap behaviour; the deliberate crash
  test for symbolication (R-7) on both platforms.
- [ ] **6.7 Native wallets (Reown AppKit)**. MetaMask and WalletConnect through Reown AppKit for RN
  (D-25, D-41), the core making the message to sign and receiving the signature (#3359). Written, not
  verified on a device: Android's MetaMask button opens MetaMask directly, iOS's Wallet Connect opens
  AppKit's wallet list; the auth page is no longer used for wallets. Google and Apple through Magic are
  #3384. AppKit and WalletConnect are under the WalletConnect Community License (accepted 26 Nov 2026):
  before release the app shows "Portions © 2025 Reown, Inc. All Rights Reserved" and the licence text
  (acknowledgements screen, moved here from 5b.7), and Foundation confirms the Reown commercial licence
  (required above 500 wallet MAU or 2.5M RPC calls a month).
- [ ] **6.8 Real sign-in on devices**. Complete a real email OTP, Google, Apple and wallet login on
  both platforms (none was completed in phase 3, only the screens and the hand-off), with the
  keyboard, cancel, close-the-browser and deep-link-return paths, and the sign-in resume cap.
- [ ] **6.9 Friends in RN/TypeScript**. The core's friends API and the Rust RPC client are gone since
  phase 3 (D-43). Reimplement friends, requests, blocked users, nearby, mutual friends and online status
  in RN with TypeScript (a social service client in `rn/`), behind the existing `menu/` and `discover/`
  screens, which run on mock data until then. The service contract to write it against is 1.x's
  client (#3131, `lib/src/social/` on the `1.x` branch): signed HTTP (`/v2` address-only reads,
  `/v1` writes), a `/v1/stream` WebSocket for requests, online status and blocks, and profiles
  resolved by the client through the asset-bundle-registry.
- [ ] **6.6 Localization pass**. es and pt_BR strings reviewed in place on every screen.
## Verification

- The daily crash KPI from the internal builds, read every morning.
- QA scripts in the `REVIEW.md` §4 format, one per domain and per feature, executed by someone
  other than the author.

## Depends on

The full-migration gate (phases 1–5). Unblocks phase 7: new features start on the polished app.
