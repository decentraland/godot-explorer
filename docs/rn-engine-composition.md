# RN ⇄ Godot composition

How the React Native app and the engine surface share the screen, per platform, and what each way of
putting the engine inside the React tree costs.

## Today

The engine renders the whole window. React draws on top of it, except in preview mode, where the
avatar has to be *behind* React's sheets.

**iOS — the engine view is borrowed into the React tree.** The hole mounts a `GodotSurface` Fabric
view (`rn/modules/godot-surface/ios/DclGodotSurfaceView.mm`) which takes the engine's view from the
window's host view (`GodotHost.mm` `borrowEngineViewInto:`, `returnEngineView` on unmount) and adds
it as its own subview. The hole is a real React view, so React's stacking, its size and its clipping
all apply: the sheet drawn after it in the tree covers the avatar, and the avatar is never cut by a
rectangle the shell has to compute. While borrowed the host stops laying the engine out and stops
routing touches to it; the hole's `UIPanGestureRecognizer` reports vertical swipes to React through
Fabric (`onSwipe`), and the engine still gets every touch (`cancelsTouchesInView = NO`), so a drag
turns the avatar as well. (`GodotHost.mm` `setGodotOnTop:`, driven by `avatarPreviewMode(on:)`, still
reorders the two subviews for the case where no hole has borrowed the view.)

**Android — the engine surface stays above React.** `MainActivity.kt` hosts a `GodotFragment` under
the React root and `setSurfaceOnTop(on)` (`CoreHost.kt` → `avatarPreviewMode`) calls
`setZOrderOnTop(true)` on the `SurfaceView`. A `SurfaceView` with `setZOrderOnTop` lives in its own
window layer: nothing React draws can cover it. So the engine draws only the preview
(`viewport.set_transparent_background(true)`, `set_disable_3d(true)`, canvas culled to the overlay
layer, `world/backpack.rs` `show_preview`) over a transparent surface, and it **cuts the preview
itself** to the part the sheet leaves visible (`clip_bottom` → the clipper's size). The area below the
sheet edge is simply not drawn, so the sheet shows. Touches are routed by `MainActivity.dispatchTouchEvent`:
a touch that lands on a real React view goes to React, anything else to the engine — which is why the
avatar hole must not mount a React view on Android (`hasGodotSurface()` is false there), or a drag
over the avatar would never reach the engine.

**Both** — the shell reports the hole's rectangle in device pixels
(`core().showAvatarPreview({x,y,width,height})`, `rn/src/backpack/AvatarStage.tsx`) and, on every
frame the sheet moves, how much of the window is visible (`Core control PreviewClip { bottom }`,
`rn/src/backpack/PortraitLayout.tsx` `follow()`). The engine never resizes the preview for it: the
window's size and position are its own (`world/backpack.rs` `place()`), the reported height only
tells the camera how much of the window is not covered so the framing follows the sheet, with the
clipper cutting the drawing. The loading ring is the design system's `Spinner` over a hole whose
surface is `opacity: 0` (the engine's own ring, `show_spinner`, keeps `z_index(1)` so it is never
behind the frozen still). In a world the preview is an overlay and the app state stays `InWorld`
(`lib/crates/dcl_core/src/app/mod.rs`, `show_avatar_preview`/`set_overlay`).

### Consequences

1. **No interleaving on Android.** React content is either under or over the engine surface; the
   avatar can only be occluded by cutting what the engine draws.
2. **The sheet's edge is the frame.** Only the reported height crosses to the engine, so the avatar
   is framed for the visible strip, not clipped to a rectangle that lags the gesture.
3. **Two gesture paths.** On iOS the hole is a React view and the engine is inside it; on Android the
   hole is absent and the engine reads the touches directly. Anything that decides who gets a touch
   needs both cases.
4. **`override.cfg`** (`rn/ios/Godot/override.cfg`) sets `window/per_pixel_transparency/allowed=true`,
   so above React the iOS window is transparent except for what it draws.

## Options (the spike that led to the iOS path above)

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
