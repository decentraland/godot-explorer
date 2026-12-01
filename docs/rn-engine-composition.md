# RN ⇄ Godot composition

How the React Native app and the engine surface share the screen today, why every engine "hole" is a
fake composite, and what it would take to put the engine inside the React tree.

## Today

Two sibling subviews, one of them always above the other.

- `rn/ios/DclRn/GodotHost.mm:85-100` — `attachGodotView` instantiates `GDTViewController` and
  `insertSubview:godot.view belowSubview:reactView`; `layoutSubviews` stretches both to the host's
  bounds.
- `rn/ios/DclRn/GodotHost.mm:37-46` — `setGodotOnTop:` only reorders those two subviews.
- `rn/ios/DclRn/AppDelegate.swift:109-110` — the core's `avatarPreviewMode(on:)` event is what calls
  `setGodotOnTop(on)`: **in preview mode the engine sits above every React view.**
- `rn/ios/Godot/override.cfg` — `window/per_pixel_transparency/allowed=true`, so above React the
  engine window is transparent except for what it draws (the avatar).

RN decides where the avatar may appear by reporting a rectangle to the core
(`core().showAvatarPreview({x,y,width,height})` in device pixels, from `rn/src/backpack/AvatarStage.tsx`),
and the engine only draws inside it: `lib/crates/dcl_engine/src/world/backpack.rs` `place()`
(`preview.set_position`/`set_size`) with the camera refit on `resized`
(`lib/crates/dcl_engine/src/avatars/preview/mod.rs`). In a world the preview is an overlay and the app
state stays `InWorld` (`lib/crates/dcl_core/src/app/mod.rs`, `show_avatar_preview`/`set_overlay`).

### Consequences

1. **No interleaving.** React content is either entirely under or entirely over the engine. "Avatar
   behind the sheet but in front of the backdrop" is not expressible when the backdrop is React too.
2. **The rectangle clips.** Anything the avatar draws outside the reported rect is cut with a straight
   edge; the sheet edge and the rect edge are the same hard line.
3. **The rect lags the gesture.** The sheets animate with `translateY` on the native driver and only
   report the settled snap on release (`rn/packages/ui-native/src/BottomSheet.tsx`,
   `onPanResponderRelease` at `BottomSheet.tsx:87` → `onSnapChange`); the hole's height is derived from that snap
   (`rn/src/profile/ProfileSheet.tsx:82`, `holeHeight = height - screen[snap]`) and re-measured on
   `onLayout` only. While dragging, the engine keeps drawing into the old rect, so the cut stays put
   and then jumps when the sheet settles.
4. **Nothing can be clipped by a React shape.** A rounded sheet, a circular avatar frame or a mask
   cannot clip the engine surface; only the rectangle can.

## Options

### A. Host the engine view inside a React component

Register a `DclGodotView` (`RCTViewComponentView` or the Fabric equivalent) whose content is the same
`GDTViewController.view` created in `attachGodotView`, reparented under the component instead of under
the root host. React then owns frame, clipping, stacking and animation, and the reported rect disappears.

Work: the `DisplayServer` on iOS assumes it owns the window it renders into — viewport size, safe area,
orientation and the touch pipeline all come from that. Reparenting means deciding, per instance, who
owns size changes (`layoutSubviews` → engine viewport), how touches reach the engine (a `hitTest`
forwarding rule like the one already in `DclHostView`, `GodotHost.mm:54-60`), and whether more than one
instance is allowed. **Unverified:** whether this fork's `DisplayServerIOS` tolerates its view living
outside the window's root view; the spike has to answer it before anything else is planned.

Success criteria for the spike: one inline instance of the avatar preview inside the Profile sheet,
correct size at rotation, drag and snap with no rect reporting, touches reaching both React and the
engine, and the app not regressing in the world screen (which stays full-screen and below React).

### B. Render the preview to a texture and blit it per React view

Keep the engine behind React (or off-screen), render the preview into a `SubViewport`, and have each
`DclGodotView` upload that texture into its own `CAMetalLayer`.

Work: engine-side support (today nothing exposes the preview as a shareable texture), a copy per view
per frame, and transparency handling for the parts of the texture the avatar does not cover. It is the
only option that scales to several inline engine surfaces at once, and the most expensive.

### C. Keep the two layers, report the rectangle per frame

No architecture change: the reported rect follows the drag. The arithmetic is trivial — the sheet is
`height: full` translated by `offset`, so the visible height is `full - offset` and the hole height is
`height - (full - offset)`; an `offset.addListener` throttled to one report per animation frame is
enough. Cost: a JS listener plus one call into the core per frame, and the engine re-places and re-fits
the camera at that rate — needs an fps check on a phone before it ships. Nothing about (1)-(4) improves:
it only hides the lag.

## Recommendation

The composition problems are structural, so (A) is the direction and (C) is a band-aid at most. Order:

1. Spike (A) behind a flag, timeboxed, with the success criteria above; if `DisplayServerIOS` cannot be
   reparented, fall back to (B) and re-plan.
2. Until then, (C) only if the lag is reported as a real defect, with the fps check included.
3. Do not patch individual screens: the rect lives in `AvatarStage`, the layering in the host, and a
   screen-level workaround would freeze the wrong thing for every other caller.
