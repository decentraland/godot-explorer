package com.dclrn.surface

import android.content.Context
import android.widget.FrameLayout
import com.dclrn.MainActivity

/**
 * Hosts the engine's view inside the React hierarchy, so React places, clips and stacks it like any
 * other view: the screen's backdrop is drawn before it, the sheet after it and therefore over the
 * avatar. Mirrors the iOS `DclGodotSurfaceView` borrow.
 */
class DclGodotSurfaceView(context: Context) : FrameLayout(context) {

  private var attached = false

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    borrow()
  }

  override fun onDetachedFromWindow() {
    attached = false
    MainActivity.instance?.returnEngineView()
    super.onDetachedFromWindow()
  }

  // The engine may still be starting when the hole mounts: tried again until its view exists.
  private fun borrow() {
    if (!attached || childCount > 0) return
    if (MainActivity.instance?.borrowEngineViewInto(this) == true) return
    postDelayed({ borrow() }, BORROW_RETRY_MS)
  }

  companion object {
    private const val BORROW_RETRY_MS = 50L
  }
}
