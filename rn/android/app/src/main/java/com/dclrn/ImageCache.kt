package com.dclrn

import android.app.ActivityManager
import android.content.Context
import com.facebook.cache.disk.DiskCacheConfig
import com.facebook.imagepipeline.backends.okhttp3.OkHttpImagePipelineConfigFactory
import com.facebook.imagepipeline.cache.MemoryCacheParams
import com.facebook.imagepipeline.core.DownsampleMode
import com.facebook.imagepipeline.core.ImagePipelineConfig
import com.facebook.imagepipeline.core.ImagePipelineFactory
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.util.concurrent.TimeUnit
import okhttp3.Dispatcher
import okhttp3.OkHttpClient

/** Fresco, which draws every RN image, with the UI image policy: decoded bitmaps capped in memory,
 * downloads kept on disk across launches, and at most 6 downloads at once so a scene loading
 * behind the menu keeps its bandwidth. */
object ImageCache {
  private const val MB = 1024 * 1024
  private const val DISK_DIR = "image_cache"
  private const val DISK_BYTES = 100L * MB

  fun pipelineConfig(context: Context): ImagePipelineConfig {
    val memoryClass =
        (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).memoryClass
    val memoryBytes = minOf(48 * MB, memoryClass * MB / 4)
    // A stalled download would hold one of the slots: the timeouts free it and JS asks again.
    val client =
        OkHttpClient.Builder()
            .dispatcher(
                Dispatcher().apply {
                  maxRequests = 6
                  maxRequestsPerHost = 4
                })
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
    // RN's own fetcher is internal, so this is Fresco's: an image source's `headers` and `cache`
    // do nothing on Android (no screen sets them).
    return OkHttpImagePipelineConfigFactory.newBuilder(context, client)
        .setDownsampleMode(DownsampleMode.AUTO)
        .setBitmapMemoryCacheParamsSupplier {
          MemoryCacheParams(memoryBytes, 256, memoryBytes, Int.MAX_VALUE, Int.MAX_VALUE)
        }
        .setMainDiskCacheConfig(
            DiskCacheConfig.newBuilder(context)
                .setBaseDirectoryName(DISK_DIR)
                .setMaxCacheSize(DISK_BYTES)
                .build())
        .apply { experiment().setBinaryXmlEnabled(true) }
        .build()
  }

  /** What Settings › Dev Tools shows, to check the caps on a phone. */
  class Module(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "DclImageCache"

    @ReactMethod
    fun stats(promise: Promise) {
      // The memory cap and the disk size are Fresco's own: a config that was not installed shows
      // its default memory cap here. Fresco does not expose the disk cap, so that one is ours.
      val factory = ImagePipelineFactory.getInstance()
      val memory = factory.bitmapCountingMemoryCache
      val disk = factory.diskCachesStoreSupplier.get().mainFileCache
      promise.resolve(
          Arguments.createMap().apply {
            putDouble("diskBytes", disk.size.toDouble())
            putDouble("diskCapBytes", DISK_BYTES.toDouble())
            putDouble("memoryBytes", memory.sizeInBytes.toDouble())
            putDouble("memoryCapBytes", memory.memoryCacheParams.maxCacheSize.toDouble())
            putInt("memoryImages", memory.count)
          })
    }
  }

  class Package : ReactPackage {
    override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
        listOf(Module(context))

    override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
  }
}
