package com.dclrn

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.dclrn.auth.DclWalletConnectPackage
import com.dclrn.push.DclPushPackage
import com.dclrn.surface.DclGodotSurfacePackage
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.shell.MainPackageConfig

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
          PackageList(this, MainPackageConfig(ImageCache.pipelineConfig(this))).packages.apply {
            add(DclPushPackage())
            add(DclWalletConnectPackage())
            add(DclGodotSurfacePackage())
            add(ImageCache.Package())
          },
    )
  }

  override fun onCreate() {
    super.onCreate()
    CoreHost.install(this)
    loadReactNative(this)
  }
}
