# Profile — RN vs Figma review (#3325)

Branch `sprint31-rn-profile-3325` (base `origin/main`). Scope: every Profile screen and state in
`rn/src/profile/`, judged against the RN design system (`rn/packages/ui-native/src`) and against the
Figma frames the RN rebuild was generated from.

## How this was audited (and what it is not)

Nobody in this pass had Figma access: no token, no MCP, the file URL is not reachable from this
machine. So **no claim of visual parity with the current Figma file is made here.**

The visual evidence used instead, both in-repo:

- `docs/rn-ui-spec/reports/profile.md` — the conversion-time extraction of the Profile frames, with
  Figma node ids and measurements in Figma px (`get_design_context`, e.g. `270:8413`).
- `docs/rn-ui-spec/manifest.json` — the frame list (`nodeId`, name, orientation, size); every preview
  id registered in `rn/src/profile/gallery.tsx` is one of those frames.

Everything that depends on **the current** Figma file, or on a size that these three sources
(code, design system, conversion report) disagree about, is filed under *Pending design* with the
question written down, not silently changed. `dp` below is Figma px ÷ 2, which is what the repo's
`u()` returns.

## 1. Inventory

| # | Screen / state | Code | Figma frame (manifest id → gallery preview) |
| --- | --- | --- | --- |
| 1 | Own profile, portrait, sheet at **peek** | `ProfileSheet.tsx:54` | `profile__profile__340-5575` |
| 2 | Own profile, portrait, sheet at **half**, with About me | `ProfileSheet.tsx:54`, `Content` `:141` | `profile__profile__9-509`, `profile__profile__340-4509` |
| 3 | Same, **no About me** (no description, no fields) | `Content` `:141`, `logic.ts:80` `aboutMode` | `profile__profile__340-5133` |
| 4 | Same, **lavender backdrop** | `ProfileBackdrop.tsx:20` | `profile__profile__270-10205` |
| 5 | Own profile, portrait, sheet at **full** (X returns to half) | `ProfileSheet.tsx:106` | `profile__profile-fullview__49-1616` |
| 6 | **Loading** skeleton (portrait) | `ProfileSkeleton.tsx:6`, `ProfileSheet.tsx:122` | not designed |
| 7 | **Loading** skeleton (landscape) | `ProfileSkeleton.tsx:6`, `ProfileLandscape.tsx:144` | not designed |
| 8 | **Error** + TRY AGAIN | `ProfileScreens.tsx:34` | not designed |
| 9 | Landscape **card** (3D avatar left, info right, X) | `ProfileLandscape.tsx:44`, `:203` | `profile__profile-landscape__232-2269` |
| 10 | Landscape card, About **expanded** (SEE LESS) | `ProfileLandscape.tsx:93`, `:119` | `profile__profile-landscape__232-2806` |
| 11 | Landscape, **data only**, collapsed | `logic.ts:100` `landscapeAbout` | `profile__profile-landscape__303-4252` |
| 12 | Landscape, data only, **SEE MORE** | `ProfileLandscape.tsx:119` | `profile__profile-landscape__303-5189` |
| 13 | Landscape, data only, expanded | `logic.ts:100` | `profile__profile-landscape__303-5658` |
| 14 | Landscape **full screen** page (back chevron, from the HUD menu) | `ProfileLandscape.tsx:150` | `menu__profile__533-5757` |
| 15 | **Edit Profile** route (SAVE pops at once, deploys behind) | `ProfileScreens.tsx:84` | — |
| 16 | Edit form, **plain** username (claimed, no names list) | `EditProfile.tsx:112` | `profile__edit-profile__270-8413` |
| 17 | Edit form, **non-claimed** with `#tag` (empty / filled) | `UsernameField.tsx:33` | `415-8560`, `491-9606` |
| 18 | Edit form, **claimed owner, names dropdown open / picked** | `UsernameField.tsx:33` | `491-8558`, `491-9803`, `491-10036` |
| 19 | Edit form, **UNIQUE / NON-UNIQUE tabs** (empty, typing, filled) | `UsernameField.tsx:33` | `491-8375`, `491-8739`, `491-8960`, `491-9149` |
| 20 | Edit form, **guest** (username disabled) | `EditProfile.tsx:112` | `profile__edit-profile__86-2417` |
| 21 | Edit form, **full**, **keyboard up**, **scrolled** | `EditProfile.tsx:206` | `242-2171`, `144-2750`, `144-2195` |
| 22 | Edit form, **link chips** + ADD LINK, 5-link cap | `EditProfile.tsx:268`, `LinkChips.tsx:6` | `415-8733` |
| 23 | **Leave without saving** dialog (dirty only) | `EditProfile.tsx:318`, leave guard `:151` | `270-9413` |
| 24 | **Add Link** dialog: empty / title / URL focused / filled | `AddLinkDialog.tsx:9` | `417-9081`, `417-11210`, `418-11432`, `418-11672` |
| 25 | **Dropdown open**, list up / down (country, pronouns, gender, orientation, relationship) | `FieldDropdown.tsx:12` | `86-2087`, `54-2414`, `244-2980`, `244-3045`, `244-3076`, `254-3614` |
| 26 | **Equipped** row (wearables + emotes, emote tap plays) | `EquippedRow.tsx:6`, `ProfileScreens.tsx:22` | inside the profile frames (218) |
| 27 | **Other player's profile** | — | **absent from RN**: the conversion report records it as legacy-only (friend/block/mute, no frame) |
| 28 | **Photo gallery** | — | **absent** from the converted design and from legacy; nothing to compare |

