---
name: ui-parity-report
description: Use whenever a UI change has to be compared with its Figma and the result shared with the team — "contra Figma", "marcar las diferencias en rojo", "comparison document", "UI parity", "Figma vs app artifact", "publish the comparison" — and at the start and end of any Figma → RN PR. Builds and updates the team's single Figma-vs-app comparison page (one DCL artifact per area, the same link every round, listed in `docs/ui-parity/README.md`) from the repo's own tools, with no hand-copied data.
---

# UI parity report

The page every UI change ends with: per screen, Figma | app | an overlay with red where they differ, the
differences in words, what design has to decide. It is built by `compare_page.py` and published as a DCL
artifact. This skill is the **procedure and the rules that keep it one line**: it does not replace
`figma-to-rn` (how to build the screen), it is what you do to prove and share the result.

## The rules that keep it one line

1. **One artifact per area, one link forever.** An area is a screen family (Discover portrait, Discover
   landscape, Backpack…). A new round pushes a **new version to the same link** (`push --id`); it never
   creates a second artifact for the same area.
2. **Look in the registry first.** `docs/ui-parity/README.md` lists each area with its Figma frames, gallery
   source, artifact link, last round and PR. Found: reuse its link. Not found: create the artifact and add the
   row **in the same PR**.
3. **One name:** `<Area> vs Figma`. The page itself has an es/en switch, so there is no "contra"/"vs" variant.
4. **What a person decided is in the repo; what a script wrote is not.** Commit
   `docs/ui-parity/<area>/report.json`: frame names, groups, notes, fixes, notes for design, triage rules. The Figma
   PNGs, the captures, `figma_spec.json` and `diff.json` are rebuilt by steps 2–5 in the work folder and never
   committed (megabytes of images per round; a stored spec goes stale when the Figma changes). A round is rebuilt
   by re-running the pipeline with its `report.json`, not from `report.json` alone: without `--diff` every screen
   is a card and the triage rules do nothing.
5. **No parallel markdown log.** Decisions for design go in the page's "Notes for design" tab. A short note in
   the PR body is fine; a second copy in `docs/` is not.
6. **English in the repo**, both languages in the page: every `report.json` text is `{"es": …, "en": …}`.
7. **Never hand-copy Figma data.** Anything read from Figma is written to disk by a script or by the tool's
   own saved output, then parsed. A transcription by hand (or by a subagent) has already dropped and copied
   frames once. Count the frames in the file you built against the list you asked for.
8. **Never approve the visual snapshots yourself.** That gate is the owner's, in the mobile board.

## When to publish

- **Start of the work:** find the area in the registry; read its last round, its open decisions and its notes
  for design.
- **While iterating:** keep the page built locally and current; do not publish each tweak.
- **When the PR is ready for review:** publish (first round) or push the new version, put the link in the PR
  body, update the registry row. Later rounds push again when the PR changes materially or someone asks.

## Pipeline

All paths are from the repo root. `$W` is the round's work folder, outside the repo (`W=/tmp/ui-parity/<area>`):
everything the steps write goes there. Pillow is needed (`python3 -m venv /tmp/ui-venv && /tmp/ui-venv/bin/pip
install Pillow`; use that python for the scripts below).

1. **Register the previews.** One gallery preview per Figma frame, its id ending in `__<node id with ->`
   (`menu__discover__367-5030`), in the area's `gallery.tsx`. A frame with no manifest entry uses an
   `extra/…` id and carries its node in the title. Regenerate the index with
   `cd rn && GALLERY_WRITE_IDS=1 npx jest __tests__/gallery-coverage.test.ts`; without it the capture
   does not see the new ids. **Open every preview next to its frame and confirm it draws that frame's state**:
   crossed, mis-named or empty previews are the commonest finding.
2. **Get the Figma frames.** For ids in `docs/rn-ui-spec/manifest.json`:
   `python3 tools/ui-spec/fetch_rest.py --source <source>` (needs `FIGMA_TOKEN`, `file_content:read`) writes
   `docs/rn-ui-spec/shots/<source>/<gallery id>.png` (ignored by git); copy each to `$W/figma/<node with ->.png`.
   Anything else: Figma MCP `get_screenshot` with `maxDimension` = the frame's height, saved as
   `$W/figma/<node with ->.png`.
3. **Dump the node spec** (optional but it is what finds the 2 px misses): run
   `rn/.claude/skills/figma-to-rn/scripts/figma_spec.js` with `use_figma` (read-only) over the frame ids, a few
   frames per call (the tool returns at most 48 KB), and write the merged object to `$W/figma_spec.json`
   (`{frame id: {w, h, nodes}}`) from the saved tool output. Needs the Figma MCP, so today only a Claude
   session can do it; there is no REST equivalent yet.
4. **Capture the app:** `CHANNEL=chrome tools/ui-spec/ci_capture.sh $W/rn --ids a,b --dom`. The viewport is
   800×360 dp (landscape) or 360×800 (portrait) at 2x, so **a capture pixel is a Figma frame pixel**. The
   Pillow "optimize" step failing at the end is harmless when the PNGs are written.
5. **Diff node by node:** `python3 -I rn/.claude/skills/figma-to-rn/scripts/spec_diff.py --figma
   $W/figma_spec.json --rn $W/rn --tol 2 --json $W/diff.json`. If `--ids` prints nothing, run without it.
