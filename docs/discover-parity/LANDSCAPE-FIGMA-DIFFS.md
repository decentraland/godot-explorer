# In-game landscape Discover: Figma vs app

Branch `feat/discover-landscape` (from `origin/main`). Figma: `HUD-Revamp` (`nxP78pUCEHj3BY0meiXipe`), Discover section (`1686:6962`). The HUD buttons and controls those frames draw belong to the in-game HUD and are not touched here.

**Status:** the in-game menu Discover panel, its three-dots menu, the place and event modals and the Respawn prompt follow the Figma except for what is listed below. Compared on the CI web capture (1600×720, one per frame) with `spec_diff.py`, by measuring the text ink, and by eye. The landscape views the designer added at the bottom of `DCl-RL-Discover` (`125:2915`) are pixel-identical to the `HUD-Revamp` ones: there is no second design. Checked on a Galaxy S25 and an iPhone 15 with the full app.

## Frames compared

| Frame | State | Preview |
|---|---|---|
| `367:5030`, `1351:15367` | Discover at the top (Featured, Events) | `menu__discover__367-5030`, `…__1351-15367` |
| `888:16872` | List scrolled to the end, header pinned | `menu__discover__888-16872` |
| `1511:6307` | Events only (no Featured) | `menu__discover-event__1511-6307` |
| `609:3721`, `893:15236`, `893:15568`, `894:17477` | Three-dots menu open | `menu__discover-menu-open__…` |
| `1625:9605` | Menu open, Reload | `extra/menu-discover-respawn` |
| `1625:9706` | "Stuck somewhere?" confirmation | `extra/menu-reload-confirmation` |
| `1351:15649` | Place modal | `menu__discover-place__1351-15649` |
| `1511:6210` | Live event modal | `menu__discover-event-live__1511-6210` |
| `1525:5237`, `1525:5303` | Event modal: Remind me / Reminder set | `menu__discover-event-reminder__…`, `…-set__…` |
| `893:14904` | Share | The system share sheet: there is no app screen. |

## What changed

- **Side rail:** now the design system's landscape `NavBar` (`BottomNav landscape`) with its six 64 px items, the selection glow, `colors.navbar` and 8 px corners. It used to be a rail of its own with 48 px icons and a loose hex. The profile item is `NavProfile`, with the own picture.
- **Header:** title 38 px Semi Bold, "by" in Lavender Light and the name in Snow (24 px), 58 px three dots. **Pinned**: the lists scroll under it (frame `888:16872`).
- **Sections:** `H4` titles in Pearl, 24 and 20 px gaps from tokens, the design system's `Cards-Discovery` cards (the ones of the portrait Discover), Explore more is an outline `Button`.
- **Tags:** `EventTimeTag` and `EventBadge` of the design system. `menu/Tags.tsx`, which repeated them with loose hex values, is gone. The card and the modal share the time tag and the badge rule (`discover/eventTags.ts`).
- **Three-dots menu:** the Figma `Icon/Menu` icons (`reload`, `Share`, `Report`, `Bug`) at 32 px. `reload` is new: Figma draws it in a 24 px component, so it lives in its own 32 box.
- **Place and event modals:** `PlaceModal` wraps the design system's `PlaceModalLandscape` (the app had its own copy). The component gained `art`, `trending` and `disabled`; its close goes from 54 to 36 px (the `Close` node in both the design-system file and the HUD file); `Button tone="reminder"` gets a Medium size (74 px).
- **Gallery:** `888` and `367` were crossed; `609` did not open the menu; `1351-15367` and the two Respawn views were added.

## Accepted or open

| # | What | Note |
|---|---|---|
| 1 | **Place modal without the player count.** | The Figma draws no tags on the place modal; the app used to show the count. The Figma was followed. |
| 2 | **Featured tag on the event card.** | It belongs to the card (one component): a featured event that is not trending shows it, in the in-game panel and in the portrait Discover. Trending wins when both, on the card and on the modal alike, live or not. The Figma frames draw Featured on the modal only. |
| 3 | **Three dots white in `367:5030`, lavender in `888:16872`.** | An inconsistency in the Figma; Snow was used (the main frame). |
| 4 | **Three-dots menu box 4 px taller** (370 vs 366). | It is the shared design-system `Menu`; its rows match. Left alone. |
| 5 | **Text 1–3 px off** on the web capture (the header title ink, the card names). | The boxes match (card top, stats row, rail and modal; viewport 800×360 dp, scale 1). The difference is where the glyph falls inside its line, which is not the same on the web as in Figma. Not visible on the devices. |
| 6 | **Section title frame.** | In Figma the Featured title frame is 40 px and the Events one 34; the app uses 40 for both, so Events sits a few px lower than in the frame. |
| 7 | **Bug report and Report content** in portrait. | Out of scope (landscape only). The content form is a web page. |
| 8 | **Discover music.** | Separate: the engine has a `MusicPlayer` but nothing plays the lobby track in 2.x. |
| 9 | **Background blur of the rail** (`NavBar/Landscape`, blur 16). | Not possible: behind the rail is the world, a native Godot surface, and React Native only blurs its own content. The Figma fill is used, `#1A0925` at 90 %. |
