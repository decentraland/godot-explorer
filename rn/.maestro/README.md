# Maestro flows

Maestro checks what players get, so `cargo run -- maestro` runs on the full app (Godot + React Native) on a phone:
it builds the app with the release engine, installs it and runs the flows in `app/` with
[maestro-runner](https://github.com/devicelab-dev/maestro-runner) (pinned in `package.json`), which also drives
physical iPhones. Never point it at a Metro dev build. QA runs the suite and posts the result on GitHub with the
`qa-e2e` skill. Writing flows for the full app: `.claude/skills/test-the-app/maestro.md`.

The flows in `flows/` are the UI-only tier: they run on the build without the engine (`--no-godot`), where
`src/core/mock` stands in for the core and `GodotPlaceholder` for the world and the avatar preview, so the data is
fixed and the screens are reproducible. They do not pass on the full app.

## Run

With one Android phone connected (`adb devices`), or an iPhone on a USB cable for `--target ios`, from the
repository root:

```bash
cargo run -- maestro                       # full app: build, install, run every flow in app/ in file order
cargo run -- maestro --target ios          # the same on the iPhone (USB); clearState reinstalls the app
cargo run -- maestro --skip-build          # on the build already installed (e.g. a CI APK)
cargo run -- maestro --no-godot            # mock build: build, install, run every flow in flows/
cargo run -- maestro --no-godot 04 11      # only the flows whose file name starts with 04 and 11
cargo run -- maestro --no-godot 04 --skip-build   # reuse the mock build already on the device
cargo run -- maestro --device <id>         # when several devices are connected
```

The command exits non-zero when a flow fails and prints one line per flow with its result and time.

It needs `npm ci` in `rn/` (maestro-runner), `adb`, Node 22 and JDK 17 (`JAVA_HOME`); the full app also needs what
`cargo run -- run --target android|ios -r` needs. iOS: Xcode signed in to the team `8T73XM973P`, Developer Mode on
the iPhone, and someone at the iPhone to accept the Face ID / passcode prompt when the run starts. Results go to
`exports/maestro/` (`report.html`, `report.json`, `junit-report.xml`, screenshots).

- **The session on the phone is lost.** Every flow clears the app's data first. A local build is signed with the
  local key, so when a build with another key (a CI or store install) is on the phone the command removes it first.
- **Full app (`app/`).** Each flow starts from a clean app, signed in as the device's guest (see Full-app flows).
  The guest is tied to the phone and survives `clearState`.
- **Mock build only (`flows/`).** These flows sign out, open the delete-account dialog and toggle Favorite / Like.
  `appId` is the id of the shipping app, so never point them at a build with the engine and a real account.
- **English device** for `flows/`. The mock leaves the app language empty, which follows the device language, and
  every mock flow asserts English text.
- **Network.** Featured, Popular, Events, the place lists and search come from the public services (see Data). A flow
  that fails on an empty rail may be a service problem, not a UI regression.

## Full-app flows (`app/`)

`01-smoke` runs in the three app languages; the others need an English device. They send nothing that reaches other
players: no chat message or friend action, and no email is submitted. Votes, favorites and event reminders
are turned on and off again by `07-place-sheet` and `08-event-sheet`. `17-account`
never confirms the delete dialog.

**A full run deletes the phone's guest.** `19-delete-account` removes it for good, with its name, look and
favorites, and cannot be undone; the flows after it start as a new account. It refuses an account with a login.

| Flow | Covers |
| --- | --- |
| `01-smoke` | Guest entry, Genesis Plaza, leaving the world |
| `02-sign-in` | Sign-in methods, browser tabs and Cancel, bad return link, email format error |
| `03-guest-restart` | Account home; the guest is kept, same account, after a restart and after a sign out |
| `04-discover` | Rails in screen order (Jump back in to Favorites), category chips, bottom tabs |
| `05-search` | Suggestions, results, recent searches, empty state, coordinates, a world: its sheet, Favorite, `JUMP IN` |
| `06-categories` | The four category screens |
| `07-place-sheet` | Place sheet, Favorite / Like / Dislike saved and undone, swipe up to the details, Share, drag to dismiss |
| `08-event-sheet` | Event sheet, its description, calendar, Share, reminder saved and undone (needs an upcoming event) |
| `09-discover-landscape` | World menu Discover panel (cards, three dots, rail, JUMP IN), Explore More with the home layout, reminder |
| `10-backpack` | Wearable and emote slots, filters, a change kept after restarting the app |
| `11-profile` | Edit form, links, dropdowns and text saved and kept after a restart, Copy name and address, leaving with changes |
| `12-world-menu` | Drawer, Backpack / Settings / Profile from the world |
| `13-world-backpack` | Backpack from a world: landscape, skin colour (ends on a preset), hair and eye colour (put back), glasses, an emote slot, the filter, kept after leaving. The world coming back is checked by hand (#3452) |
| `14-world-profile` | Edit Profile from a world: name typed and discarded, description and profession saved and cleared |
| `15-settings` | Every section's controls, the Help & Support links, Report Bug and Report Content, Copy version |
| `16-settings-toggles` | Every Gameplay, Graphics, Audio and Storage option and slider, persistence after restart, English/Español/Português, Very Low, Camera Mode in a world (WIP), Hide Interface in a world |
| `17-account` | WIP, pending design: delete and sign-out dialogs, sign out, sign back in |
| `18-deeplinks` | World and parcel links with the app in the background and closed |
| `19-delete-account` | **Destructive.** Deletes the phone's guest and returns to the account home |
| `20-entry-resume` | Closing the app halfway through the entry comes back to the avatars |
| `21-entry-guest` | Legal links, avatar editor and its dialogs, name rules, first world (carousel `JUMP IN` or straight in), name and look applied; needs a guest without a published name |
| `23-chat` | Nearby chat in the `kuruk.dcl.eth` world: opening and closing, the send button, the draft, Back and leaving the app. Nothing is sent; received messages, mentions and links are checked by hand |

`20-entry-resume` and `21-entry-guest` need a new account: they run after `19-delete-account`, and fail on a
phone whose guest already has a published name. `app/subflows/` holds the steps these flows share.

### Known limits

Failing on build 2.0.0.3164 (2026-12-21, Android), after rerunning the flows that needed it:

| Flow | Stops at |
| --- | --- |
| `05-search` | A World is not found by its full name ([#3488](https://github.com/decentraland/godot-explorer/issues/3488)) |
| `09-discover-landscape` | After closing a place card the card does not open again, and the world shows without the menu (no issue, cause not confirmed) |
| `11-profile` | Copy shows its toast and the clipboard stays empty ([#3266](https://github.com/decentraland/godot-explorer/issues/3266)) |
| `13-world-backpack` | An unequipped emote comes back ([#3491](https://github.com/decentraland/godot-explorer/issues/3491)) |
| `14-world-profile` | Saving from a world never shows "Profile updated" and the texts are not kept (no issue) |
| `15-settings` | Report Bug does nothing ([#3266](https://github.com/decentraland/godot-explorer/issues/3266)) |
| `16-settings-toggles` | "Very Low" is not offered ([#3569](https://github.com/decentraland/godot-explorer/issues/3569), closed after that build and not rerun) |
| `18-deeplinks` | A link opened while in a world ends on Discover ([#3568](https://github.com/decentraland/godot-explorer/issues/3568)) |

Flaky: in `02-sign-in` "Cancel" after MetaMask sometimes does nothing; in `23-chat` the panel's X did not close the
chat in 2 of 7 runs.

No flow checks the duration or the start time of recurring events ([#3565](https://github.com/decentraland/godot-explorer/issues/3565)).

- The flows carry iOS steps, but there is no full iOS run on a single build yet. `23-chat` passed on an iPhone
  without clearing the app's data.
- maestro-runner could hang on an element tap on animated screens; a full run on 2026-12-14 without
  `MAESTRO_WAIT_FOR_IDLE_TIMEOUT=0` did not. Set it if a tap hangs.
- In landscape Android opens a full-screen keyboard, and `eraseText` and `inputText` do nothing while it is open (the
  steps still pass). Close it with Done, then type.
- The app can crash (native) around avatar and wearable loading and in the world; a flow that ends on the launcher
  is that, not the flow.
- A new guest's name and look are not published
  ([#3429](https://github.com/decentraland/godot-explorer/issues/3429)).
- On Edit Profile, Android Back leaves with unsaved changes without asking.
- The Social panel lists mock friends and Maestro hung reading it; no flow opens it.
- The in-world tutorial is checked by hand, along with its reward.

## Mock flows (`flows/`)

Every flow starts from a clean app (`01-entry` clears the app's data and `subflows/ensure-home.yaml` runs it first), so
flows do not depend on each other or on their order.

| Flow | Covers |
| --- | --- |
| `01-entry` | Account home, guest sign-in, preset look, name, tutorial `SKIP`, mock world |
| `02-sign-in` | Sign-in methods, back, wallet cancel, browser return link, email format error, code (wrong and right), "Welcome back" |
| `03-tutorial` | Guided tutorial: first step and `SKIP TUTORIAL` |
| `04-discover` | Home rails, Friends, category chips, Events, bottom bar |
| `05-search` | Suggestions, results, empty state, recent searches |
| `06-categories` | The four category screens |
| `07-place-sheet` | Place sheet, Favorite / Like / Dislike, Share, `JUMP IN` |
| `08-event-sheet` | Event sheet, expand, share |
| `09-friend-sheet` | Friend sheet |
| `10-backpack` | Item selection in every slot, colors, Collectibles filter, state kept on leaving, Emotes (assign, move) |
| `11-profile` | Profile data, edit form, unsaved-changes dialog |
| `12-world-menu` | Chat, drawer panels (Discover, Social, Notifications, Settings), leaving the world |
| `13-settings` | The eight sections and their labels |
| `14-settings-toggles` | Gameplay and Graphics toggles and the options that depend on them |
| `15-account` | Account page, delete and sign-out dialogs, sign out |
| `16-entry-guest` | The guest entry in detail: back navigation, preset choice, avatar editor and its dialogs, name rules, first-run carousel |

## Data

- **Mock (fixed, in the repo):** session, avatar and wearables, profile, settings, notifications, chat, friends,
  the current place, favorites and votes (in memory). Flows assert these by exact name.
  The Backpack catalog (`src/core/mock/avatarApi.ts`) has several items per slot so selection can be tested. Mask has
  none on purpose, to assert the empty state; `neon_jacket`, `crystal_tiara` and `laser_visor` are collectible, so the
  Collectibles filter has results on wearables. No emote is collectible: base emotes never are, so on emotes that filter
  shows the empty state.
- **Live public services:** the entry's preset avatars, Featured, Popular, Events, the place lists and search results.
  They change daily, so flows check structure (a rail has content under its title), never a place or event name. The
  flows still need the rails to have content and `05-search` needs a result that contains "plaza".
- **Emote thumbnails** are also requested from the Catalyst, with a fallback to drawn silhouettes when it fails. The
  emote list and the wearables never come from the Catalyst in this build, and no flow asserts on an image.

If a file under `src/core/mock` or `src/menu/mockData.ts` changes, the flows that assert its values change with it.

## Writing a mock flow

- Name the file `NN-name.yaml`; the number is the run order and the prefix `cargo run -- maestro --no-godot NN` selects.
- Start with `subflows/ensure-home.yaml` when the flow needs the Discover home, or with `clearState` and `launchApp`
  otherwise, so the flow does not depend on what ran before it.
- Check live data by structure (`text: ".+"` with `below` / `above`); check mock data by name.
- Text matching ignores case; use labels that only the screen under test has.
- For anything the app keeps between steps, tap only when not selected, then assert it is selected.
  `subflows/select.yaml` does exactly that: `runFlow` it with `env: ITEM: "<label>"`. The entry's avatar comes from a
  preset of a live service, so a flow cannot assume what is worn when it starts.
- Elements that are off screen are not in the hierarchy: bring them in with a `swipe` `from:` a visible element (the
  Extras slots after Glasses, the emote slots 7 to 10) before asserting or tapping them.
- When a label repeats on screen, narrow the match with `above` / `below` (an emote name appears in the chip over the
  slots and in its grid tile).
- Prefer a fixed `swipe` over `scrollUntilVisible` on the Discover home (see Known limits).

## Known limits

- The first-run carousel shows only when the live list has two or more places; with one, the app goes straight into
  the world and `16-entry-guest` checks the tutorial card instead.
- The preset avatar cards have no accessibility label, so `16-entry-guest` taps them by point.
- The only deep link the mock acts on is the sign-in return (`02-sign-in`). Preview, `jump`, place and event links
  need a wider mock or a build with the engine, so no flow covers them.
- Android only: the flows use the system Back button and were written against Android.
- Profile and Backpack opened from the world drawer crash this build
  ([#3265](https://github.com/decentraland/godot-explorer/issues/3265)). From the bottom tabs both pages work, so no
  flow here opens them from the drawer.
- The Backpack landscape layout is not covered. Menus are portrait-locked (`src/platform/orientation.ts`), so rotating
  the device does not change the layout, and the only route to landscape is the world drawer, which crashes (above).
- `Report Bug` (Settings > Help & Support) and `ADD EMAIL` (Settings > Account) do nothing
  ([#3266](https://github.com/decentraland/godot-explorer/issues/3266)). No flow covers them.
- The friend sheet has no close button: its `Close` element is the dimmed scrim over the whole screen, so the flow taps
  the area above the sheet by point.
- The tutorial steps ask for gestures such as a pinch, which Maestro cannot send, so only the first step is checked.
- Maestro drives the Discover home slowly: 6 to 26 s per swipe or tap on a Galaxy A54, against about 1 s on a category
  screen. `scrollUntilVisible` ran to its timeout there with the target on screen, so the flows use fixed swipes.
- After returning from a category the home keeps a different scroll position, so swipes by coordinates are unreliable;
  use `swipe` with `from:` an element.
- `EXPLORE MORE` in the world drawer opens a different page from the Discover home; flows that need the home leave the
  world with Back and `LEAVE`.
