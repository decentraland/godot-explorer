package com.dclrn

import android.app.ActivityManager
import android.content.Context
import android.os.SystemClock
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
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Dispatcher
import okhttp3.OkHttpClient

/** Fresco, which draws every RN image, with the UI image policy: decoded bitmaps capped in memory,
 * downloads kept on disk across launches, and at most 6 downloads at once so a scene loading
 * behind the menu keeps its bandwidth. */
object ImageCache {
  private const val MB = 1024 * 1024
  private const val DISK_DIR = "image_cache"
  private const val DISK_BYTES = 100L * MB
  private const val WALK_MS = 10_000L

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

  @Volatile private var walkedBytes = 0L
  @Volatile private var walkedAt = 0L
  private val walking = AtomicBoolean(false)

  /** Fresco's `size` is -1 until it has counted its files, which it only does on a write (a
   * process that only hits the cache never does). Until then: the directory size, counted on a
   * background thread, at most once per `WALK_MS`, and returned by the next read. */
  private fun diskBytes(context: Context, fresco: Long): Long {
    if (fresco >= 0) {
      return fresco
    }
    val now = SystemClock.elapsedRealtime()
    if (walkedAt != 0L && now - walkedAt < WALK_MS) {
      return walkedBytes
    }
    if (walking.compareAndSet(false, true)) {
      Thread {
            try {
              walkedBytes =
                  File(context.cacheDir, DISK_DIR).walkTopDown().filter { it.isFile }.sumOf {
                    it.length()
                  }
              walkedAt = SystemClock.elapsedRealtime()
            } finally {
              walking.set(false)
            }
          }
          .start()
    }
    return walkedBytes
  }

  /** What Settings › Dev Tools shows, to check the caps on a phone. */
  class Module(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    override fun getName() = "DclImageCache"

    @ReactMethod
    fun stats(promise: Promise) {
      // The memory cap is Fresco's own: a config that was not installed shows its default here.
      // Fresco does not expose the disk cap, so that one is ours.
      val factory = ImagePipelineFactory.getInstance()
      val memory = factory.bitmapCountingMemoryCache
      val disk = factory.diskCachesStoreSupplier.get().mainFileCache
      promise.resolve(
          Arguments.createMap().apply {
            putDouble("diskBytes", diskBytes(reactApplicationContext, disk.size).toDouble())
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
