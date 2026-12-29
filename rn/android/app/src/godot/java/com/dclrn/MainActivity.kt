package com.dclrn

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Region
import android.os.Bundle
import android.view.MotionEvent
import android.view.TextureView
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.ImageView
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.uimanager.TouchTargetHelper
import com.th3rdwave.safeareacontext.SafeAreaProvider
import org.godotengine.godot.Godot
import org.godotengine.godot.GodotFragment
import org.godotengine.godot.GodotHost
import org.godotengine.godot.input.GodotEditText

/**
 * React Native activity that hosts the Godot client as a fragment *under* the React root view,
 * so the RN UI draws over the 3D world.
 */
class MainActivity : ReactActivity(), GodotHost {

  private var godotFragment: GodotFragment? = null
  private var gestureGoesToGodot = false
  /** The engine's view while a hole in the React tree hosts it. */
  private var borrowedEngineView: View? = null
  /** Last full-screen world frame, drawn under the RN HUD while the borrowed surface returns. */
  private var worldSnapshot: Bitmap? = null
  private var snapshotView: ImageView? = null

  override fun getMainComponentName(): String = "DclRn"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
    instance = this
    hideSystemBars()
    if (CoreHost.engineWanted) startEngine()
  }

  // The bars come back with the keyboard, a dialog or a swipe: hide them again on every focus.
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      hideSystemBars()
      releaseEngineInputFocus()
    }
  }

  // When an RN input unmounts, the engine's hidden EditText is the only editor left: Android would
  // raise the keyboard for it as the window takes focus. Release it before the IME looks at it.
  private fun releaseEngineInputFocus() {
    val editor = currentFocus as? GodotEditText ?: return
    editor.clearFocus()
    getSystemService(InputMethodManager::class.java)
        .hideSoftInputFromWindow(editor.windowToken, 0)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onResume() {
    super.onResume()
    if (CoreHost.engineWanted) startEngine()
  }

  /**
   * Starts the Godot engine once, under the RN root, when the core asks for it (`engine_required`).
   * The engine cannot be restarted in-process; it then attaches itself to the core.
   */
  fun startEngine() {
    if (godotFragment != null) return
    val content = findViewById<ViewGroup>(android.R.id.content)
    // With a SurfaceView in the window Android composites only where it last saw views draw; Fabric
    // lays views out without a traversal, so that region goes stale and cuts the RN UI. A content view
    // that draws, and a container that keeps the SurfaceView from punching its hole into that region,
    // keep the whole window composited.
    content.setWillNotDraw(false)
    val container =
        object : FrameLayout(this) {
              override fun gatherTransparentRegion(region: Region?) = true
            }
            .apply { id = GODOT_CONTAINER_ID }
    content.addView(
        container,
        0,
        FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    val fragment = GodotFragment()
    godotFragment = fragment
    supportFragmentManager
        .beginTransaction()
        .replace(GODOT_CONTAINER_ID, fragment)
        .commitNowAllowingStateLoss()
  }

  /** The Godot surface goes above the RN view while the avatar preview shows. */
  fun setSurfaceOnTop(onTop: Boolean) {
    // While a hole hosts the engine's view React orders it: putting it on top would draw the
    // avatar over the sheet it has to sit behind.
    if (borrowedEngineView != null) return
    runOnUiThread {
      (godotFragment?.godot?.renderView?.view as? android.view.SurfaceView)?.setZOrderOnTop(onTop)
    }
  }

  /**
   * Hands the engine's view to [host], which from then on lays it out and orders it like any other
   * view: what React draws before it is under the avatar and what it draws after is over it. False
   * while the engine has no view yet. Main thread.
   */
  fun borrowEngineViewInto(host: ViewGroup): Boolean {
    if (borrowedEngineView != null) return false
    val engine = godotFragment?.godot?.renderView?.view ?: return false
    if (snapshotView == null) captureWorldSnapshot(engine)
    removeSnapshot()
    (engine.parent as? ViewGroup)?.removeView(engine)
    engine.layoutParams =
        FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    host.addView(engine)
    borrowedEngineView = engine
    return true
  }

  /** Takes the engine's view back under the React root, filling the window again. */
  fun returnEngineView() {
    val engine = borrowedEngineView ?: return
    borrowedEngineView = null
    android.util.Log.d("DclBorrow", "return")
    runOnUiThread {
      (engine.parent as? ViewGroup)?.removeView(engine)
      val container = findViewById<ViewGroup>(GODOT_CONTAINER_ID) ?: return@runOnUiThread
      val params =
          FrameLayout.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
      container.addView(engine, params)
      // Re-parenting the TextureView destroys and recreates its SurfaceTexture: keep the last
      // world frame above it until the new surface has drawn, instead of a blank frame.
      val bitmap = worldSnapshot
      if (bitmap != null && !bitmap.isRecycled && snapshotView == null) {
        val shot =
            ImageView(this).apply {
              setImageBitmap(bitmap)
              scaleType = ImageView.ScaleType.FIT_XY
              layoutParams = params
              isClickable = false
              isFocusable = false
              importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
        container.addView(shot)
        snapshotView = shot
        shot.postDelayed({ if (snapshotView === shot) removeSnapshot() }, SNAPSHOT_MS)
      }
    }
  }

  private fun captureWorldSnapshot(engine: View) {
    if (engine !is TextureView || !engine.isAvailable) return
    val width = engine.width
    val height = engine.height
    if (width <= 0 || height <= 0) return
    try {
      val shot = engine.getBitmap(maxOf(1, width / 2), maxOf(1, height / 2)) ?: return
      worldSnapshot?.recycle()
      worldSnapshot = shot
    } catch (_: Throwable) {
      // A frame that could not be read only falls back to the raw surface switch.
    }
  }

  private fun removeSnapshot() {
    val shot = snapshotView ?: return
    snapshotView = null
    (shot.parent as? ViewGroup)?.removeView(shot)
  }

  // Warm deep links reach JS through RN's Linking, which routes them to the core.
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
  }

  // RN's root view consumes every touch, even over transparent areas, so Godot underneath
  // (joystick, gamepad, camera look) would never see one. Route each gesture by its first
  // pointer: RN when a real RN view is under it, Godot otherwise. Later pointers follow it.
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    // A hole hosting the engine's view puts it in the React hierarchy: Android's own dispatch
    // reaches it, so there is nothing to route by hand while it is borrowed.
    if (borrowedEngineView != null) return super.dispatchTouchEvent(ev)
    val godotContainer = findViewById<View>(GODOT_CONTAINER_ID)
    val rnRoot = (godotContainer?.parent as? ViewGroup)?.let { it.getChildAt(it.childCount - 1) }
    if (godotContainer == null || rnRoot !is ViewGroup || rnRoot === godotContainer) {
      return super.dispatchTouchEvent(ev)
    }
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      val target = TouchTargetHelper.findTargetTagForTouch(ev.x, ev.y, rnRoot)
      // The safe-area provider ignores pointerEvents, so it is a full-screen target; look through it.
      val targetView = if (target > 0) rnRoot.findViewById<View>(target) else null
      gestureGoesToGodot = target == rnRoot.id || target <= 0 || targetView is SafeAreaProvider
    }
    return if (gestureGoesToGodot) godotContainer.dispatchTouchEvent(ev)
    else super.dispatchTouchEvent(ev)
  }

  override fun getActivity() = this

  override fun getGodot(): Godot? = godotFragment?.godot

  // The Genesis Plaza benchmark is started by a CLI flag the shell never passes, and a warm deep
  // link does not reach the engine's own params, so a benchmark run asks for it here instead of
  // needing a separate APK.
  override fun getCommandLine(): List<String> {
    val wantsBenchmark = intent?.data?.toString()?.contains("gp-benchmark=true") == true
    return if (wantsBenchmark) BOOT_ARGS + "--gp-benchmark" else BOOT_ARGS
  }

  companion object {
    private const val GODOT_CONTAINER_ID = 0x00D0D0
    private const val SNAPSHOT_MS = 400L

    // The preview is placed inside the React hierarchy, so the engine renders through a TextureView
    // (which composes with the other views) instead of a SurfaceView (its own layer above them).
    private val BOOT_ARGS =
        if (BuildConfig.DEBUG) listOf("--dcl-texture-render-view", "--perf-log")
        else listOf("--dcl-texture-render-view")

    @Volatile var instance: MainActivity? = null
  }
}
