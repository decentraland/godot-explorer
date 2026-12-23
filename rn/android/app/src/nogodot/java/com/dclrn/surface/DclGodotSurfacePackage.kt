package com.dclrn.surface

import android.widget.FrameLayout
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewManager

/** There is no engine in this build: the component is an empty view so screens still render. */
class DclGodotSurfacePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      emptyList()

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      listOf(EmptySurfaceViewManager())
}

private class EmptySurfaceViewManager : SimpleViewManager<FrameLayout>() {
  override fun getName(): String = "DclGodotSurface"

  override fun createViewInstance(context: ThemedReactContext): FrameLayout =
      FrameLayout(context)
}
