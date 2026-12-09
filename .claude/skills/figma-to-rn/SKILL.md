---
name: figma-to-rn
description: Use when building or fixing a React Native screen or component in `rn/src` from a Figma design, or when a screen "doesn't look like the Figma". Encodes the Figma→RN workflow for this repo - unit conversion (px/2 via `u()`), mapping Figma output onto `rn/packages/ui-native/src` tokens and components instead of inline values, auto-layout→flexbox, hero/background assets, safe areas, and the side-by-side screenshot check that must pass before the work is done. Trigger on a figma.com URL, "implement/port/match this design", "differs from Figma", entry flow, FTUE, modal or screen polish. Ends by publishing the Figma-vs-RN comparison page as a DCL artifact.
---

# Figma → React Native

Companion to the `figma:figma-design-to-code` skill (load it before `get_design_context`). This one adds what is specific to `rn/`.

## Why screens drift (read once)

The entry flow shipped looking nothing like `Mobile-Entry-Flow` because it was ported from the old Godot lobby, not from Figma, and values were typed by hand. Typical drift:

1. **Wrong source of truth.** Never port from the Godot/GDScript screen or from main's behavior for *visuals*. Figma is the visual source; the old UI is only a behavior reference.
2. **Frames are old versions.** Boards (e.g. the `HIFI` page) hold many copies of a screen name (`ACCOUNT_HOME` ×6, `DCL_SPLASH` ×8). Pick the latest by asking the user, or by the highest node id / lowest-risk frame, and confirm it with a screenshot. Do not mix elements from several versions.
3. **Missing assets.** Hero photos, gradients with blend modes, provider logos and icons are not "decoration": without them the screen reads as a different design.
4. **Approximated components.** A Figma "Buttons" instance has its own radius, height, weight and case. Using `PrimaryButton` without checking those makes every button off.
5. **Copy and structure.** Labels, order of actions and legal line come from Figma, not from existing i18n keys. If the Figma text differs from the i18n catalogue, change the key (see the `i18n` skill), do not keep the old string.

6. **Inherited screens are unaudited.** Screens that already had code (the first port, the old Godot lobby) were never
   compared with the current Figma. Audit them like new ones, flow by flow, state by state, on the device renderer
   (Android native), not only in the web gallery. The full protocol, scripts and pitfalls are in
   `rn/.claude/skills/figma-to-rn/SKILL.md` §8: read it before declaring any flow done.

## Units

Figma frames are **720×1600 px = 360×800 dp at 2x**. In code, write the Figma px **divided by 2** inside `u()` (`rn/packages/ui-native/src/scale.ts`), which scales so the 360×800 frame fits the phone: `min(min(w,h)/360, max(w,h)/800)`. Reviews compare Figma and device aligned by height, so verify that way (see `rn/.claude/skills/figma-to-rn/`, the detailed playbook with `scripts/text_rows.sh`).

| Figma px | code |
|---|---|
| 96 high button | `u(48)` |
| 30 px label | `u(15)` |
| 72 px title | `u(36)` |
| 64 px side padding | `u(32)` |
| 16 px radius | `u(8)` |

Never put raw Figma px in `u()`, and never use unscaled numbers for layout sizes. Hairlines (1–2px) may stay unscaled.

## Workflow

1. `create_session` with the fileKey, then `get_design_context` (`skillNames: "figma-design-to-code"`, `clientFrameworks: "react-native"`) for **one screen frame at a time**. The whole board is far too large for `get_metadata`; use the node id of a single frame. Use `get_variable_defs` for colors and text styles.
2. Download the screenshot (`get_screenshot`) next to the generated code. It is the target.
3. **Map before writing.** For every color, font, radius and component in the Figma output, find the existing one:
   - Colors → `rn/packages/ui-native/src/tokens.ts` (`colors.ruby`, `snow`, `pearl`…). Figma variable `DCL/Ruby` = `#FF2D55` = `colors.ruby`. If a color has no token, add a token, never an inline hex.
   - Text → `AppText` variants. Figma `Btn: Inter Bold 30 uppercase` has no matching variant unless you add one. Check weight (`Bold` ≠ `semibold`), size, line height and case.
   - Buttons/inputs/pills → `rn/packages/ui-native/src/*`. Extend the component with a prop when Figma has a variant it lacks. Do not restyle at the call site.
   - Icons → `ds/Icon` and `ds/iconSvgs.ts`. Add missing SVGs there.