6. **Triage the node diff before the page.** Read every line of `diff.json` and classify it in `report.json`'s
   `triage` rules: a real difference (fix it, re-run), `accepted` (stays visible with its reason: a decision for
   design, a measured sub-pixel offset), or `sample` (hidden behind the page's "show sample-data differences" box:
   sample text or counts, the HUD or world the frame carries, a node the app draws as one SVG, a box clipped by its
   container, a frame whose preview shows another state). Open a crop of both images for any line you cannot
   explain; a rule needs a reason you checked, never "probably". A rule with no `screen` holds on every frame and
   the first match wins, so scope each rule to the frames you checked it on.
7. **Build the page:** `python3 rn/.claude/skills/figma-to-rn/scripts/compare_page.py --figma $W/figma
   --rn $W/rn --out $W/page --report docs/ui-parity/<area>/report.json --diff $W/diff.json`. It names any triage
   rule it had to skip and ends with the number of untriaged lines: publish only with no rule skipped and 0
   untriaged.
8. **Publish and register:** first time `npx -y @dcl-regenesislabs/artifacts push $W/page --name "<Area> vs
   Figma"`; later `push $W/page --id <link from the registry>`. If it says `not signed in`, stop: the person
   runs `npx -y @dcl-regenesislabs/artifacts login`. Update the registry row and the PR body. Never turn on the
   public link; that is a switch on the page, for its owner.

## Measuring: what the page must not get wrong

- **Say where it was checked** (web capture, which device) and what the capture cannot show: keyboard, safe
  areas, OS sheets, and anything over the engine surface (a **blur of the world cannot be drawn by React
  Native**; log it, do not chase it).
- **Boxes first, ink second.** The DOM boxes give the layout. Text ink in the web capture can sit 1–3 px
  off Figma's because the glyph falls differently inside its line; that is not a layout error. Measure it
  (bands of light pixels per row, both images) before calling anything a bug, and confirm on a device before
  tuning it. **Never explain a delta with a cause you did not measure** (a wrong "scale" explanation went into
  a PR once; the viewport was exact).
- **Sample data is not a difference:** longer names, counts, image content. Compare structure and geometry.
- **Frames repeat across files.** Before redoing a comparison, pixel-diff the new frames against the ones you
  already compared (`ImageChops.difference`): a "new" page was pixel-identical to the old one.
- **A component instance has two sources.** When a frame uses a design-system component, check the design-system
  file too; when both agree (a 36 px close in both), the code is what is wrong, not the frame.
- **Figma inconsistencies** (a 40 px frame in one section, 34 in the next; a white icon in one frame, lavender in
  the next) go to "Notes for design" with the choice you made, not silently fixed.
- **Every accepted difference has a reason and an owner** in the page ("accepted, design", "accepted, not visible
  on devices"). "Close enough" is not a reason.

## Contract with the capturer (what makes the page reusable)

`compare_page.py` and `spec_diff.py` know nothing about React Native or this repo. They read three folders:

- `--figma <dir>`: `<node id with ->.png`, one per frame, as `get_screenshot` returns it.
- `--rn <dir>` (any app, web or native): `<gallery id>.png` and, for the node diff, `<gallery id>.json` with every
  visible text, icon, image and painted box in frame px. A gallery id ends in `__<node id with ->`, which pairs it with
  its frame.
- `figma_spec.json`: `{frame id: {w, h, nodes}}`, written by `figma_spec.js`.

In this repo `tools/ui-spec/ci_capture.sh --dom` (react-native-web gallery) produces them. Any other app only has to
write the same files; nothing else in the pipeline changes.

## `report.json`

Schema in the docstring of `compare_page.py`: `title`, `lede`, `meta`, `sections` (`"tab": "how"` and
`"design"`), `fixes` (`sev`: `bug|visible|small|gallery|designer`), `groups` (one per view, in order),
`screens` (per gallery id: `group`, `name` = Figma frame name, `state`: `same|other|os|na`, `note`), `skip`. A
frame the board repeats is one fold that lists the other node ids. Write:

- **how:** how to read the page; what was done this round; what the comparison cannot see.
- **design:** what design has to decide or fix in the file (say "design", not a person).
- **per screen:** the measured deltas and the state the preview draws if it is not the frame's.

## Checklist

- [ ] The registry row exists or was added; the link is the one in the registry.
- [ ] Every frame of the flow is covered, each state, and every preview draws its frame's state.
- [ ] `spec_diff` run on every frame; each line fixed or in the page with a reason.
- [ ] Checked on a device (say which) for anything the web capture cannot show.
- [ ] `report.json` committed, and nothing from `$W`; the page was built from it with `--diff`, no rule skipped,
      0 untriaged.
- [ ] Link in the PR body; the PR does not approve its own snapshots.

## Known gaps

- Step 3 needs the Figma MCP; a REST version would let anyone without Claude run the whole pipeline.
- The artifacts that already exist on the host with other names are listed in the registry, not migrated.
- `compare_page.py` and `spec_diff.py` still live under `rn/.claude/skills/figma-to-rn/scripts`; moving them
  next to `tools/ui-spec` is the next step, and this skill would only change its paths.