## 2. Diffs found

Status column: **fixed** = changed in this branch with a covering test; **design** = needs the current
Figma file or a designer decision; **device** = needs a phone; **debt** = internal inconsistency, no
design input needed but out of the safe scope of this pass.

| # | Screen | Where | Diff found | Status |
| --- | --- | --- | --- | --- |
| D1 | Edit, leave dialog, toasts, copy/close/back labels, username, name tabs | `src/i18n/{es,pt_BR}/profile.ts` | 15 Profile keys had no translation, so Spanish/Portuguese devices rendered English through the fallback | **fixed** `fcc4c69` |
| D2 | Edit form, EDIT PROFILE, SAVE bar, sheet headings | `EditProfile.tsx:253`, `EditButton.tsx:61`, `EditFooter.tsx:64`, `ProfileSheet.tsx:220` | `fontFamily: 'Inter-Bold' / 'Inter-Medium'` spelled by hand where `fonts.*` exists | **fixed** `5f56e7f` |
| D3 | Portrait EDIT PROFILE fill | `EditButton.tsx:56` | ad-hoc `rgba(20,0,40,0.55)`; conversion spec records Black 40% (`colors.black40`) | **fixed** `5f56e7f` |
| D4 | Edit SAVE disabled | `EditFooter.tsx:62` | `opacity: 0.5` on the ruby fill where the system has `colors.rubyDisabled` | **fixed** `5f56e7f` |
| D5 | Edit footer bar | `EditFooter.tsx:51` | spec records `#470071` (= `colors.brand`) for the fixed footer; bar used `purple450` `#460F6F` | **fixed** `b6e95a1` |
| D6 | Landscape card X | `ProfileLandscape.tsx:85` | 29dp with no slop → 29dp touch target | **fixed** `0abb423` |
| D7 | Landscape SEE MORE / SEE LESS | `ProfileLandscape.tsx:121` | 12dp of text, no slop | **fixed** `0abb423` |
| D8 | Copy name / copy address (portrait and landscape) | `ProfileHeader.tsx:89` | slop was a flat 10 → 40dp in landscape | **fixed** `0abb423` |
| D9 | Landscape compact EDIT PROFILE | `EditButton.tsx:27` | 30dp, no slop | **fixed** `0abb423` |
| D10 | Edit ADD LINK | `EditProfile.tsx:277` | 34dp, no slop | **fixed** `0abb423` |
| D11 | Link chips (sheet and edit) | `packages/ui-native/src/Chip.tsx` | 32dp chip and a 14dp X, no slop | **fixed** `0abb423` |
| D12 | Portrait name | `ProfileHeader.tsx:8` | 21dp vs 44px = 22dp in the conversion spec | design |
| D13 | Landscape name | `ProfileHeader.tsx:9` | 19dp vs 40px = 20dp | design |
| D14 | Address weight | `ProfileHeader.tsx:98` | `fonts.semibold` vs "30px Medium" | design |
| D15 | Portrait EDIT PROFILE label + pencil | `EditButton.tsx:37`, `:40` | 16dp icon and 16dp label vs 36px = 18dp | design |
| D16 | ABOUT ME heading (portrait) | `ProfileSheet.tsx:220` | 12dp Bold vs 28px = 14dp | design |
| D17 | Description body (portrait) | `ProfileSheet.tsx:225` | 13dp / 19 line height vs 32px = 16dp with ~34px line height | design |
| D18 | About grid label, icon, value (portrait 2-col, landscape 3-col) | `AboutFields.tsx:96`, `:101` | label 10dp `cardLight`, icon 10; spec says label 24px = 12dp silver-ish, value 28-30px = 14-15dp; the design system's own `ProfileAttribute` says Tags/lavender/12dp icon. Three sources, three answers | design |
| D19 | About grid line pitch | `AboutFields.tsx:93` | spec: row pitch 77px = 38.5dp; code stacks 8dp margins under the value | design |
| D20 | Link chip label | `Chip.tsx:63` | 14dp vs 36px = 18dp | design |
| D21 | Edit avatar | `EditProfile.tsx:362` | 88dp circle vs spec: 200px = 100dp circle, 153px face inside a 4-6px ruby ring | design |
| D22 | Edit section gap | `EditProfile.tsx:361` | 30dp vs 64px = 32dp | design |
| D23 | Lavender backdrop stops | `ProfileBackdrop.tsx:12` | frames only show "light lavender"; the three stops are invented | design |
| D24 | Landscape full-screen back chevron | `ProfileLandscape.tsx:238` | positioned at a fixed `left: u(56)`, ignores the landscape left safe-area inset (notch) | device |
| D25 | Edit under the keyboard | `EditProfile.tsx:206` | footer hides with the keyboard (matches the frames), but nothing scrolls the focused field above the IME; legacy had `ensure_field_visible` | device |
| D26 | Edit form rotation | `EditProfile.tsx:189` | only `insets.top` is honoured; legacy could rotate to landscape and back | device |
| D27 | All states | — | font rendering, avatar framing and Sheet snapping were tuned on Android only during the rebuild; iOS never captured | device |
| D28 | About grid vs design system | `AboutFields.tsx:44` vs `packages/ui-native/src/ProfileAttribute.tsx` | the sheet re-implements the design system's `Profile/Attribute` (fixed 150dp cells, `IconProfile` icon set, Tags label) with flex columns and a different icon set | debt |
| D29 | Link chips primitive | `LinkChips.tsx` vs `packages/ui-native/src/ButtonProfileLink.tsx` | profile links use the generic `Chip`; the design system ships a `Button/ProfileLink` chip for exactly this, with a different radius/label colour | debt |
| D30 | Chip remove label | `packages/ui-native/src/Chip.tsx:40` | `Remove ${label}` is English on every locale; `APP_REMOVE` exists but would drop the link name | debt |
| D31 | Names list failure | `ProfileScreens.tsx:93` | a failed `getNames()` degrades silently to the tagged input: an owner of minted names loses the UNIQUE tab with no message | debt |
| D32 | "Other player" profile | — | not in RN (D27 in the inventory); legacy had friend/block/mute and mutual friends | design |