4. **Auto-layout → flexbox.** Figma `flex-col justify-between pt-220 pb-165 px-64` maps to a `View` with `flex: 1`, `justifyContent: 'space-between'`, `paddingTop: u(110)`… Keep the *rules* (padding, gap, alignment, fill vs hug), not absolute positions. Do not use fixed spacers (`flex: 3` / `flex: 2`) to imitate a position.
5. **Safe areas.** Figma frames are 1600 high including the status bar. Do not add `insets.top` on top of a header or padding that already reserves it; reserve once, from the frame's own numbers.
6. **Backgrounds.** Full-bleed images use `resizeMode="cover"` and are anchored the way the frame crops them (the Figma frame is wider than the screen on purpose). Gradients and `mix-blend-multiply` overlays: reproduce with a `LinearFill`/overlay, and say so if a blend mode has no RN equivalent.
7. **Assets.** Download every asset from `get_design_context` into `rn/src/assets/` (they expire in 7 days). Never ship Figma URLs.
8. **Compare.** Register the screen in the gallery (`rn/src/flow/gallery.tsx` is the pattern), capture it with `tools/ui-spec/ci_capture.sh /tmp/shots --ids <id>` (react-native-web in Chromium, 720×1600; see "Visual snapshots" in `rn/README.md`), and view it next to the Figma screenshot. List every difference (position, size, weight, color, copy, asset). Fix all of them. Do not declare done on "close enough". CI repeats the capture on every PR (`rn_visual.yml`) and sends it to the mobile board: approve the changed screens there once the new look is the intended one.
9. Check a taller (e.g. 412×915) and a shorter (e.g. 360×640) viewport: content must stay inside the safe area and the layout must follow the Figma rules, not break.

## Hard rules

- No inline hex colors, no magic font sizes: tokens and `AppText` variants.
- **Tokens, not numbers.** Every gap, padding, margin, radius and colour is a token from `ui-native/src/tokens.ts` (`space.*`, `radius.*`, `colors.*`, `alpha.*`), never `u(24)`, `gap={8}` or a hex. Figma names them: `get_design_context` writes `var(--space.xl,32px)` and `get_variable_defs` lists every variable the node uses (`space.xl` 32, `space.2xl` 48, `space/44` 44): use that token, even when its value equals the number you measured. A DS prop that takes a size takes the token (`SnapCarousel gap={space.md}`), not a dp number. Only a Figma value with no variable (e.g. 12.5) stays a literal `u()`, and it gets a note.
- No new component for one screen when a `ds/` one can take a prop (`REVIEW.md` §9: non-abstracted repo).
- Behavior stays as it is (flow machine, auth calls). A design port changes presentation unless the user asks otherwise; if Figma shows a different flow (e.g. one provider list vs. create/sign-in split), call it out and ask.
- Any visible string goes through i18n (`i18n` skill).
- Comments: two lines max, only for what the code cannot say. No "was previously…" notes.

## Done checklist

- [ ] Figma frame id and version named in the PR (so the next person can re-check).
- [ ] Every color/text/radius traces to a token or ds component.
- [ ] Every Figma asset is present, local, and at the right place.
- [ ] Node-by-node diff run on every frame (`rn/.claude/skills/figma-to-rn/SKILL.md` §8.6: `figma_spec.js`,
      `ci_capture.sh --dom`, `spec_diff.py`) and every line fixed or triaged; the user never has to find a gap.
- [ ] Side-by-side screenshot reviewed; differences listed and fixed or explicitly accepted.
- [ ] The comparison document (Comparisons / How to use / Notes for design, es/en) published as a DCL artifact (`rn/.claude/skills/figma-to-rn/SKILL.md` §8.5,
      `scripts/compare_page.py` + the `dcl-artifacts` skill), its link in the reply and in the PR body.
- [ ] Tested on a tall and a short viewport.
- [ ] Opened once on a phone with the full app (`test-the-app` skill): the emulator and web runs use the mock and
      `GodotPlaceholder`, which hide the engine surface, real data and load times.
