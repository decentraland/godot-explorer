# UI parity pages (Figma vs app)

One artifact per area, the same link every round. Procedure and rules: the `ui-parity-report` skill
(`.claude/skills/ui-parity-report/SKILL.md`). **Look an area up here before creating anything**, and add or
update its row in the same PR that changes the screens.

Artifacts open with a work email (`@decentraland.org`, `@dclregenesislabs.xyz`); the link is
`https://artifacts.dclregenesislabs.xyz/<id>`.

| Area | Figma (file · frames) | Previews (gallery source) | Page | Last round | PR / issue |
|---|---|---|---|---|---|
| Settings                     | `l6t9Qs4ZueQdFhE6Gcp6hZ` · 220–258, 327–342 (access pending)                                                           | `settings-portrait`, `settings-revamp` | [Settings vs Figma](https://artifacts.dclregenesislabs.xyz/a8a7af7e-6426-477f-b1e5-c37412350c8a) (v1: main vs branch only) · `docs/ui-parity/settings/report.json`                       | 2026-12-17                                                                                                       | #3326                                     |
| Discover (portrait) | `DCl-RL-Discover` (`Tz8ekjVNmv2OpkmfZb8KwU`), HI-FI | `discover` | [Discover vs Figma](https://artifacts.dclregenesislabs.xyz/7beb71f3-4949-4d1f-855e-8d41f8dd5e81) (v48; v45 was `Discover contra Figma`) · `docs/ui-parity/discover-portrait/report.json` | 2026-12-17 (16 frames re-captured at `811703c`: search, cards, place, event and friend sheets, NavBar at 180 px) | #3479, #3582 |
| Discover (in-game landscape) | `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), `1686:6962`; the same frames are in `DCl-RL-Discover` `125:2915` | `menu` | [Discover landscape vs Figma](https://artifacts.dclregenesislabs.xyz/51461536-c1c2-4d55-949a-915e8532c059) (v3) · `docs/ui-parity/discover-landscape/report.json` | 2026-12-21 (rail ends in Exit, no zero stats) | #3542, #3561 · issues #3324, #3552, #3558 |
| Focus Mode | `Focus-Mode---Strems` (`Rnw44k2sO4UW3mreQmM35l`), HiFi `99:624` | `extra/focus-mode` (`rn/src/hud/gallery.tsx`) | [Focus Mode vs Figma](https://artifacts.dclregenesislabs.xyz/0483f3a0-ff6c-40ed-8fbe-00635b269167) (v5) · `docs/ui-parity/focus-mode/report.json` | 2026-12-22 (round 3: the #3593 chat with Input/Chat + SEND, 7 frames re-captured at `d4a5eb623`) | #3441, #3595 |
| Report a Problem (Settings + in-game menu) | `ReportBug` (`I1mOjAZJ8rCL2kZZFv3DXA`), `128:3860` | `menu` (`rn/src/menu/bugReportGallery.tsx`) | [Report a Problem vs Figma](https://artifacts.dclregenesislabs.xyz/a4f2db3f-ae13-48e2-b4f0-24aebc90b979) (v10) · `docs/ui-parity/report-problem/report.json` | 2026-12-23 (round 6: one `+` tile and up to 3 screenshots in a scrolling row per the ATLAS states `43:3943`/`43:4648`/`43:4755`; 18 previews, 5 with node diff; ATLAS frames measured, no node dump) | #3584 · issue #3506 |
| Social (in-game landscape) | `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), page "HI-FI - MENU -Social" `1787:9264` (11 frames, Ready for dev: `1787:9328`, `1787:9354`, `1787:9384`, `1787:9414`, `1787:9444`, `1787:9477`, `1787:9505`, `1787:9528`, `1787:9551`, `1787:9577`, `1787:9602`) | `menu` | [Social landscape vs Figma](https://artifacts.dclregenesislabs.xyz/d196b54a-e915-437b-9634-0330d54fdbd4) (v10) · `docs/ui-parity/social-landscape/report.json` | 2026-12-23 | #3580 · issue #3557 |
| Chat (landscape and vertical) | `DCL-RL-ChatPortrait` (`a2U7k7484MNHxGvsPUV6XQ`), HiFi - New `472:1451` and the six `Chat-Vertical-*` frames | `hud` (`extra/chat-*`, `extra/chat-vertical-*`) | [Chat vs Figma](https://artifacts.dclregenesislabs.xyz/8bc862ad-5612-47bf-bb5b-f699dcd2b370) (v7, 15 frames) · `docs/ui-parity/chat/report.json` | 2026-12-21 | #3593 · issue #3425 |
| Tooltip (design system) | `Design-System-Mobile` (`Jis8xv58qaDNy53OCGLeoh`), `Tooltip` `1163:18`; Focus Mode `Rnw44k2sO4UW3mreQmM35l`, `99:1140` | `extra/ds-tooltip` | [Tooltip (design system) vs Figma](https://artifacts.dclregenesislabs.xyz/1645ad4c-42e9-4196-acac-1761fa9841e5) (v1) · `docs/ui-parity/ds-tooltip/report.json` | 2026-12-16 | #3601 |
| Notifications (in-game landscape) | `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), page `1787:11339` (`1787:11384`, `1787:11400`, `1787:11416`, `1787:11432`) | `menu`, `hud` | [Notifications landscape vs Figma](https://artifacts.dclregenesislabs.xyz/1ffa8bdd-91da-424e-8b74-5b5e0e310a8e) (v5) · `docs/ui-parity/notifications-landscape/report.json` | 2026-12-21 (rail ends in Exit) | #3579 · issue #3556 |
| Exit and Leave scene (in-game landscape) | `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), page «HI-FI - MENU»: `1765:13404`, `1767:20808`, modal `1767:20883` (no dev status) | `extra/menu-exit-rail__1765-13404`, `extra/menu-exit-leave__1767-20808` | [Exit and Leave scene vs Figma](https://artifacts.dclregenesislabs.xyz/08b557d2-74ea-4160-926e-380c0a289c1d) (v1) · `docs/ui-parity/world-menu-exit/report.json` | 2026-12-21 | #3579 |
| Guest Add Email | `DCl-RL-Discover` (`Tz8ekjVNmv2OpkmfZb8KwU`), HI-FI, section Guest user `2471:25318` | `addEmail` | [Guest Add Email vs Figma](https://artifacts.dclregenesislabs.xyz/ddf7f7fe-fa6f-443b-b3e4-b233cba208ae) (v6) · `docs/ui-parity/guest-add-email/report.json` | 2026-12-21 | issue #3500 |
| Loading screen | `DCL-RL-LoadingScreen` (`mhmvDVAQ2ZaJbfLuJW1VM4`), HiFi `1:60`: `13:11729`, `267:4059`, `267:4101`, `291:401`, `291:444` | `loading` (`rn/src/hud/gallery.tsx`) | [Loading screen vs Figma](https://artifacts.dclregenesislabs.xyz/c44370d0-b257-489f-ac56-2557e521a8b9) (v5) · `docs/ui-parity/loading-screen/report.json` | 2026-12-23 (5 frames, one- and two-line titles, captured at `091e4046b`) | #3583 · issue #3447 |

## Found on the host, not yet reconciled

Comparison-type pages that exist under other names. Their tooling and owner were **not verified**; whoever owns
one should move its row up (or retire it) and fill the columns.

| Page | Link | Version |
|---|---|---|
| Figma → RN Review: HUD buttons, Profile and Chat | [2e0d07a6…](https://artifacts.dclregenesislabs.xyz/2e0d07a6-7ea8-492c-bcc7-c89739c9e805) | v10 |
| Backpack header vs Figma (#3502) | [6f8f4097…](https://artifacts.dclregenesislabs.xyz/6f8f4097-34c1-4ddb-9a60-714e1ead120d) | v1 |
| Backpack: Figma Polish Pass (post-#3341) | [3de827ab…](https://artifacts.dclregenesislabs.xyz/3de827ab-8369-43a4-8bf3-4e5abff9e1d9) | v2 |
| PR #3341 — Backpack redesign: designer feedback, fixed | [29392767…](https://artifacts.dclregenesislabs.xyz/29392767-67aa-4f13-a740-2270f1eb66a9) | v3 |
