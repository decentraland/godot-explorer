package com.dclrn.surface

import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext

/** `DclGodotSurface`: Fabric maps the component here through the view-manager interop layer. */
class DclGodotSurfaceViewManager : SimpleViewManager<DclGodotSurfaceView>() {
  override fun getName(): String = NAME

  override fun createViewInstance(context: ThemedReactContext): DclGodotSurfaceView =
      DclGodotSurfaceView(context)

  companion object {
    const val NAME = "DclGodotSurface"
  }
}