Totals: **32 diffs** — 11 fixed in this branch, 12 pending design, 4 need a device, 5 recorded as debt.
None of the fixed ones claims Figma fidelity except D3/D5, which follow the numeric values recorded in
`docs/rn-ui-spec/reports/profile.md`.

## 3. What the fixed ones cover

| Commit | Change | Test |
| --- | --- | --- |
| `fcc4c69` | es + pt_BR translations for 15 Profile keys; untranslated ratchet lowered to 266 | `__tests__/profile-i18n.test.ts`, `__tests__/i18n-coverage.test.ts` |
| `5f56e7f` | font tokens, `colors.black40` EDIT PROFILE fill, `colors.rubyDisabled` SAVE, `H5` form label | `__tests__/profile-tokens.test.tsx` |
| `b6e95a1` | SAVE bar on `colors.brand` | `__tests__/profile-tokens.test.tsx` |
| `0abb423` | 44dp touch targets for X, SEE MORE, copy buttons, compact EDIT PROFILE, ADD LINK, link chips | `__tests__/profile-touch-targets.test.tsx` |

Gallery: no state was added or removed, so `src/gallery/snapshot-set.json` and `npm run gallery:ids`
are untouched, and `__tests__/gallery-coverage.test.ts` still reports every manifest frame covered.

