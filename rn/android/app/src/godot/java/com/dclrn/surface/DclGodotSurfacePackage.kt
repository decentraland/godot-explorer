package com.dclrn.surface

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class DclGodotSurfacePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
      emptyList()

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
      listOf(DclGodotSurfaceViewManager())
}