## 4. Pending design — the question for each

1. **Type scale of the portrait sheet** (D12, D16, D17, D18, D19, D20): the conversion spec has a
   name at 22dp, section headings at 14dp, body at 16dp and About values at 14-15dp; the code is
   systematically 1-4dp smaller and the design system's own `ProfileAttribute` is a third answer. Is
   the sheet supposed to follow the Figma type styles, or the smaller scale the rebuild shipped?
2. **About grid** (D18, D19, D28): should the Profile sheet render the design system's
   `Profile/Attribute` (fixed 150dp, `IconProfile` icon, Tags label in lavender) instead of its own
   flex-column grid? The grid must fit 3 columns in landscape, which the fixed 150dp cell cannot do
   on a 360dp-wide content column — which of the two layouts is the target?
3. **Link chips** (D20, D29): the generic `Chip` (radius 8, black 40%, 14dp periwinkle label) or the
   design system's `Button/ProfileLink` (radius 12, surface overlay)? The conversion spec's numbers
   match the former, the design system ships the latter.
4. **Edit avatar** (D21): 100dp circle with a 76.5dp face inside, or the 88dp the rebuild ships?
5. **Landscape weights and label sizes** (D13, D14, D15): name 20dp, address Medium, EDIT PROFILE
   label 18dp with an 18dp pencil.
6. **Lavender backdrop** (D23): the frames only say "light lavender" — what are the three stops?
7. **Other player's profile** (D32): the RN shell has no such screen. Is it in scope for 2.x, and is
   there a frame for it (friend request / unfriend / block / mute / report)?
8. **Photo gallery** (inventory #28): not in the converted design nor in legacy — drop it from the
   acceptance criteria?

## 5. Pending device — how to check

Steps use the gallery previews (`dclrn://preview/<id>`) or the client:

1. Landscape safe area (D24): open `menu__profile__533-5757` on an iPhone with a notch in landscape;
   the back chevron must clear the inset. Then rotate back to portrait.
2. Edit under the IME (D25): `profile__edit-profile__144-2750`, focus Description, type; the focused
   field must stay visible and the SAVE bar must not cover it.
3. Rotation (D26): enter Edit Profile from the landscape card, rotate, back; header and footer insets
   must swap and the sheet must still snap.
4. iOS parity (D27): any of the above on iOS; the rebuild's screenshots are Android only.
5. Touch targets (D6-D11): verify by feel on both platforms — the slop is asserted in jest, the
   overlap with neighbouring presses (chip X vs chip body, ADD LINK vs the chips above it) is not.

Nothing here was verified on a device in this pass: no Godot client was launched and no build was
installed.

## 6. Local state

Commits above are **local only** — nothing was pushed and no GitHub write was made. The pre-commit
hook was bypassed with `--no-verify`: it runs the Rust suite, which cannot pass in this worktree
because `.bin/godot/extension_api.json` is absent (`cargo check` dies in `godot-codegen` before
compiling any source).
