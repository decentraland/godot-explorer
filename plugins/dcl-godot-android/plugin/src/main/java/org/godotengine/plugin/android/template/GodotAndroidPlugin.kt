package org.decentraland.godotexplorer

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.provider.CalendarContract
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import android.webkit.WebResourceRequest
import android.widget.FrameLayout
import android.widget.TextView
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.exifinterface.media.ExifInterface
import org.decentraland.godotexplorer.AdvertisingIds
import org.decentraland.godotexplorer.NotificationReceiver
import org.decentraland.godotexplorer.TenjinBridge
import org.godotengine.godot.Dictionary
import org.godotengine.godot.Godot
import org.godotengine.godot.plugin.GodotPlugin
import org.godotengine.godot.plugin.SignalInfo
import org.godotengine.godot.plugin.UsedByGodot
import java.io.File
import java.io.FileOutputStream
import java.io.ByteArrayOutputStream

// Reown/WalletConnect Sign SDK imports (without Compose UI)
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import com.android.installreferrer.api.ReferrerDetails
import com.reown.android.Core
import com.reown.android.CoreClient
import com.reown.android.relay.ConnectionType
import com.reown.sign.client.Sign
import com.reown.sign.client.SignClient

// Play Integrity — server-side platform attestation for /sign-message.
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.IntegrityTokenRequest

// Watermark for getPreviousExitReasons(): exits at or before this timestamp were already reported.
private const val EXIT_REASONS_PREFS = "dcl_exit_reasons"
private const val EXIT_REASONS_ACK_KEY = "acked_timestamp_ms"
private const val EXIT_REASONS_MAX = 16

class GodotAndroidPlugin(godot: Godot) : GodotPlugin(godot) {

    private var webView: WebView? = null
    private var isWebViewOpen: Boolean = false
    private var overlayLayout: FrameLayout? = null

    // ExoPlayer management
    private val exoPlayers = mutableMapOf<Int, org.decentraland.godotexplorer.ExoPlayerWrapper>()
    private var nextPlayerId = 1
    // Track players that were playing before app went to background
    private val playersPlayingBeforeBackground = mutableSetOf<Int>()
    // Handler for debounced resume
    private val resumeHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var pendingResumeRunnable: Runnable? = null
    // Notification database instance
    private var notificationDatabase: NotificationDatabase? = null

    // WalletConnect/Reown state tracking
    private var wcProjectId: String = ""
    private var wcConnectionState: String = "disconnected" // disconnected, connecting, connected, error
    private var wcConnectedAddress: String = ""
    private var wcSignState: String = "idle" // idle, pending, success, error
    private var wcSignResult: String = ""
    private var wcErrorMessage: String = ""
    private var wcInitialized: Boolean = false

    private val customPackageNames = arrayOf(
        "com.android.chrome",        // Google Chrome
        "org.mozilla.firefox",       // Mozilla Firefox
        "com.microsoft.emmx",        // Microsoft Edge
        "com.brave.browser",         // Brave Browser
        "com.opera.browser",         // Opera Browser
        "com.opera.mini.native",     // Opera Mini
        "com.sec.android.app.sbrowser" // Samsung Internet
    )

    override fun getPluginSignals(): MutableSet<SignalInfo> {
        return mutableSetOf(
            // Emitted once when Firebase Analytics resolves the app instance id (ga_pseudo_user_id).
            // The Rust side uses this as the trigger to queue the Segment `Firebase Init` event,
            // which is the cross-system correlation anchor (Segment <-> Firebase).
            SignalInfo("firebase_app_instance_id_ready", String::class.java),
            // Play Integrity completion (one shot per getPlayIntegrityToken() call).
            // `token` is empty when `error` is non-empty.
            SignalInfo("play_integrity_token_ready", String::class.java, String::class.java),
            // POST_NOTIFICATIONS dialog result. requestNotificationPermission() returns
            // before the user answers, so the real outcome ("granted"/"denied") is
            // delivered here once onMainRequestPermissionsResult fires.
            SignalInfo("notification_permission_result", String::class.java),
            // ComponentCallbacks2.onTrimMemory level (onLowMemory maps to TRIM_MEMORY_COMPLETE).
            // Boxed Integer on purpose: GodotPlugin.emitSignal validates args with isInstance,
            // which is always false for the primitive `int` class, and drops the signal.
            SignalInfo("memory_trim", Int::class.javaObjectType),
            // Gallery pick result (one shot per pickImageFromGallery() call).
            // `bytes` holds a JPEG-encoded image and `error` is empty on success;
            // on cancel or failure `bytes` is empty and `error` says why.
            SignalInfo("image_picked", ByteArray::class.java, String::class.java),
            // In-app review flow completed. This means the FLOW finished, never that the user
            // rated: Play reports no outcome, and over quota it renders nothing, returns no
            // error, and still completes. `error` is "" when the flow ran without an exception.
            SignalInfo("in_app_review_finished", String::class.java),
            // FCM registration token resolved for this launch. Emitted once per run, with an
            // empty string when FCM is unavailable (no Play Services, no google-services.json)
            // so a listener is never left waiting on a device that can't receive push.
            SignalInfo("fcm_token_ready", String::class.java),
            // FCM rotated the token while the app was running. Rare, but it invalidates the
            // one already mapped in Segment, so it has to be re-sent rather than waiting for
            // the next launch — until then the server would be pushing to a dead token.
            SignalInfo("fcm_token_refreshed", String::class.java)
        )
    }

    override fun onGodotSetupCompleted() {
        super.onGodotSetupCompleted()
        // Per-component init log. Grep [INIT] to confirm the plugin came up.
        Log.i(pluginName, "[INIT] GodotAndroidPlugin")
        // Initialize notification database
        activity?.let {
            notificationDatabase = NotificationDatabase(it.applicationContext)
            Log.d(pluginName, "Notification database initialized")
            // Application-scoped so it survives activity recreation; emitSignal marshals
            // the UI-thread callback onto Godot's render thread.
            it.applicationContext.registerComponentCallbacks(trimMemoryCallbacks)
            advertisingIds.refresh(it)
        }
        // Kick off Firebase Analytics initialization early so getAppInstanceId() can be ready
        // by the time the first Segment batch is sent.
        ensureFirebaseInitialized()
        // Let DclFirebaseMessagingService reach this instance while it is alive.
        liveInstance = java.lang.ref.WeakReference(this)
        requestFcmToken()
    }

    // --- Firebase Analytics (accessed via reflection so this plugin doesn't depend on the SDK) ---
    // TODO: replace reflection with a `compileOnly("com.google.firebase:firebase-analytics")` dep
    // and a small FirebaseAnalyticsBridge wrapper class. The consumer (godot/android/build) already
    // resolves Firebase conditionally on google-services.json, so the runtime behavior wouldn't
    // change — but we'd get type safety, direct dispatch, and ~half the LOC here.
    @Volatile private var firebaseAnalyticsInstance: Any? = null
    @Volatile private var firebaseAppInstanceId: String = ""
    @Volatile private var firebaseInitTried: Boolean = false
    @Volatile private var firebaseAvailable: Boolean = false

    private fun ensureFirebaseInitialized() {
        if (firebaseInitTried) return
        // Don't burn the one-shot flag while the activity context is still null — that's a
        // transient state during early startup. Once we have ctx, commit to the single attempt.
        val ctx = activity?.applicationContext ?: run {
            Log.w(pluginName, "[Firebase] applicationContext null at init, will retry on next call")
            return
        }
        firebaseInitTried = true
        try {
            val faClass = Class.forName("com.google.firebase.analytics.FirebaseAnalytics")
            val getInstance = faClass.getMethod("getInstance", Context::class.java)
            val instance = getInstance.invoke(null, ctx)
            firebaseAnalyticsInstance = instance
            firebaseAvailable = instance != null
            Log.i(pluginName, "[Firebase] FirebaseAnalytics initialized")

            // Kick off async fetch of the app instance id and cache the result.
            try {
                val task = faClass.getMethod("getAppInstanceId").invoke(instance)
                if (task != null) {
                    val onCompleteListenerClass =
                        Class.forName("com.google.android.gms.tasks.OnCompleteListener")
                    val listener = java.lang.reflect.Proxy.newProxyInstance(
                        onCompleteListenerClass.classLoader,
                        arrayOf(onCompleteListenerClass)
                    ) { _, method, args ->
                        if (method.name == "onComplete" && args != null && args.isNotEmpty()) {
                            val tsk = args[0]
                            try {
                                val ok = tsk.javaClass.getMethod("isSuccessful").invoke(tsk) as? Boolean ?: false
                                if (ok) {
                                    val result = tsk.javaClass.getMethod("getResult").invoke(tsk) as? String
                                    firebaseAppInstanceId = result ?: ""
                                    Log.i(pluginName, "[Firebase] app instance id ready (len=${firebaseAppInstanceId.length})")
                                } else {
                                    Log.w(pluginName, "[Firebase] getAppInstanceId task not successful")
                                }
                            } catch (e: Throwable) {
                                Log.w(pluginName, "[Firebase] error reading task result: ${e.message}")
                            }
                            // Always notify Rust, even on failure (empty string) — the linking event
                            // ships with whatever we got so the session isn't held indefinitely.
                            try {
                                emitSignal("firebase_app_instance_id_ready", firebaseAppInstanceId)
                            } catch (e: Throwable) {
                                Log.w(pluginName, "[Firebase] emitSignal failed: ${e.message}")
                            }
                        }
                        null
                    }
                    task.javaClass.getMethod("addOnCompleteListener", onCompleteListenerClass)
                        .invoke(task, listener)
                }
            } catch (e: Throwable) {
                Log.w(pluginName, "[Firebase] getAppInstanceId not available: ${e.message}")
            }
        } catch (e: ClassNotFoundException) {
            Log.w(pluginName, "[Firebase] FirebaseAnalytics class not present in classpath")
        } catch (e: Throwable) {
            Log.e(pluginName, "[Firebase] init error: ${e.javaClass.simpleName}: ${e.message}", e)
        }
    }

    /**
     * Returns the cached Firebase Analytics app instance id, or "" if not yet available.
     * Triggers initialization on the first call.
     */
    @UsedByGodot
    fun getFirebaseAppInstanceId(): String {
        ensureFirebaseInitialized()
        return firebaseAppInstanceId
    }

    // --- Firebase Cloud Messaging (remote push) ---
    //
    // firebase-messaging is a `compileOnly` dependency: the types below are resolved at compile
    // time but supplied at runtime by the app (export_plugin.gd adds the same coordinate). On a
    // build where Firebase never initializes — a Quest or AOSP device with no Play Services, or
    // an export missing google-services.json — touching these classes throws, hence the broad
    // `Throwable` catches. Failing to get a token must degrade to "this device can't receive
    // push", never to a crash.

    @Volatile private var fcmTokenRequested: Boolean = false

    /**
     * Last known FCM registration token, or "" if none.
     *
     * Reads through [PushTokenStore] rather than memory so it survives the app being killed:
     * FCM can mint a token while no Godot process exists, and asking the SDK again would be
     * an async round trip on the caller's critical path.
     */
    @UsedByGodot
    fun getFcmToken(): String {
        val ctx = activity?.applicationContext ?: return ""
        return PushTokenStore.getToken(ctx)
    }

    /**
     * Ask FCM for this install's token and emit `fcm_token_ready` once it resolves.
     *
     * Needed on top of [DclFirebaseMessagingService.onNewToken], which only fires when a token
     * is created or rotated — on an ordinary launch it never fires, so without this the token
     * would only ever reach Segment on the run right after install.
     */
    private fun requestFcmToken() {
        if (fcmTokenRequested) return
        val ctx = activity?.applicationContext ?: run {
            Log.w(pluginName, "[FCM] applicationContext null, will retry on next call")
            return
        }
        fcmTokenRequested = true
        try {
            com.google.firebase.messaging.FirebaseMessaging.getInstance().token
                .addOnCompleteListener { task ->
                    val token = if (task.isSuccessful) (task.result ?: "") else ""
                    if (!task.isSuccessful) {
                        Log.w(pluginName, "[FCM] token fetch failed: ${task.exception?.message}")
                    } else {
                        Log.i(pluginName, "[FCM] token ready (len=${token.length})")
                        PushTokenStore.saveToken(ctx, token)
                    }
                    // Emitted even on failure, with "". A listener that waits for a token it
                    // will never get would stall the identify that carries every other trait.
                    try {
                        emitSignal("fcm_token_ready", token)
                    } catch (e: Throwable) {
                        Log.w(pluginName, "[FCM] emitSignal failed: ${e.message}")
                    }
                }
        } catch (e: Throwable) {
            Log.w(pluginName, "[FCM] unavailable: ${e.javaClass.simpleName}: ${e.message}")
            try {
                emitSignal("fcm_token_ready", "")
            } catch (ignored: Throwable) {
            }
        }
    }

    /** Emits `fcm_token_refreshed`. Called from the messaging service via the companion hook. */
    private fun emitFcmTokenRefreshed(token: String) {
        try {
            emitSignal("fcm_token_refreshed", token)
        } catch (e: Throwable) {
            Log.w(pluginName, "[FCM] emitSignal(refreshed) failed: ${e.message}")
        }
    }

    /**
     * Sets the canonical Firebase Analytics user id. Auto-attached to every Firebase event,
     * including SDK auto-events (screen_view, session_start, etc.). Pass "" to clear.
     */
    @Deprecated("Superseded by Tenjin; removed once Tenjin is validated")
    @UsedByGodot
    fun setFirebaseUserId(userId: String) {
        ensureFirebaseInitialized()
        val instance = firebaseAnalyticsInstance ?: return
        try {
            val value: String? = if (userId.isEmpty()) null else userId
            instance.javaClass
                .getMethod("setUserId", String::class.java)
                .invoke(instance, value)
        } catch (e: Throwable) {
            Log.w(pluginName, "[Firebase] setUserId error: ${e.message}")
        }
    }

    /**
     * Sets a Firebase Analytics user property. User properties are auto-attached to every event
     * fired afterward (including SDK auto-events). Pass "" as value to clear the property.
     */
    @Deprecated("Superseded by Tenjin; removed once Tenjin is validated")
    @UsedByGodot
    fun setFirebaseUserProperty(name: String, value: String) {
        ensureFirebaseInitialized()
        val instance = firebaseAnalyticsInstance ?: return
        try {
            val v: String? = if (value.isEmpty()) null else value
            instance.javaClass
                .getMethod("setUserProperty", String::class.java, String::class.java)
                .invoke(instance, name, v)
        } catch (e: Throwable) {
            Log.w(pluginName, "[Firebase] setUserProperty error: ${e.message}")
        }
    }

    /**
     * Logs a custom Firebase Analytics event. Parameters are passed as a JSON object string
     * containing primitive values (string/number/boolean). Returns true if the event was dispatched.
     */
    @Deprecated("Superseded by Tenjin; removed once Tenjin is validated")
    @UsedByGodot
    fun logFirebaseEvent(eventName: String, paramsJson: String): Boolean {
        ensureFirebaseInitialized()
        val instance = firebaseAnalyticsInstance ?: return false
        return try {
            val bundle = android.os.Bundle()
            if (paramsJson.isNotEmpty()) {
                try {
                    val json = org.json.JSONObject(paramsJson)
                    val keys = json.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        when (val v = json.get(key)) {
                            is String -> bundle.putString(key, v)
                            is Int -> bundle.putLong(key, v.toLong())
                            is Long -> bundle.putLong(key, v)
                            is Double -> bundle.putDouble(key, v)
                            is Float -> bundle.putDouble(key, v.toDouble())
                            is Boolean -> bundle.putLong(key, if (v) 1L else 0L)
                            else -> bundle.putString(key, v.toString())
                        }
                    }
                } catch (e: Exception) {
                    Log.w(pluginName, "[Firebase] failed to parse paramsJson: ${e.message}")
                }
            }
            instance.javaClass
                .getMethod("logEvent", String::class.java, android.os.Bundle::class.java)
                .invoke(instance, eventName, bundle)
            true
        } catch (e: Throwable) {
            Log.e(pluginName, "[Firebase] logEvent('$eventName') error: ${e.message}", e)
            false
        }
    }

    override fun onMainPause() {
        super.onMainPause()
        Log.d(pluginName, "onMainPause: pausing all playing ExoPlayers")

        // Log WalletConnect state on pause for debugging
        if (wcInitialized) {
            Log.d(pluginName, "onMainPause: WC state=$wcConnectionState, topic=${wcSessionTopic.take(10)}, addr=$wcConnectedAddress")
        }

        // Cancel any pending resume
        pendingResumeRunnable?.let { resumeHandler.removeCallbacks(it) }
        pendingResumeRunnable = null

        // Remember which players were playing and pause them
        playersPlayingBeforeBackground.clear()
        for ((playerId, player) in exoPlayers) {
            if (player.isPlaying()) {
                Log.d(pluginName, "Pausing ExoPlayer $playerId for background")
                playersPlayingBeforeBackground.add(playerId)
                player.pause()
            }
        }
    }

    private val tenjin = TenjinBridge()

    @UsedByGodot
    fun tenjinStart(sdkKey: String, userId: String): Boolean {
        val ctx = activity?.applicationContext ?: return false
        return tenjin.start(ctx, sdkKey, userId)
    }

    @UsedByGodot
    fun tenjinEvent(name: String, value: Int): Boolean = tenjin.event(name, value)

    @UsedByGodot
    fun tenjinGetAttribution(): Dictionary = tenjin.getAttribution()

    @UsedByGodot
    fun tenjinGetAnalyticsInstallationId(): String = tenjin.analyticsInstallationId()

    private val advertisingIds = AdvertisingIds()

    /** `{status: pending}` until the first read finishes, then `{status: ok, gaid, limit_ad_tracking, app_set_id}`. */
    @UsedByGodot
    fun getAdvertisingIds(): Dictionary = advertisingIds.snapshot()

    override fun onMainResume() {
        super.onMainResume()
        tenjin.onResume()
        activity?.let { advertisingIds.refresh(it) }

        // Backstop for the image picker guard. `pickImageInFlight` is normally cleared in
        // onMainActivityResult, but that callback never lands if our activity is recreated
        // while the picker is up — leaving the flag latched true, so every later pick
        // answers "already_picking" for the rest of the process while GDScript's watchdog
        // resets after 300s and the two sides drift apart (PR #2779 review).
        //
        // Safe here: onActivityResult is delivered before onResume, so the happy path has
        // already cleared the flag by the time we get here.
        if (pickImageInFlight) {
            Log.d(pluginName, "onMainResume: clearing latched pickImageInFlight")
            pickImageInFlight = false
        }

        Log.d(pluginName, "onMainResume: scheduling resume for ${playersPlayingBeforeBackground.size} ExoPlayers")

        // Check WalletConnect state on resume and try to recover if needed
        if (wcInitialized && wcConnectionState == "connecting") {
            Log.d(pluginName, "onMainResume: WC still connecting, checking for active sessions...")

            // Check if there's an active session we might have missed
            try {
                val activeSessions = SignClient.getListOfActiveSessions()
                Log.d(pluginName, "onMainResume: Found ${activeSessions.size} active sessions")

                if (activeSessions.isNotEmpty()) {
                    val session = activeSessions.first()
                    val address = session.namespaces.values
                        .flatMap { it.accounts }
                        .firstOrNull()
                        ?.split(":")
                        ?.lastOrNull() ?: ""

                    if (address.isNotEmpty()) {
                        Log.d(pluginName, "onMainResume: Recovering session - address: $address, topic: ${session.topic}")
                        wcConnectionState = "connected"
                        wcSessionTopic = session.topic
                        wcConnectedAddress = address
                    }
                }
            } catch (e: Exception) {
                Log.e(pluginName, "onMainResume: Error checking active sessions: ${e.message}")
            }
        }

        // Log final state
        if (wcInitialized) {
            Log.d(pluginName, "onMainResume: WC final state=$wcConnectionState, topic=${wcSessionTopic.take(10)}, addr=$wcConnectedAddress")
        }

        // Cancel any existing pending resume
        pendingResumeRunnable?.let { resumeHandler.removeCallbacks(it) }

        // Debounce resume by 500ms to let the app stabilize
        if (playersPlayingBeforeBackground.isNotEmpty()) {
            pendingResumeRunnable = Runnable {
                Log.d(pluginName, "Resuming ${playersPlayingBeforeBackground.size} ExoPlayers after debounce")
                for (playerId in playersPlayingBeforeBackground) {
                    exoPlayers[playerId]?.let { player ->
                        Log.d(pluginName, "Resuming ExoPlayer $playerId")
                        player.play()
                    }
                }
                playersPlayingBeforeBackground.clear()
                pendingResumeRunnable = null
            }
            resumeHandler.postDelayed(pendingResumeRunnable!!, RESUME_DEBOUNCE_MS)
        }
    }

    override fun getPluginName() = BuildConfig.GODOT_PLUGIN_NAME

    @UsedByGodot
    fun showMessage(message: String) {
        runOnUiThread {
            Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
            Log.v(pluginName, message)
        }
    }

    /**
     * Logging self-test for the Kotlin/Android stack: log at every level via every
     * Android form, so the unified channel can be verified. Log.w/.e are the
     * Sentry-relevant levels. Invoked from GDScript's `_run_logging_selftest()` via
     * `DclAndroidPlugin.test_logging()`.
     */
    @UsedByGodot
    fun testLogging() {
        Log.v(pluginName, "[LOGTEST][kotlin] verbose via Log.v")
        Log.d(pluginName, "[LOGTEST][kotlin] debug via Log.d")
        Log.i(pluginName, "[LOGTEST][kotlin] info via Log.i")
        Log.w(pluginName, "[LOGTEST][kotlin] warn via Log.w (expect Sentry)")
        Log.e(pluginName, "[LOGTEST][kotlin] error via Log.e (expect Sentry)")
        println("[LOGTEST][kotlin] info via println (System.out)")
        System.err.println("[LOGTEST][kotlin] error via System.err.println")
    }

    @UsedByGodot
    fun showDecentralandMobileToast() {
        runOnUiThread {
            Toast.makeText(activity, "Decentraland Mobile", Toast.LENGTH_LONG).show()
            Log.v(pluginName, "Decentraland Mobile")
        }
    }

    @UsedByGodot
    fun openUrl(url: String) {
        runOnUiThread {
            activity?.let {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                try {
                    it.startActivity(intent)
                } catch (e: Exception) {
                    Log.e(pluginName, "Error opening URL: $e")
                }
            } ?: Log.e(pluginName, "Activity is null, cannot open URL")
        }
    }

    @UsedByGodot
    fun openCustomTabUrl(url: String) {
        runOnUiThread {
            activity?.let {
                var done = false
                for (customPackageName in customPackageNames) {
                    if (openCustomTab(it, url, customPackageName)) {
                        Log.d(pluginName, "openCustomTab: $customPackageName")
                        //openCustomTab(it, url, customPackageName)
                        done = true
                        break
                    }
                }

                if (!done) {
                    openUrlFallback(it, url)
                    Log.d(pluginName, "No Custom Tabs available, using fallback to open URL")
                }
            } ?: Log.e(pluginName, "Activity is null, cannot open URL.")
        }
    }

    private fun openCustomTab(activity: Activity, url: String, packageName: String): Boolean {
        try {
            val builder = CustomTabsIntent.Builder()
            val customTabsIntent = builder.build()
            customTabsIntent.intent.setPackage(packageName)
            customTabsIntent.launchUrl(activity, Uri.parse(url))
            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error opening Custom Tab for package $packageName: $e")
            return false
        }
    }

    private fun openUrlFallback(activity: Activity, url: String) {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        try {
            activity.startActivity(intent)
        } catch (e: Exception) {
            Log.e(pluginName, "Error opening default browser: $e")
        }
    }

    private fun handleDeepLink(activity: Activity, url: String) {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        try {
            activity.startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Log.e(pluginName, "No application can handle deep link $url: $e")
            showMessage("No application found to handle this link")
        }
    }

    @UsedByGodot
    fun openWebView(url: String, overlayText: String?) {
        runOnUiThread {
            activity?.let {
                if (!isWebViewOpen) {
                    // Create a FrameLayout to hold the WebView and TextView
                    overlayLayout = FrameLayout(it)

                    // Create toolbar height (56dp converted to pixels)
                    val toolbarHeightPx = (56 * it.resources.displayMetrics.density).toInt()

                    // Create a toolbar container at the top with close button
                    val toolbar = FrameLayout(it).apply {
                        setBackgroundColor(0xFF1A1A2E.toInt()) // Dark purple background
                        id = android.view.View.generateViewId()
                    }

                    // Create close button (X)
                    val closeButton = android.widget.ImageButton(it).apply {
                        // Use system close/cancel drawable
                        setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
                        setColorFilter(0xFFFFFFFF.toInt()) // White tint
                        setBackgroundColor(0x00000000) // Transparent background
                        setPadding(32, 16, 32, 16)
                        contentDescription = "Close"
                        setOnClickListener {
                            closeWebView()
                        }
                    }

                    // Add close button to toolbar (left side)
                    val closeButtonParams = FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.WRAP_CONTENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    ).apply {
                        gravity = android.view.Gravity.START or android.view.Gravity.CENTER_VERTICAL
                    }
                    toolbar.addView(closeButton, closeButtonParams)

                    // Add toolbar to overlay layout (at top)
                    val toolbarParams = FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        toolbarHeightPx
                    ).apply {
                        gravity = android.view.Gravity.TOP
                    }
                    overlayLayout?.addView(toolbar, toolbarParams)

                    // Create a WebView and configure it to behave as much like Chrome as possible
                    webView = WebView(it).apply {
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.javaScriptCanOpenWindowsAutomatically = true
                        settings.mediaPlaybackRequiresUserGesture = false
                        settings.loadsImagesAutomatically = true
                        settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                        settings.allowFileAccess = true
                        settings.setSupportZoom(true)
                        settings.builtInZoomControls = true
                        settings.displayZoomControls = false
                        settings.useWideViewPort = true
                        settings.loadWithOverviewMode = true
                        settings.databaseEnabled = true

                        // Allow third-party cookies (to make it similar to Chrome)
                        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)

                        // Set a custom WebViewClient to handle deep links, redirects, SSL, etc.
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                                val requestUrl = request?.url?.toString() ?: return false

                                // Handle decentraland:// scheme - close the WebView (auth callback)
                                if (requestUrl.startsWith("decentraland:")) {
                                    closeWebView()
                                    return true
                                }

                                // Handle all other non-HTTP(S) schemes as deep links
                                // This includes: wc:, metamask://, trust://, rainbow://, argent://, etc.
                                if (!requestUrl.startsWith("http://") && !requestUrl.startsWith("https://")) {
                                    handleDeepLink(it, requestUrl)
                                    return true
                                }

                                return false
                            }

                            override fun onReceivedSslError(view: WebView?, handler: android.webkit.SslErrorHandler?, error: android.net.http.SslError?) {
                                Log.e(pluginName, "Ssl error")
                                handler?.cancel()
                            }

                            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                                Log.d(pluginName, "Page loading started: $url")
                                super.onPageStarted(view, url, favicon)
                            }

                            override fun onPageFinished(view: WebView?, url: String?) {
                                Log.d(pluginName, "Page loading finished: $url")
                                super.onPageFinished(view, url)
                            }
                        }

                        loadUrl(url)
                    }

                    // Add the WebView to the FrameLayout (below the toolbar)
                    val webViewParams = FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    ).apply {
                        topMargin = toolbarHeightPx
                    }
                    overlayLayout?.addView(webView, webViewParams)

                    // If overlayText is not null or empty, create a TextView and add it
                    if (!overlayText.isNullOrEmpty()) {
                        val textView = TextView(it).apply {
                            text = overlayText
                            textSize = 18f
                            setPadding(16, 16, 16, 16)
                            setBackgroundColor(0x80000000.toInt()) // Semi-transparent background
                            setTextColor(0xFFFFFFFF.toInt()) // White text
                        }

                        val textViewLayoutParams = FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.WRAP_CONTENT,
                            FrameLayout.LayoutParams.WRAP_CONTENT
                        ).apply {
                            gravity = android.view.Gravity.CENTER_HORIZONTAL or android.view.Gravity.BOTTOM
                            bottomMargin = (it.resources.displayMetrics.heightPixels * 0.2).toInt() // Position 20% above bottom
                        }

                        overlayLayout?.addView(textView, textViewLayoutParams)
                    }

                    // Add the FrameLayout to the activity's layout
                    it.addContentView(
                        overlayLayout,
                        FrameLayout.LayoutParams(
                            FrameLayout.LayoutParams.MATCH_PARENT,
                            FrameLayout.LayoutParams.MATCH_PARENT
                        )
                    )

                    isWebViewOpen = true
                }
            } ?: Log.e(pluginName, "Activity is null, cannot open WebView.")
        }
    }


    @UsedByGodot
    fun closeWebView() {
        runOnUiThread {
            activity?.let {
                if (isWebViewOpen && overlayLayout != null) {
                    // Remove the overlay layout from the activity's layout
                    (overlayLayout?.parent as? FrameLayout)?.removeView(overlayLayout)
                    webView?.destroy()
                    webView = null
                    overlayLayout = null
                    isWebViewOpen = false
                }
            } ?: Log.e(pluginName, "Activity is null, cannot close WebView.")
        }
    }

    private fun isPackageAvailable(activity: Activity, packageName: String): Boolean {
        // First, check if the package supports Custom Tabs.
        val customTabsPackages = activity.packageManager.queryIntentServices(
            Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION),
            PackageManager.MATCH_ALL
        )
        if (customTabsPackages.any { resolveInfo -> resolveInfo.serviceInfo.packageName.equals(packageName, ignoreCase = true) }) {
            return true
        }

        // If the package does not support Custom Tabs, fallback to check if it is installed as a browser.
        return try {
            activity.packageManager.getPackageInfo(packageName, PackageManager.GET_ACTIVITIES)
            true
        } catch (e: PackageManager.NameNotFoundException) {
            false
        }
    }

    // Fastest core's max clock in MHz, or -1 when no cpufreq node is readable (some vendor
    // kernels hide them from apps).
    private fun getMaxCpuFreqMhz(): Int {
        var maxKhz = -1L
        val cores = File("/sys/devices/system/cpu").listFiles { f -> f.name.matches(Regex("cpu\\d+")) }
        cores?.forEach { core ->
            try {
                val khz = File(core, "cpufreq/cpuinfo_max_freq").readText().trim().toLong()
                if (khz > maxKhz) maxKhz = khz
            } catch (e: Exception) {
                // Unreadable core: skip it, the others may still report.
            }
        }
        return if (maxKhz > 0) (maxKhz / 1000).toInt() else -1
    }

    // Reflection fallback for chipset id on API < 31, where Build.SOC_MODEL doesn't exist yet.
    private fun getSystemProperty(key: String): String {
        return try {
            val clazz = Class.forName("android.os.SystemProperties")
            val method = clazz.getMethod("get", String::class.java)
            method.invoke(null, key) as String
        } catch (e: Exception) {
            ""
        }
    }

    @UsedByGodot
    fun getMobileDeviceInfo(): Dictionary {
        val info = Dictionary()

        activity?.let { ctx ->
            try {
                // Get total RAM
                val activityManager = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                val memInfo = ActivityManager.MemoryInfo()
                activityManager.getMemoryInfo(memInfo)
                val totalRamMB = memInfo.totalMem / (1024 * 1024)
                info["total_ram_mb"] = totalRamMB.toInt()

                // Device information (static)
                info["device_brand"] = Build.BRAND
                info["device_model"] = Build.MODEL
                info["os_version"] = "Android ${Build.VERSION.RELEASE}"

                // SoC (System on Chip) identification — used to match a device against the
                // Play Store exclusion / below-minspec chipset tables (#2936 / #2935).
                // Build.SOC_MODEL is API 31+; ro.board.platform (reflection) and Build.HARDWARE
                // are the fallbacks that also cover older devices.
                if (Build.VERSION.SDK_INT >= 31) {
                    info["soc_model"] = Build.SOC_MODEL ?: ""
                    info["soc_manufacturer"] = Build.SOC_MANUFACTURER ?: ""
                } else {
                    info["soc_model"] = ""
                    info["soc_manufacturer"] = ""
                }
                info["board_platform"] = getSystemProperty("ro.board.platform")
                info["hardware"] = Build.HARDWARE ?: ""

                // Android has no CPU-name API; the primary ABI ("arm64-v8a") is the closest
                // OS-reported description of the CPU.
                info["processor_type"] = Build.SUPPORTED_ABIS?.firstOrNull() ?: ""
                info["processor_max_freq_mhz"] = getMaxCpuFreqMhz()

                Log.d(pluginName, "Mobile device info collected successfully")
            } catch (e: Exception) {
                Log.e(pluginName, "Error collecting mobile device info: ${e.message}")
                // Return defaults on error
                info["device_brand"] = ""
                info["device_model"] = ""
                info["os_version"] = ""
                info["total_ram_mb"] = -1
                info["soc_model"] = ""
                info["soc_manufacturer"] = ""
                info["board_platform"] = ""
                info["hardware"] = ""
                info["processor_type"] = ""
                info["processor_max_freq_mhz"] = -1
            }
        } ?: run {
            Log.e(pluginName, "Activity is null, cannot collect device info")
        }

        return info
    }

    /**
     * Thermal + battery state only. Cheap (a sticky-intent read); safe to poll
     * from the game loop. `getMobileMetrics` adds PSS memory on top, and PSS is a
     * full /proc/self/smaps walk (~100 ms on a 2 GB process) — polling THAT every
     * 5 s from DynamicGraphics was a visible periodic frame hitch.
     */
    @UsedByGodot
    fun getThermalAndChargingState(): Dictionary {
        val metrics = Dictionary()
        activity?.let { ctx ->
            try {
                fillBatteryMetrics(ctx, metrics)
            } catch (e: Exception) {
                Log.e(pluginName, "Error collecting thermal state: ${e.message}")
                metrics["device_temperature_celsius"] = -1.0f
                metrics["thermal_state"] = "unknown"
                metrics["battery_percent"] = -1.0f
                metrics["charging_state"] = "unknown"
            }
        }
        return metrics
    }

    /**
     * Transport of the active network: "wifi", "cellular", "ethernet", "vpn", "other", or
     * "none" when offline; "" when it cannot be read. Wi-Fi and cellular win over VPN, which
     * also lists the transport under it.
     */
    @UsedByGodot
    fun getNetworkType(): String {
        val ctx = activity ?: return ""
        return try {
            val manager = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val capabilities = manager.activeNetwork?.let { manager.getNetworkCapabilities(it) }
                ?: return "none"
            when {
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                capabilities.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
                else -> "other"
            }
        } catch (e: Exception) {
            Log.e(pluginName, "Error reading the network type: ${e.message}")
            ""
        }
    }

    @UsedByGodot
    fun getMobileMetrics(): Dictionary {
        val metrics = Dictionary()

        activity?.let { ctx ->
            try {
                // Get fresh memory info using ActivityManager (updated each call)
                val activityManager = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                val memInfo = android.os.Debug.MemoryInfo()
                android.os.Debug.getMemoryInfo(memInfo)

                // For Godot apps, we need Native + Graphics + Code + Stack + Java heap
                // Using individual components gives us a fresh, accurate total
                val nativeHeapKB = memInfo.nativePss
                val dalvikHeapKB = memInfo.dalvikPss
                val otherPssKB = memInfo.otherPss

                val totalMemoryKB = nativeHeapKB + dalvikHeapKB + otherPssKB
                val totalMemoryMB = totalMemoryKB / 1024

                metrics["memory_usage"] = totalMemoryMB

                fillBatteryMetrics(ctx, metrics)

                Log.d(pluginName, "Mobile metrics collected successfully")
            } catch (e: Exception) {
                Log.e(pluginName, "Error collecting mobile metrics: ${e.message}")
                // Return defaults on error
                metrics["memory_usage"] = -1
                metrics["device_temperature_celsius"] = -1.0f
                metrics["thermal_state"] = "unknown"
                metrics["battery_percent"] = -1.0f
                metrics["charging_state"] = "unknown"
            }
        } ?: run {
            Log.e(pluginName, "Activity is null, cannot collect metrics")
        }

        return metrics
    }

    /** Battery temperature / thermal bucket / level / charging state from the sticky battery intent. */
    private fun fillBatteryMetrics(ctx: Context, metrics: Dictionary) {
                // Get battery information
                val batteryIntentFilter = IntentFilter(Intent.ACTION_BATTERY_CHANGED)
                val batteryStatus = ctx.registerReceiver(null, batteryIntentFilter)

                // Battery temperature (in tenths of a degree Celsius)
                val temperature = batteryStatus?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
                val temperatureCelsius = if (temperature > 0) temperature / 10.0f else -1.0f
                metrics["device_temperature_celsius"] = temperatureCelsius

                // Approximate thermal state based on temperature
                val thermalState = when {
                    temperatureCelsius < 0 -> "unknown"
                    temperatureCelsius < 40.0f -> "nominal"
                    temperatureCelsius < 45.0f -> "fair"
                    temperatureCelsius < 50.0f -> "serious"
                    else -> "critical"
                }
                metrics["thermal_state"] = thermalState

                // Battery level
                val batteryLevel = batteryStatus?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
                val batteryScale = batteryStatus?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
                val batteryPercent = if (batteryLevel >= 0 && batteryScale > 0) {
                    (batteryLevel.toFloat() / batteryScale.toFloat()) * 100.0f
                } else {
                    -1.0f
                }
                metrics["battery_percent"] = batteryPercent

                // Get charging state with detailed type information
                val plugged = batteryStatus?.getIntExtra(BatteryManager.EXTRA_PLUGGED, -1) ?: -1
                val status = batteryStatus?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1

                val chargingState = when {
                    status == BatteryManager.BATTERY_STATUS_FULL -> "full"
                    plugged == BatteryManager.BATTERY_PLUGGED_AC -> "plugged"
                    plugged == BatteryManager.BATTERY_PLUGGED_USB -> "usb"
                    plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
                    plugged > 0 -> "plugged"  // Any other charging type
                    plugged == 0 -> "unplugged"
                    else -> "unknown"
                }
                metrics["charging_state"] = chargingState
    }

    @UsedByGodot
    fun getLaunchIntentData(): Dictionary {
        val result = Dictionary()

        activity?.let { act ->
            val intent = act.intent
            val action = intent?.action
            val data = intent?.dataString

            result["action"] = action ?: ""
            result["data"] = data ?: ""
            result["extras"] = Dictionary()

            // Copy extras (if any)
            intent?.extras?.keySet()?.forEach { key ->
                intent.extras?.get(key)?.let { value ->
                    (result["extras"] as Dictionary)[key] = value.toString()
                }
            }

            // Clear intent data after reading to prevent re-processing the same
            // deep link when the app resumes from background
            if (data != null) {
                intent?.data = null
            }
        } ?: run {
            Log.e(pluginName, "Activity is null, cannot retrieve intent")
            result["error"] = "Activity is null"
        }

        return result
    }

    @UsedByGodot
    fun addCalendarEvent(
        title: String,
        description: String,
        startTimeMillis: Long,
        endTimeMillis: Long,
        location: String
    ): Boolean {
        val act = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot add calendar event")
            return false
        }

        // Check for calendar permissions
        val hasReadPermission = ContextCompat.checkSelfPermission(
            act,
            Manifest.permission.READ_CALENDAR
        ) == PackageManager.PERMISSION_GRANTED

        val hasWritePermission = ContextCompat.checkSelfPermission(
            act,
            Manifest.permission.WRITE_CALENDAR
        ) == PackageManager.PERMISSION_GRANTED

        // Request permissions if needed (Android 6.0+)
        if (!hasReadPermission || !hasWritePermission) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                ActivityCompat.requestPermissions(
                    act,
                    arrayOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR),
                    CALENDAR_PERMISSION_REQUEST_CODE
                )
                Log.d(pluginName, "Requesting calendar permissions")
                // Return false as permissions need to be granted first
                // User should call this function again after granting permissions
                return false
            }
        }

        try {
            // Create an intent to insert a calendar event
            val intent = Intent(Intent.ACTION_INSERT).apply {
                data = CalendarContract.Events.CONTENT_URI
                putExtra(CalendarContract.Events.TITLE, title)
                putExtra(CalendarContract.Events.DESCRIPTION, description)
                putExtra(CalendarContract.Events.EVENT_LOCATION, location)
                putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, startTimeMillis)
                putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endTimeMillis)
                // Allow user to select calendar and edit the event
                putExtra(CalendarContract.Events.AVAILABILITY, CalendarContract.Events.AVAILABILITY_BUSY)
            }

            // Launch the calendar app with the event details
            act.startActivity(intent)
            Log.d(pluginName, "Calendar event intent launched successfully")
            return true
        } catch (e: ActivityNotFoundException) {
            Log.e(pluginName, "No calendar app found: ${e.message}")
            showMessage("No calendar app found")
            return false
        } catch (e: Exception) {
            Log.e(pluginName, "Error adding calendar event: ${e.message}")
            return false
        }
    }

    @UsedByGodot
    fun shareText(text: String): Boolean {
        val act = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot share text")
            return false
        }

        try {
            val shareIntent = Intent().apply {
                action = Intent.ACTION_SEND
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, text)
            }

            val chooserIntent = Intent.createChooser(shareIntent, "Share via")
            act.startActivity(chooserIntent)
            Log.d(pluginName, "Share text intent launched successfully")
            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error sharing text: ${e.message}")
            return false
        }
    }

    @UsedByGodot
    fun shareTextWithImage(text: String, width: Int, height: Int, imageData: ByteArray): Boolean {
        val act = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot share text with image")
            return false
        }

        try {
            if (width <= 0 || height <= 0) {
                Log.e(pluginName, "Invalid image dimensions: ${width}x${height}")
                return false
            }

            if (imageData.size != width * height * 4) {
                Log.e(pluginName, "Invalid image data size. Expected ${width * height * 4}, got ${imageData.size}")
                return false
            }

            // Convert RGBA byte array to Android Bitmap
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)

            // Copy pixel data to Bitmap
            val pixels = IntArray(width * height)
            for (i in 0 until width * height) {
                val offset = i * 4
                val r = imageData[offset].toInt() and 0xFF
                val g = imageData[offset + 1].toInt() and 0xFF
                val b = imageData[offset + 2].toInt() and 0xFF
                val a = imageData[offset + 3].toInt() and 0xFF
                pixels[i] = (a shl 24) or (r shl 16) or (g shl 8) or b
            }
            bitmap.setPixels(pixels, 0, width, 0, 0, width, height)

            // Save bitmap to cache directory
            val cacheDir = act.cacheDir
            val imageFile = File(cacheDir, "share_image_${System.currentTimeMillis()}.png")
            FileOutputStream(imageFile).use { out ->
                bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
            }

            // Try to use FileProvider if configured, otherwise fall back to file URI
            val imageUri = try {
                androidx.core.content.FileProvider.getUriForFile(
                    act,
                    "${act.packageName}.fileprovider",
                    imageFile
                )
            } catch (e: IllegalArgumentException) {
                // FileProvider not configured, use file URI as fallback
                Log.w(pluginName, "FileProvider not configured, using file URI: ${e.message}")
                Uri.fromFile(imageFile)
            }

            val shareIntent = Intent().apply {
                action = Intent.ACTION_SEND
                type = "image/png"
                putExtra(Intent.EXTRA_TEXT, text)
                putExtra(Intent.EXTRA_STREAM, imageUri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            val chooserIntent = Intent.createChooser(shareIntent, "Share via")
            act.startActivity(chooserIntent)
            Log.d(pluginName, "Share text with image intent launched successfully")

            // Clean up the temporary file after a delay (let the share complete first)
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
                imageFile.delete()
            }, 5000)

            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error sharing text with image: ${e.message}")
            e.printStackTrace()
            return false
        }
    }

    // =============================================================================
    // LOCAL NOTIFICATIONS
    // =============================================================================

    /**
     * Request notification permission for Android 13+ (API 33+).
     * For older versions, returns true immediately as no runtime permission is needed.
     */
    @UsedByGodot
    fun requestNotificationPermission(): Boolean {
        val act = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot request notification permission")
            return false
        }

        // Android 13+ requires POST_NOTIFICATIONS runtime permission
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val hasPermission = ContextCompat.checkSelfPermission(
                act,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED

            if (!hasPermission) {
                ActivityCompat.requestPermissions(
                    act,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    NOTIFICATION_PERMISSION_REQUEST_CODE
                )
                Log.d(pluginName, "Requesting POST_NOTIFICATIONS permission")
                return false
            }
            return true
        }

        // For Android 12 and below, permission is automatically granted
        return true
    }

    /**
     * Receives the POST_NOTIFICATIONS dialog outcome. Godot forwards every Activity
     * permission result to all plugins via this hook, so requestNotificationPermission()
     * can return immediately and the actual user choice is reported asynchronously here.
     * Only then does GDScript record accept/reject — the prior synchronous bool always
     * read "not yet granted" and logged a spurious reject on every attempt.
     */
    override fun onMainRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>?,
        grantResults: IntArray?
    ) {
        if (requestCode != NOTIFICATION_PERMISSION_REQUEST_CODE) {
            return
        }
        val granted = grantResults != null &&
            grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        Log.d(pluginName, "POST_NOTIFICATIONS result: ${if (granted) "granted" else "denied"}")
        emitSignal("notification_permission_result", if (granted) "granted" else "denied")
    }

    // ==================== Photo Gallery Picker ====================
    //
    // Backs ImagePickerService.gd — lets the player attach a screenshot to a
    // bug report. Deliberately permissionless on every API level:
    //   API 33+ : MediaStore.ACTION_PICK_IMAGES, the system photo picker.
    //   API <33 : Intent.ACTION_OPEN_DOCUMENT (SAF), which also grants access
    //             to just the chosen document.
    // Neither needs READ_MEDIA_IMAGES / READ_EXTERNAL_STORAGE, so no runtime
    // permission dialog and no manifest change.
    //
    // registerForActivityResult() is not usable here: the Godot activity is
    // already STARTED by the time onGodotSetupCompleted() runs, and
    // registering after STARTED throws. Hence startActivityForResult plus the
    // onMainActivityResult hook below.

    // Longest edge and JPEG quality for the in-flight pick, captured at launch
    // so the result handler doesn't need them passed back through the Intent.
    private var pickImageMaxDimension: Int = 1920
    private var pickImageJpegQuality: Int = 85
    private var pickImageInFlight: Boolean = false

    /**
     * Opens the system photo picker. Always emits exactly one `image_picked`
     * signal: JPEG bytes with an empty error on success, an empty buffer with
     * "cancelled" when the user backs out, or a failure reason otherwise.
     *
     * @param maxDimension longest edge of the returned image in pixels (no upscaling)
     * @param jpegQuality  1..100
     */
    @UsedByGodot
    fun pickImageFromGallery(maxDimension: Int, jpegQuality: Int) {
        val act = activity ?: run {
            emitImagePicked(ByteArray(0), "no_activity")
            return
        }

        runOnUiThread {
            // GDScript guards against this too, but a dropped result would hang
            // an awaiter forever, so refuse here as well.
            if (pickImageInFlight) {
                emitImagePicked(ByteArray(0), "already_picking")
                return@runOnUiThread
            }

            pickImageMaxDimension = maxDimension
            pickImageJpegQuality = jpegQuality.coerceIn(1, 100)

            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                    type = "image/*"
                }
            } else {
                Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "image/*"
                }
            }

            try {
                pickImageInFlight = true
                act.startActivityForResult(intent, PICK_IMAGE_REQUEST_CODE)
            } catch (e: ActivityNotFoundException) {
                pickImageInFlight = false
                Log.e(pluginName, "No gallery picker available: ${e.message}")
                emitImagePicked(ByteArray(0), "no_picker_available")
            }
        }
    }

    override fun onMainActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != PICK_IMAGE_REQUEST_CODE) {
            return
        }
        pickImageInFlight = false

        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            Log.d(pluginName, "Gallery pick cancelled")
            emitImagePicked(ByteArray(0), "cancelled")
            return
        }

        val maxDimension = pickImageMaxDimension
        val quality = pickImageJpegQuality

        // Decoding a 12MP photo on the UI thread would drop frames; the URI
        // read permission survives for the lifetime of this activity, so a
        // plain background thread is enough.
        Thread {
            try {
                val bytes = decodePickedImage(uri, maxDimension, quality)
                if (bytes == null) {
                    emitImagePicked(ByteArray(0), "decode_failed")
                } else {
                    Log.d(pluginName, "Gallery pick decoded to ${bytes.size} bytes")
                    emitImagePicked(bytes, "")
                }
            } catch (e: Exception) {
                Log.e(pluginName, "Gallery pick failed: ${e.message}")
                emitImagePicked(ByteArray(0), "read_failed")
            }
        }.start()
    }

    /**
     * Reads the picked image, downscales it to `maxDimension`, applies the EXIF
     * rotation and re-encodes as JPEG. Returns null when the URI isn't a
     * decodable image.
     *
     * The bounds-only pass first so a large photo is never fully inflated:
     * inSampleSize gets it within 2x of the target before any pixels are
     * allocated, and the exact resize happens afterwards.
     */
    private fun decodePickedImage(uri: Uri, maxDimension: Int, quality: Int): ByteArray? {
        val resolver = activity?.contentResolver ?: return null

        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null
        }

        var sampleSize = 1
        if (maxDimension > 0) {
            var longest = maxOf(bounds.outWidth, bounds.outHeight)
            while (longest / 2 >= maxDimension) {
                longest /= 2
                sampleSize *= 2
            }
        }

        val decodeOptions = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        var bitmap = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, decodeOptions)
        } ?: return null

        // EXIF orientation is metadata, not baked into the pixels, so a photo
        // shot in landscape decodes sideways unless it is applied here.
        val rotation = resolver.openInputStream(uri)?.use { stream ->
            when (ExifInterface(stream).getAttributeInt(
                ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL
            )) {
                ExifInterface.ORIENTATION_ROTATE_90 -> 90f
                ExifInterface.ORIENTATION_ROTATE_180 -> 180f
                ExifInterface.ORIENTATION_ROTATE_270 -> 270f
                else -> 0f
            }
        } ?: 0f

        // Exact resize after sampling: inSampleSize only halves, so the bitmap
        // can still be up to 2x the requested longest edge.
        val longest = maxOf(bitmap.width, bitmap.height)
        if (maxDimension > 0 && longest > maxDimension) {
            val scale = maxDimension.toFloat() / longest
            val scaled = Bitmap.createScaledBitmap(
                bitmap,
                (bitmap.width * scale).toInt().coerceAtLeast(1),
                (bitmap.height * scale).toInt().coerceAtLeast(1),
                true
            )
            if (scaled != bitmap) {
                bitmap.recycle()
                bitmap = scaled
            }
        }

        if (rotation != 0f) {
            val matrix = Matrix().apply { postRotate(rotation) }
            val rotated = Bitmap.createBitmap(
                bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true
            )
            if (rotated != bitmap) {
                bitmap.recycle()
                bitmap = rotated
            }
        }

        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, out)
        bitmap.recycle()
        return out.toByteArray()
    }

    private fun emitImagePicked(bytes: ByteArray, error: String) {
        try {
            emitSignal("image_picked", bytes, error)
        } catch (e: Exception) {
            Log.w(pluginName, "emitSignal(image_picked) failed: ${e.message}")
        }
    }

    /**
     * Check if notification permission is granted.
     */
    @UsedByGodot
    fun hasNotificationPermission(): Boolean {
        val act = activity ?: return false

        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                act,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    /**
     * Create a notification channel (required for Android 8.0+).
     * This should be called before scheduling any notifications.
     */
    @UsedByGodot
    fun createNotificationChannel(
        channelId: String,
        channelName: String,
        channelDescription: String
    ): Boolean {
        val ctx = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot create notification channel")
            return false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val notificationManager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

                val channel = NotificationChannel(
                    channelId,
                    channelName,
                    NotificationManager.IMPORTANCE_DEFAULT
                ).apply {
                    description = channelDescription
                    enableVibration(true)
                    enableLights(true)
                }

                notificationManager.createNotificationChannel(channel)
                Log.d(pluginName, "Notification channel created: $channelId")
                return true
            } catch (e: Exception) {
                Log.e(pluginName, "Error creating notification channel: ${e.message}")
                return false
            }
        }

        // For Android 7.1 and below, channels are not needed
        return true
    }

    /**
     * Schedule a local notification to be displayed after a delay.
     *
     * @param notificationId Unique ID for this notification (used for cancellation)
     * @param title Notification title
     * @param body Notification body text
     * @param delaySeconds Delay in seconds before showing the notification
     * @return true if scheduled successfully, false otherwise
     */
    @UsedByGodot
    fun scheduleLocalNotification(
        notificationId: String,
        title: String,
        body: String,
        delaySeconds: Int
    ): Boolean {
        val ctx = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot schedule notification")
            return false
        }

        try {
            // Convert string ID to integer hash for Android
            val intId = notificationId.hashCode()

            // Fetch image blob and deep link from database if available
            val imageBlob = notificationDatabase?.getNotificationImageBlob(notificationId)
            val deepLink = notificationDatabase?.getNotificationDeepLink(notificationId) ?: ""

            Log.d(pluginName, "Scheduling notification: id=$notificationId, deepLink=$deepLink")

            // Create intent for NotificationReceiver
            val intent = Intent(ctx, NotificationReceiver::class.java).apply {
                action = NotificationReceiver.NOTIFICATION_ACTION
                putExtra(NotificationReceiver.EXTRA_NOTIFICATION_ID, intId)
                putExtra(NotificationReceiver.EXTRA_NOTIFICATION_STRING_ID, notificationId)
                putExtra(NotificationReceiver.EXTRA_TITLE, title)
                putExtra(NotificationReceiver.EXTRA_BODY, body)
                if (imageBlob != null) {
                    putExtra(NotificationReceiver.EXTRA_IMAGE_BLOB, imageBlob)
                }
                if (deepLink.isNotEmpty()) {
                    putExtra(NotificationReceiver.EXTRA_DEEP_LINK, deepLink)
                }
            }

            val pendingIntent = PendingIntent.getBroadcast(
                ctx,
                intId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            // Schedule with AlarmManager
            val alarmManager = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val triggerTimeMillis = System.currentTimeMillis() + (delaySeconds * 1000L)

            // Use setExactAndAllowWhileIdle for precise timing
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setExactAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    triggerTimeMillis,
                    pendingIntent
                )
            } else {
                alarmManager.setExact(
                    AlarmManager.RTC_WAKEUP,
                    triggerTimeMillis,
                    pendingIntent
                )
            }

            Log.d(pluginName, "Local notification scheduled: id=$notificationId (hash=$intId), delay=${delaySeconds}s, hasImage=${imageBlob != null}")
            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error scheduling local notification: ${e.message}")
            e.printStackTrace()
            return false
        }
    }

    /**
     * Cancel a scheduled local notification.
     *
     * @param notificationId The ID of the notification to cancel
     * @return true if cancelled successfully, false otherwise
     */
    @UsedByGodot
    fun cancelLocalNotification(notificationId: String): Boolean {
        val ctx = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot cancel notification")
            return false
        }

        try {
            val intId = notificationId.hashCode()

            // Cancel the pending alarm
            val intent = Intent(ctx, NotificationReceiver::class.java).apply {
                action = NotificationReceiver.NOTIFICATION_ACTION
            }

            val pendingIntent = PendingIntent.getBroadcast(
                ctx,
                intId,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )

            if (pendingIntent != null) {
                val alarmManager = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
                alarmManager.cancel(pendingIntent)
                pendingIntent.cancel()
                Log.d(pluginName, "Local notification cancelled: id=$notificationId (hash=$intId)")
            } else {
                Log.w(pluginName, "No pending notification found with id=$notificationId")
            }

            // Also remove from notification tray if already displayed
            val notificationManager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.cancel(intId)

            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error cancelling local notification: ${e.message}")
            return false
        }
    }

    /**
     * Cancel all scheduled local notifications.
     */
    @UsedByGodot
    fun cancelAllLocalNotifications(): Boolean {
        val ctx = activity ?: run {
            Log.e(pluginName, "Activity is null, cannot cancel all notifications")
            return false
        }

        try {
            // Clear all notifications from the notification tray
            val notificationManager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            notificationManager.cancelAll()

            Log.d(pluginName, "All local notifications cancelled")
            return true
        } catch (e: Exception) {
            Log.e(pluginName, "Error cancelling all local notifications: ${e.message}")
            return false
        }
    }

    // =============================================================================
    // DATABASE API - Unified notification queue management
    // =============================================================================

    /**
     * Insert or replace a notification in the database.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbInsertNotification(
        id: String,
        title: String,
        body: String,
        triggerTimestamp: Long,
        isScheduled: Int = 0,
        data: String = "",
        imageBase64: String = ""
    ): Boolean {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return false
        }

        // Convert base64 string to ByteArray if provided
        val imageBlob = if (imageBase64.isNotEmpty()) {
            try {
                android.util.Base64.decode(imageBase64, android.util.Base64.DEFAULT)
            } catch (e: Exception) {
                Log.e(pluginName, "Error decoding image base64: ${e.message}")
                null
            }
        } else {
            null
        }

        return db.insertNotification(
            id,
            title,
            body,
            triggerTimestamp,
            isScheduled,
            if (data.isEmpty()) null else data,
            imageBlob
        )
    }

    /**
     * Update notification fields in the database.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbUpdateNotification(id: String, updates: Dictionary): Boolean {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return false
        }

        return db.updateNotification(id, updates)
    }

    /**
     * Delete a notification from the database.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbDeleteNotification(id: String): Boolean {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return false
        }

        return db.deleteNotification(id)
    }

    /**
     * Query notifications from the database with filters.
     * Part of the unified database API (Phase 3).
     *
     * @param whereClause SQL WHERE clause, e.g. "is_scheduled = 0 AND trigger_timestamp > 1699564800"
     * @param orderBy SQL ORDER BY clause, e.g. "trigger_timestamp ASC"
     * @param limit Maximum results, or -1 for no limit
     */
    @UsedByGodot
    fun dbQueryNotifications(whereClause: String = "", orderBy: String = "", limit: Int = -1): Array<Dictionary> {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return emptyArray()
        }

        return db.queryNotifications(whereClause, orderBy, limit)
    }

    /**
     * Get count of notifications matching filter.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbCountNotifications(whereClause: String = ""): Int {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return 0
        }

        return db.countNotifications(whereClause)
    }

    /**
     * Clear expired notifications from the database.
     * Part of the unified database API (Phase 3).
     *
     * @param currentTimestamp Current Unix timestamp (seconds)
     * @return Number of deleted notifications
     */
    @UsedByGodot
    fun dbClearExpired(currentTimestamp: Long): Int {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return 0
        }

        return db.clearExpired(currentTimestamp)
    }

    /**
     * Mark a notification as scheduled/unscheduled in the database.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbMarkScheduled(id: String, isScheduled: Boolean): Boolean {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return false
        }

        return db.markScheduled(id, isScheduled)
    }

    /**
     * Get a single notification by ID from the database.
     * Part of the unified database API (Phase 3).
     */
    @UsedByGodot
    fun dbGetNotification(id: String): Dictionary {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return Dictionary()
        }

        return db.getNotification(id)
    }

    /**
     * Clear all notifications from the database.
     * Part of the unified database API (Phase 3).
     *
     * @return Number of deleted notifications
     */
    @UsedByGodot
    fun dbClearAll(): Int {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return 0
        }

        return db.clearAll()
    }

    // =============================================================================
    // OS NOTIFICATION API - Renamed methods for clarity
    // =============================================================================

    /**
     * Schedule a notification with the OS (AlarmManager).
     * This is the low-level OS API (Phase 3).
     */
    @UsedByGodot
    fun osScheduleNotification(
        notificationId: String,
        title: String,
        body: String,
        delaySeconds: Int
    ): Boolean {
        // This is the same as the existing scheduleLocalNotification
        return scheduleLocalNotification(notificationId, title, body, delaySeconds)
    }

    /**
     * Cancel a notification from the OS (AlarmManager).
     * This is the low-level OS API (Phase 3).
     */
    @UsedByGodot
    fun osCancelNotification(notificationId: String): Boolean {
        // This is the same as the existing cancelLocalNotification
        return cancelLocalNotification(notificationId)
    }

    /**
     * Get the image blob for a specific notification (as base64 string).
     * This is separate from queryNotifications() for performance.
     *
     * @param id Notification ID
     * @return Base64 encoded image data, or empty string if no image
     */
    @UsedByGodot
    fun dbGetNotificationImageBlob(id: String): String {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return ""
        }

        val imageBlob = db.getNotificationImageBlob(id) ?: return ""

        return try {
            android.util.Base64.encodeToString(imageBlob, android.util.Base64.DEFAULT)
        } catch (e: Exception) {
            Log.e(pluginName, "Error encoding image blob to base64: ${e.message}")
            ""
        }
    }

    /**
     * Get IDs of notifications currently scheduled with the OS.
     * Part of the unified OS API (Phase 3).
     *
     * Note: Android doesn't provide a direct way to query AlarmManager,
     * so we maintain a registry in the database via is_scheduled flag.
     */
    @UsedByGodot
    fun osGetScheduledIds(): Array<String> {
        val db = notificationDatabase ?: run {
            Log.e(pluginName, "Database not initialized")
            return emptyArray()
        }

        // Query notifications marked as scheduled
        val scheduled = db.queryNotifications("is_scheduled = 1", "", -1)
        return scheduled.map { it["id"].toString() }.toTypedArray()
    }

    // ==================== WalletConnect/Reown Methods ====================
    // Using Sign SDK directly (without AppKit Compose UI) for Godot compatibility

    // Additional state for Sign SDK
    private var wcSessionTopic: String = ""
    private var wcPairingUri: String = ""

    /**
     * Initialize WalletConnect/Reown Sign SDK with a project ID.
     * Get your project ID from https://dashboard.reown.com/
     *
     * @param projectId The WalletConnect project ID
     * @return true if initialization started successfully
     */
    @UsedByGodot
    fun walletConnectInit(projectId: String): Boolean {
        if (wcInitialized) {
            Log.d(pluginName, "WalletConnect already initialized")
            return true
        }

        wcProjectId = projectId
        wcConnectionState = "disconnected"
        wcErrorMessage = ""

        val act = activity ?: run {
            wcConnectionState = "error"
            wcErrorMessage = "Activity is null"
            Log.e(pluginName, "WalletConnect init failed: Activity is null")
            return false
        }

        try {
            val appMetaData = Core.Model.AppMetaData(
                name = "Decentraland",
                description = "Decentraland Explorer",
                url = "https://decentraland.org",
                icons = listOf("https://decentraland.org/images/decentraland.png"),
                redirect = "decentraland://walletconnect"
            )

            CoreClient.initialize(
                projectId = projectId,
                connectionType = ConnectionType.AUTOMATIC,
                application = act.application,
                metaData = appMetaData
            ) { error ->
                wcConnectionState = "error"
                wcErrorMessage = error.throwable.message ?: "Core init failed"
                Log.e(pluginName, "WalletConnect CoreClient init error: ${wcErrorMessage}")
            }

            // Initialize SignClient for dApp functionality
            val initParams = Sign.Params.Init(core = CoreClient)
            SignClient.initialize(initParams) { error ->
                wcConnectionState = "error"
                wcErrorMessage = error.throwable.message ?: "SignClient init failed"
                Log.e(pluginName, "WalletConnect SignClient init error: ${wcErrorMessage}")
            }

            // Set up dApp delegate for session events
            val dappDelegate = object : SignClient.DappDelegate {
                override fun onSessionApproved(approvedSession: Sign.Model.ApprovedSession) {
                    wcConnectionState = "connected"
                    wcSessionTopic = approvedSession.topic
                    // Extract address from CAIP-10 account string (e.g., "eip155:1:0x123...")
                    wcConnectedAddress = approvedSession.accounts.firstOrNull()?.split(":")?.lastOrNull() ?: ""
                    Log.d(pluginName, "WalletConnect session approved: $wcConnectedAddress")
                }

                override fun onSessionRejected(rejectedSession: Sign.Model.RejectedSession) {
                    wcConnectionState = "disconnected"
                    wcErrorMessage = rejectedSession.reason
                    Log.d(pluginName, "WalletConnect session rejected: ${rejectedSession.reason}")
                }

                override fun onSessionUpdate(updatedSession: Sign.Model.UpdatedSession) {
                    Log.d(pluginName, "WalletConnect session updated")
                }

                override fun onSessionExtend(session: Sign.Model.Session) {
                    Log.d(pluginName, "WalletConnect session extended")
                }

                override fun onSessionEvent(sessionEvent: Sign.Model.SessionEvent) {
                    Log.d(pluginName, "WalletConnect session event: ${sessionEvent.name}")
                }

                override fun onSessionDelete(deletedSession: Sign.Model.DeletedSession) {
                    wcConnectionState = "disconnected"
                    wcConnectedAddress = ""
                    wcSessionTopic = ""
                    Log.d(pluginName, "WalletConnect session deleted")
                }

                override fun onSessionRequestResponse(response: Sign.Model.SessionRequestResponse) {
                    when (val result = response.result) {
                        is Sign.Model.JsonRpcResponse.JsonRpcResult -> {
                            wcSignState = "success"
                            wcSignResult = result.result.toString()
                            Log.d(pluginName, "WalletConnect sign success: ${wcSignResult.take(20)}...")
                        }
                        is Sign.Model.JsonRpcResponse.JsonRpcError -> {
                            wcSignState = "error"
                            wcErrorMessage = result.message
                            Log.e(pluginName, "WalletConnect sign error: ${wcErrorMessage}")
                        }
                    }
                }

                override fun onProposalExpired(proposal: Sign.Model.ExpiredProposal) {
                    wcConnectionState = "disconnected"
                    wcErrorMessage = "Connection proposal expired"
                    wcPairingUri = ""
                    Log.d(pluginName, "WalletConnect proposal expired")
                }

                override fun onRequestExpired(request: Sign.Model.ExpiredRequest) {
                    wcSignState = "error"
                    wcErrorMessage = "Sign request expired"
                    Log.d(pluginName, "WalletConnect request expired")
                }

                override fun onConnectionStateChange(state: Sign.Model.ConnectionState) {
                    Log.d(pluginName, "WalletConnect connection state changed: ${state.isAvailable}")
                }

                override fun onError(error: Sign.Model.Error) {
                    wcErrorMessage = error.throwable.message ?: "Unknown error"
                    Log.e(pluginName, "WalletConnect error: ${wcErrorMessage}")
                }
            }

            SignClient.setDappDelegate(dappDelegate)
            wcInitialized = true
            Log.d(pluginName, "WalletConnect Sign SDK initialized with projectId: ${projectId.take(8)}...")
            return true
        } catch (e: Exception) {
            wcConnectionState = "error"
            wcErrorMessage = e.message ?: "Unknown error during initialization"
            Log.e(pluginName, "WalletConnect init exception: ${e.message}", e)
            return false
        }
    }

    /**
     * Create a new pairing and get the WalletConnect URI.
     * This URI can be used to connect via QR code or deep link.
     *
     * @return The WalletConnect URI (wc:...) or empty string on error
     */
    @UsedByGodot
    fun walletConnectCreatePairing(): String {
        if (!wcInitialized) {
            wcErrorMessage = "WalletConnect not initialized"
            Log.e(pluginName, wcErrorMessage)
            return ""
        }

        try {
            wcConnectionState = "connecting"
            wcPairingUri = ""

            // Define the namespaces we need (Ethereum mainnet with personal_sign)
            val namespaces = mapOf(
                "eip155" to Sign.Model.Namespace.Proposal(
                    chains = listOf("eip155:1"),  // Ethereum mainnet
                    methods = listOf("personal_sign", "eth_signTypedData", "eth_signTypedData_v4"),
                    events = listOf("chainChanged", "accountsChanged")
                )
            )

            // Create pairing first
            val pairing = CoreClient.Pairing.create { error ->
                wcErrorMessage = error.throwable.message ?: "Pairing creation failed"
                Log.e(pluginName, "WalletConnect pairing error: ${wcErrorMessage}")
            }

            if (pairing == null) {
                wcConnectionState = "error"
                wcErrorMessage = "Failed to create pairing"
                Log.e(pluginName, wcErrorMessage)
                return ""
            }

            val connectParams = Sign.Params.Connect(
                namespaces = namespaces,
                optionalNamespaces = null,
                properties = null,
                pairing = pairing
            )

            SignClient.connect(
                connect = connectParams,
                onSuccess = { uri ->
                    wcPairingUri = uri
                    Log.d(pluginName, "WalletConnect pairing created: ${uri.take(50)}...")
                },
                onError = { error ->
                    wcConnectionState = "error"
                    wcErrorMessage = error.throwable.message ?: "Connect failed"
                    Log.e(pluginName, "WalletConnect connect error: ${wcErrorMessage}")
                }
            )

            // Return the URI (may be empty if async hasn't completed yet)
            // Client should poll walletConnectGetPairingUri()
            return wcPairingUri
        } catch (e: Exception) {
            wcConnectionState = "error"
            wcErrorMessage = e.message ?: "Failed to create pairing"
            Log.e(pluginName, "WalletConnect createPairing error: ${wcErrorMessage}", e)
            return ""
        }
    }

    /**
     * Get the current pairing URI.
     *
     * @return The WalletConnect URI (wc:...) or empty string if not available
     */
    @UsedByGodot
    fun walletConnectGetPairingUri(): String {
        return wcPairingUri
    }

    /**
     * Open a wallet app with the WalletConnect URI.
     * Shows system chooser with all installed apps that can handle wc: URIs.
     *
     * @return true if MetaMask was opened
     */
    @UsedByGodot
    fun walletConnectOpenWallet(): Boolean {
        if (wcPairingUri.isEmpty()) {
            wcErrorMessage = "No pairing URI available. Call walletConnectCreatePairing first."
            Log.e(pluginName, wcErrorMessage)
            return false
        }

        val act = activity ?: run {
            wcErrorMessage = "Activity is null"
            Log.e(pluginName, wcErrorMessage)
            return false
        }

        try {
            // Open MetaMask directly with the WalletConnect URI
            val encodedUri = java.net.URLEncoder.encode(wcPairingUri, "UTF-8")
            val metamaskUri = "metamask://wc?uri=$encodedUri"
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(metamaskUri))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            act.startActivity(intent)
            Log.d(pluginName, "WalletConnect opened MetaMask with URI: ${wcPairingUri.take(50)}...")
            return true
        } catch (e: ActivityNotFoundException) {
            wcErrorMessage = "MetaMask is not installed. Please install MetaMask from the Play Store."
            Log.e(pluginName, wcErrorMessage)
            return false
        } catch (e: Exception) {
            wcErrorMessage = e.message ?: "Failed to open MetaMask"
            Log.e(pluginName, "WalletConnect openWallet error: ${wcErrorMessage}", e)
            return false
        }
    }

    /**
     * Disconnect the current WalletConnect session.
     *
     * @return true if disconnect was initiated
     */
    @UsedByGodot
    fun walletConnectDisconnect(): Boolean {
        if (!wcInitialized || wcSessionTopic.isEmpty()) {
            wcConnectionState = "disconnected"
            wcConnectedAddress = ""
            wcSessionTopic = ""
            return true
        }

        try {
            val disconnectParams = Sign.Params.Disconnect(sessionTopic = wcSessionTopic)
            SignClient.disconnect(disconnectParams) { error ->
                wcErrorMessage = error.throwable.message ?: "Disconnect failed"
                Log.e(pluginName, "WalletConnect disconnect error: ${wcErrorMessage}")
            }

            wcConnectionState = "disconnected"
            wcConnectedAddress = ""
            wcSessionTopic = ""
            wcSignState = "idle"
            wcSignResult = ""
            wcPairingUri = ""
            Log.d(pluginName, "WalletConnect disconnected")
            return true
        } catch (e: Exception) {
            wcErrorMessage = e.message ?: "Disconnect exception"
            Log.e(pluginName, "WalletConnect disconnect exception: ${wcErrorMessage}", e)
            return false
        }
    }

    /**
     * Request a personal_sign signature from the connected wallet.
     *
     * @param message The message to sign (for Decentraland login, this is the ephemeral message)
     * @return true if sign request was initiated
     */
    @UsedByGodot
    fun walletConnectRequestSign(message: String): Boolean {
        if (wcConnectionState != "connected") {
            wcErrorMessage = "Not connected to wallet"
            Log.e(pluginName, wcErrorMessage)
            return false
        }

        if (wcSessionTopic.isEmpty()) {
            wcErrorMessage = "No active session"
            Log.e(pluginName, wcErrorMessage)
            return false
        }

        if (wcConnectedAddress.isEmpty()) {
            wcErrorMessage = "No connected address"
            Log.e(pluginName, wcErrorMessage)
            return false
        }

        wcSignState = "pending"
        wcSignResult = ""
        wcErrorMessage = ""

        try {
            // personal_sign spec requires hex-encoded message: 0x + hex(utf8_bytes)
            // MetaMask will decode the hex back to UTF-8 bytes before signing with EIP-191
            val messageBytes = message.toByteArray(Charsets.UTF_8)
            val hexMessage = "0x" + messageBytes.joinToString("") { "%02x".format(it) }

            // For personal_sign, params are [hex_message, address]
            val params = listOf(hexMessage, wcConnectedAddress)
            val paramsJson = org.json.JSONArray(params).toString()

            val requestParams = Sign.Params.Request(
                sessionTopic = wcSessionTopic,
                method = "personal_sign",
                params = paramsJson,
                chainId = "eip155:1" // Ethereum mainnet
            )

            SignClient.request(requestParams) { error ->
                wcSignState = "error"
                wcErrorMessage = error.throwable.message ?: "Sign request failed"
                Log.e(pluginName, "WalletConnect sign request error: ${wcErrorMessage}")
            }

            Log.d(pluginName, "WalletConnect sign request initiated for message: ${message.take(50)}...")

            // Open wallet app to prompt user for signature
            walletConnectOpenWallet()

            return true
        } catch (e: Exception) {
            wcSignState = "error"
            wcErrorMessage = e.message ?: "Sign request exception"
            Log.e(pluginName, "WalletConnect sign request exception: ${wcErrorMessage}", e)
            return false
        }
    }

    /**
     * Get the current WalletConnect connection state.
     *
     * @return "disconnected", "connecting", "connected", or "error"
     */
    @UsedByGodot
    fun walletConnectGetConnectionState(): String {
        Log.d(pluginName, "walletConnectGetConnectionState called, returning: $wcConnectionState (topic: ${wcSessionTopic.take(10)}..., addr: $wcConnectedAddress)")
        return wcConnectionState
    }

    /**
     * Get the connected wallet address.
     *
     * @return The wallet address (0x...) or empty string if not connected
     */
    @UsedByGodot
    fun walletConnectGetAddress(): String {
        return wcConnectedAddress
    }

    /**
     * Get the current sign request state.
     *
     * @return "idle", "pending", "success", or "error"
     */
    @UsedByGodot
    fun walletConnectGetSignState(): String {
        return wcSignState
    }

    /**
     * Get the signature result from the last successful sign request.
     *
     * @return The signature hex string or empty string
     */
    @UsedByGodot
    fun walletConnectGetSignResult(): String {
        return wcSignResult
    }

    /**
     * Get the last error message from WalletConnect operations.
     *
     * @return The error message or empty string
     */
    @UsedByGodot
    fun walletConnectGetError(): String {
        return wcErrorMessage
    }

    /**
     * Reset the sign state to idle. Call this after processing a sign result.
     */
    @UsedByGodot
    fun walletConnectResetSignState() {
        wcSignState = "idle"
        wcSignResult = ""
        wcErrorMessage = ""
        Log.d(pluginName, "WalletConnect sign state reset")
    }

    /**
     * Check if WalletConnect is initialized.
     *
     * @return true if initialized
     */
    @UsedByGodot
    fun walletConnectIsInitialized(): Boolean {
        return wcInitialized
    }

    /**
     * Check for active sessions and recover connection state if found.
     * Call this after app resumes from background if connection state seems stuck.
     *
     * @return true if an active session was found and state was recovered
     */
    @UsedByGodot
    fun walletConnectCheckActiveSessions(): Boolean {
        if (!wcInitialized) {
            Log.e(pluginName, "walletConnectCheckActiveSessions: Not initialized")
            return false
        }

        try {
            val activeSessions = SignClient.getListOfActiveSessions()
            Log.d(pluginName, "walletConnectCheckActiveSessions: Found ${activeSessions.size} active sessions")

            if (activeSessions.isEmpty()) {
                return false
            }

            val session = activeSessions.first()
            val address = session.namespaces.values
                .flatMap { it.accounts }
                .firstOrNull()
                ?.split(":")
                ?.lastOrNull() ?: ""

            if (address.isEmpty()) {
                Log.w(pluginName, "walletConnectCheckActiveSessions: Session found but no address")
                return false
            }

            Log.d(pluginName, "walletConnectCheckActiveSessions: Recovered session - address: $address, topic: ${session.topic}")
            wcConnectionState = "connected"
            wcSessionTopic = session.topic
            wcConnectedAddress = address
            return true
        } catch (e: Exception) {
            Log.e(pluginName, "walletConnectCheckActiveSessions: Error: ${e.message}")
            return false
        }
    }

    companion object {
        private const val CALENDAR_PERMISSION_REQUEST_CODE = 1001
        private const val NOTIFICATION_PERMISSION_REQUEST_CODE = 1002
        private const val PICK_IMAGE_REQUEST_CODE = 1003
        // Debounce delay before resuming video playback after app returns to foreground
        private const val RESUME_DEBOUNCE_MS = 500L

        /**
         * The plugin instance, when one is running.
         *
         * DclFirebaseMessagingService is started by FCM and routinely runs with no Godot
         * process at all, so it cannot hold a plain reference. Weak so a dead instance can
         * still be collected; the token itself is persisted by PushTokenStore either way,
         * and a run that missed the signal picks it up from there on the next launch.
         */
        @Volatile
        private var liveInstance: java.lang.ref.WeakReference<GodotAndroidPlugin>? = null

        /** No-op when Godot isn't running. */
        fun notifyFcmTokenRefreshed(token: String) {
            liveInstance?.get()?.emitFcmTokenRefreshed(token)
        }
    }


    // ==================== ExoPlayer Methods ====================

    @UsedByGodot
    fun createExoPlayer(): Int {
        return try {
            val playerId = nextPlayerId++
            val act = activity ?: return -1

            var player: org.decentraland.godotexplorer.ExoPlayerWrapper? = null
            val latch = java.util.concurrent.CountDownLatch(1)

            runOnUiThread {
                try {
                    player = org.decentraland.godotexplorer.ExoPlayerWrapper(act, playerId)
                } catch (e: Exception) {
                    Log.e(pluginName, "Error creating ExoPlayer: ${e.message}", e)
                } finally {
                    latch.countDown()
                }
            }

            latch.await()

            val createdPlayer = player ?: return -1
            exoPlayers[playerId] = createdPlayer
            playerId
        } catch (e: Exception) {
            Log.e(pluginName, "Error creating ExoPlayer: ${e.message}", e)
            -1
        }
    }

    @UsedByGodot
    fun exoPlayerGetLastError(playerId: Int): String {
        return exoPlayers[playerId]?.getInitError() ?: "No error or player not found"
    }

    @UsedByGodot
    fun exoPlayerInitSurface(playerId: Int, width: Int, height: Int): Int {
        return exoPlayers[playerId]?.initializeSurface(width, height) ?: -1
    }

    @UsedByGodot
    fun exoPlayerSetSourceUrl(playerId: Int, url: String): Boolean {
        return exoPlayers[playerId]?.setSourceUrl(url) ?: false
    }

    @UsedByGodot
    fun exoPlayerSetSourceLocal(playerId: Int, filePath: String): Boolean {
        return exoPlayers[playerId]?.setSourceLocal(filePath) ?: false
    }

    @UsedByGodot
    fun exoPlayerPlay(playerId: Int) {
        exoPlayers[playerId]?.play()
    }

    @UsedByGodot
    fun exoPlayerPause(playerId: Int) {
        exoPlayers[playerId]?.pause()
    }

    @UsedByGodot
    fun exoPlayerStop(playerId: Int) {
        exoPlayers[playerId]?.stop()
    }

    @UsedByGodot
    fun exoPlayerSetPosition(playerId: Int, positionMs: Long) {
        exoPlayers[playerId]?.setPosition(positionMs)
    }

    @UsedByGodot
    fun exoPlayerGetPosition(playerId: Int): Long {
        return exoPlayers[playerId]?.getPosition() ?: 0L
    }

    @UsedByGodot
    fun exoPlayerGetDuration(playerId: Int): Long {
        return exoPlayers[playerId]?.getDuration() ?: 0L
    }

    @UsedByGodot
    fun exoPlayerIsPlaying(playerId: Int): Boolean {
        return exoPlayers[playerId]?.isPlaying() ?: false
    }

    @UsedByGodot
    fun exoPlayerGetVideoWidth(playerId: Int): Int {
        return exoPlayers[playerId]?.getVideoWidth() ?: 0
    }

    @UsedByGodot
    fun exoPlayerGetVideoHeight(playerId: Int): Int {
        return exoPlayers[playerId]?.getVideoHeight() ?: 0
    }

    @UsedByGodot
    fun exoPlayerHasVideoSizeChanged(playerId: Int): Boolean {
        return exoPlayers[playerId]?.hasVideoSizeChanged() ?: false
    }

    @UsedByGodot
    fun exoPlayerGetTextureWidth(playerId: Int): Int {
        return exoPlayers[playerId]?.getTextureWidth() ?: 0
    }

    @UsedByGodot
    fun exoPlayerGetTextureHeight(playerId: Int): Int {
        return exoPlayers[playerId]?.getTextureHeight() ?: 0
    }

    @UsedByGodot
    fun exoPlayerSetVolume(playerId: Int, volume: Float) {
        exoPlayers[playerId]?.setVolume(volume)
    }

    @UsedByGodot
    fun exoPlayerGetVolume(playerId: Int): Float {
        return exoPlayers[playerId]?.getVolume() ?: 1.0f
    }

    @UsedByGodot
    fun exoPlayerSetLooping(playerId: Int, loop: Boolean) {
        exoPlayers[playerId]?.setLooping(loop)
    }

    @UsedByGodot
    fun exoPlayerSetPlaybackRate(playerId: Int, rate: Float) {
        exoPlayers[playerId]?.setPlaybackRate(rate)
    }

    @UsedByGodot
    fun exoPlayerGetInfo(playerId: Int): String {
        return exoPlayers[playerId]?.getPlayerInfo() ?: "Player not found"
    }

    // ==================== ExoPlayer GPU Mode Methods ====================

    /**
     * Check if a new HardwareBuffer frame is available (GPU mode only).
     * @return true if a new frame is available for GPU texture update
     */
    @UsedByGodot
    fun exoPlayerHasNewHardwareBuffer(playerId: Int): Boolean {
        return exoPlayers[playerId]?.hasNewHardwareBuffer() ?: false
    }

    /**
     * Get the native AHardwareBuffer* pointer for the current frame (GPU mode only).
     * This pointer can be passed to Godot's ExternalTexture for zero-copy GPU rendering.
     *
     * After calling this, the frame is marked as consumed and exoPlayerHasNewHardwareBuffer()
     * will return false until a new frame arrives from the video decoder.
     *
     * @return native AHardwareBuffer* pointer as a long (0 if not available or not in GPU mode)
     */
    @UsedByGodot
    fun exoPlayerAcquireHardwareBufferPtr(playerId: Int): Long {
        val player = exoPlayers[playerId] ?: return 0L
        return if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            player.acquireHardwareBufferPtr()
        } else {
            0L
        }
    }

    @UsedByGodot
    fun exoPlayerRelease(playerId: Int): Boolean {
        val player = exoPlayers.remove(playerId) ?: return false
        player.release()
        return true
    }

    @UsedByGodot
    fun exoPlayerReleaseAll() {
        exoPlayers.values.forEach { it.release() }
        exoPlayers.clear()
    }

    // ==================== Memory Monitoring ====================

    /**
     * Get detailed memory information for the app.
     * Returns a Dictionary with memory stats in MB.
     */
    @UsedByGodot
    fun getMemoryInfo(): Dictionary {
        val dict = Dictionary()
        try {
            val activityManager = activity?.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            if (activityManager != null) {
                val memInfo = ActivityManager.MemoryInfo()
                activityManager.getMemoryInfo(memInfo)

                // System-wide memory
                dict["system_total_mb"] = memInfo.totalMem / (1024.0 * 1024.0)
                dict["system_available_mb"] = memInfo.availMem / (1024.0 * 1024.0)
                dict["system_low_memory"] = memInfo.lowMemory
                dict["system_threshold_mb"] = memInfo.threshold / (1024.0 * 1024.0)

                // App-specific memory (requires Debug.MemoryInfo)
                val pids = intArrayOf(android.os.Process.myPid())
                val processMemInfo = activityManager.getProcessMemoryInfo(pids)
                if (processMemInfo.isNotEmpty()) {
                    val appMem = processMemInfo[0]
                    // Total PSS (Proportional Set Size) - best measure of actual memory use
                    dict["app_total_pss_mb"] = appMem.totalPss / 1024.0
                    // Private dirty - memory that can't be shared
                    dict["app_private_dirty_mb"] = appMem.totalPrivateDirty / 1024.0
                    // Shared dirty - memory shared with other processes
                    dict["app_shared_dirty_mb"] = appMem.totalSharedDirty / 1024.0

                    // Native heap (C/C++ allocations including Godot engine)
                    dict["native_pss_mb"] = appMem.nativePss / 1024.0
                    dict["native_private_dirty_mb"] = appMem.nativePrivateDirty / 1024.0

                    // Dalvik/ART heap (Java/Kotlin objects)
                    dict["dalvik_pss_mb"] = appMem.dalvikPss / 1024.0
                    dict["dalvik_private_dirty_mb"] = appMem.dalvikPrivateDirty / 1024.0

                    // Graphics memory (GPU allocations, textures, etc.)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        // These are summaries that include GL, EGL, and Vulkan memory
                        dict["graphics_pss_mb"] = appMem.getMemoryStat("summary.graphics")?.toDouble()?.div(1024.0) ?: 0.0
                        dict["gl_pss_mb"] = appMem.getMemoryStat("summary.gl")?.toDouble()?.div(1024.0) ?: 0.0
                    }
                }

                // Runtime memory info
                val runtime = Runtime.getRuntime()
                dict["java_max_heap_mb"] = runtime.maxMemory() / (1024.0 * 1024.0)
                dict["java_total_heap_mb"] = runtime.totalMemory() / (1024.0 * 1024.0)
                dict["java_free_heap_mb"] = runtime.freeMemory() / (1024.0 * 1024.0)
                dict["java_used_heap_mb"] = (runtime.totalMemory() - runtime.freeMemory()) / (1024.0 * 1024.0)

                // Native heap from Debug
                dict["native_heap_size_mb"] = android.os.Debug.getNativeHeapSize() / (1024.0 * 1024.0)
                dict["native_heap_allocated_mb"] = android.os.Debug.getNativeHeapAllocatedSize() / (1024.0 * 1024.0)
                dict["native_heap_free_mb"] = android.os.Debug.getNativeHeapFreeSize() / (1024.0 * 1024.0)
            }
        } catch (e: Exception) {
            Log.e(pluginName, "Error getting memory info: ${e.message}")
            dict["error"] = e.message ?: "Unknown error"
        }
        return dict
    }

    // --- Process death diagnostics (Sentry exit reasons, memory trim) ---

    private val trimMemoryCallbacks = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
            emitSignal("memory_trim", level)
        }

        override fun onLowMemory() {
            emitSignal("memory_trim", ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
        }

        override fun onConfigurationChanged(newConfig: Configuration) {}
    }

    /**
     * Exits of this app's main process that are newer than the last [ackExitReasons] watermark,
     * newest first, as recorded by the OS (API 30+; empty below that). GDScript turns each one
     * into a Sentry event, so low-memory kills, ANRs and native crashes of the *previous* run
     * become one per-reason breakdown. Nothing is acked here: the caller acks once captured.
     *
     * On the very first call (no watermark yet) only the newest exit is returned, so a device
     * that updates to this build does not replay its whole history as a burst.
     */
    @UsedByGodot
    fun getPreviousExitReasons(): Array<Dictionary> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyArray()
        val act = activity ?: return emptyArray()
        val activityManager =
            act.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return emptyArray()
        val prefs = act.getSharedPreferences(EXIT_REASONS_PREFS, Context.MODE_PRIVATE)
        val hasWatermark = prefs.contains(EXIT_REASONS_ACK_KEY)
        val watermark = prefs.getLong(EXIT_REASONS_ACK_KEY, 0L)
        val out = mutableListOf<Dictionary>()
        try {
            val exits = activityManager.getHistoricalProcessExitReasons(act.packageName, 0, EXIT_REASONS_MAX)
            for (info in exits) {
                // The UID also lists sandboxed sub-processes (WebView, Play Integrity).
                if (info.processName != act.packageName) continue
                if (info.timestamp <= watermark) continue
                out.add(Dictionary().apply {
                    this["reason"] = exitReasonName(info.reason)
                    this["reason_code"] = info.reason
                    this["description"] = info.description ?: ""
                    this["timestamp"] = info.timestamp
                    this["pss_kb"] = info.pss
                    this["rss_kb"] = info.rss
                    this["importance"] = info.importance
                    this["status"] = info.status
                })
                if (!hasWatermark) break
            }
        } catch (e: Exception) {
            Log.w(pluginName, "getHistoricalProcessExitReasons failed: ${e.message}")
        }
        return out.toTypedArray()
    }

    /** Marks every exit with timestamp <= [timestampMs] as reported. */
    @UsedByGodot
    fun ackExitReasons(timestampMs: Long) {
        activity?.getSharedPreferences(EXIT_REASONS_PREFS, Context.MODE_PRIVATE)
            ?.edit()?.putLong(EXIT_REASONS_ACK_KEY, timestampMs)?.apply()
    }

    /**
     * Debug only (the GDScript side gates it to non-production builds): blocks the Android UI
     * thread so a real system ANR fires. Godot's main loop runs on the render thread, so
     * blocking it from GDScript never trips the ANR watchdog.
     */
    @UsedByGodot
    fun debugBlockUiThread(ms: Int) {
        runOnUiThread {
            try {
                Thread.sleep(ms.toLong())
            } catch (_: InterruptedException) {
            }
        }
    }

    private fun exitReasonName(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash"
        ApplicationExitInfo.REASON_ANR -> "anr"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
        ApplicationExitInfo.REASON_SIGNALED -> "signaled"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive_resource"
        ApplicationExitInfo.REASON_EXIT_SELF -> "exit_self"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "user_requested"
        ApplicationExitInfo.REASON_USER_STOPPED -> "user_stopped"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "dependency_died"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "initialization_failure"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "permission_change"
        ApplicationExitInfo.REASON_FREEZER -> "freezer"
        ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE -> "package_state_change"
        ApplicationExitInfo.REASON_PACKAGE_UPDATED -> "package_updated"
        else -> "other"
    }

    /**
     * Force a garbage collection (for testing memory leaks).
     * Note: This only suggests GC, doesn't guarantee immediate collection.
     */
    @UsedByGodot
    fun forceGarbageCollection() {
        System.gc()
        Runtime.getRuntime().gc()
    }

    /**
     * Get a formatted string summary of memory usage for display.
     */
    @UsedByGodot
    fun getMemorySummary(): String {
        val memInfo = getMemoryInfo()
        val sb = StringBuilder()
        sb.appendLine("=== ANDROID MEMORY ===")
        sb.appendLine("App Total PSS: %.1f MB".format(memInfo.getOrDefault("app_total_pss_mb", 0.0)))
        sb.appendLine("Native Heap: %.1f / %.1f MB".format(
            memInfo.getOrDefault("native_heap_allocated_mb", 0.0),
            memInfo.getOrDefault("native_heap_size_mb", 0.0)
        ))
        sb.appendLine("Java Heap: %.1f / %.1f MB".format(
            memInfo.getOrDefault("java_used_heap_mb", 0.0),
            memInfo.getOrDefault("java_max_heap_mb", 0.0)
        ))
        sb.appendLine("Graphics: %.1f MB".format(memInfo.getOrDefault("graphics_pss_mb", 0.0)))
        sb.appendLine("System Available: %.1f MB".format(memInfo.getOrDefault("system_available_mb", 0.0)))
        return sb.toString()
    }

    // Install Referrer state (volatile for cross-thread visibility from InstallReferrerClient callback)
    @Volatile private var installReferrerData: Dictionary? = null
    @Volatile private var installReferrerFetched = false

    /**
     * Fetches install referrer data from the Google Play Store.
     * This should be called once at app startup. The result is cached.
     * Returns a Dictionary with:
     *   - referrer: String (UTM params, e.g. "utm_source=youtube&utm_campaign=xyz")
     *   - click_timestamp: Long (seconds since epoch when the referrer click happened)
     *   - install_timestamp: Long (seconds since epoch when the install began)
     *   - google_play_instant: Boolean (whether the app was launched as a Google Play Instant app)
     *   - status: String ("ok", "pending", "error", "not_available")
     *   - error: String (error message if status is "error")
     */
    @UsedByGodot
    fun getInstallReferrer(): Dictionary {
        Log.i(pluginName, "[IR] getInstallReferrer() called - cached=${installReferrerData != null}, fetched=$installReferrerFetched")

        // Return cached data if already fetched
        installReferrerData?.let {
            Log.i(pluginName, "[IR] Returning cached data: status=${it["status"]}, referrer=${it["referrer"]}")
            return it
        }

        // If already in progress, return pending
        if (installReferrerFetched) {
            Log.i(pluginName, "[IR] Already fetching, returning pending")
            val pending = Dictionary()
            pending["status"] = "pending"
            return pending
        }

        installReferrerFetched = true
        Log.i(pluginName, "[IR] First call - starting connection")

        val act = activity
        Log.i(pluginName, "[IR] activity=$act")
        val ctx = act?.applicationContext
        Log.i(pluginName, "[IR] applicationContext=$ctx")
        if (ctx == null) {
            Log.e(pluginName, "[IR] Context is null - cannot start")
            val errorDict = Dictionary()
            errorDict["status"] = "error"
            errorDict["error"] = "Context is null"
            installReferrerData = errorDict
            return errorDict
        }

        try {
            Log.i(pluginName, "[IR] Building InstallReferrerClient...")
            val referrerClient = InstallReferrerClient.newBuilder(ctx).build()
            Log.i(pluginName, "[IR] Client built: $referrerClient. Calling startConnection()...")
            referrerClient.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    Log.i(pluginName, "[IR] onInstallReferrerSetupFinished: responseCode=$responseCode")
                    val result = Dictionary()
                    when (responseCode) {
                        InstallReferrerClient.InstallReferrerResponse.OK -> {
                            Log.i(pluginName, "[IR] Response OK - reading referrer")
                            try {
                                val response: ReferrerDetails = referrerClient.installReferrer
                                result["status"] = "ok"
                                result["referrer"] = response.installReferrer ?: ""
                                result["click_timestamp"] = response.referrerClickTimestampSeconds
                                result["install_timestamp"] = response.installBeginTimestampSeconds
                                result["google_play_instant"] = response.googlePlayInstantParam
                                Log.i(pluginName, "[IR] Install referrer fetched OK: '${response.installReferrer}', click_ts=${response.referrerClickTimestampSeconds}, install_ts=${response.installBeginTimestampSeconds}, instant=${response.googlePlayInstantParam}")
                            } catch (e: Exception) {
                                result["status"] = "error"
                                result["error"] = "Failed to read referrer: ${e.message}"
                                Log.e(pluginName, "[IR] Error reading install referrer", e)
                            }
                        }
                        InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED -> {
                            result["status"] = "not_available"
                            result["error"] = "Install referrer not supported on this device"
                            Log.w(pluginName, "[IR] FEATURE_NOT_SUPPORTED")
                        }
                        InstallReferrerClient.InstallReferrerResponse.SERVICE_UNAVAILABLE -> {
                            result["status"] = "not_available"
                            result["error"] = "Google Play Store service unavailable"
                            Log.w(pluginName, "[IR] SERVICE_UNAVAILABLE")
                        }
                        else -> {
                            result["status"] = "error"
                            result["error"] = "Unknown response code: $responseCode"
                            Log.e(pluginName, "[IR] Unknown response code: $responseCode")
                        }
                    }
                    installReferrerData = result
                    Log.i(pluginName, "[IR] installReferrerData set, status=${result["status"]}")
                    try {
                        referrerClient.endConnection()
                        Log.i(pluginName, "[IR] Connection ended")
                    } catch (e: Exception) {
                        Log.w(pluginName, "[IR] Error ending install referrer connection", e)
                    }
                }

                override fun onInstallReferrerServiceDisconnected() {
                    Log.w(pluginName, "[IR] onInstallReferrerServiceDisconnected called (data=${installReferrerData != null})")
                    if (installReferrerData == null) {
                        val result = Dictionary()
                        result["status"] = "error"
                        result["error"] = "Service disconnected before data was received"
                        installReferrerData = result
                        Log.w(pluginName, "[IR] Service disconnected prematurely - storing error")
                    }
                }
            })
            Log.i(pluginName, "[IR] startConnection() returned (async, waiting for callback)")
        } catch (e: Throwable) {
            // Catch Throwable (not just Exception) to also catch NoClassDefFoundError
            // which happens if the installreferrer library isn't bundled in the APK
            Log.e(pluginName, "[IR] Throwable in InstallReferrerClient setup: ${e.javaClass.name}: ${e.message}", e)
            val errorDict = Dictionary()
            errorDict["status"] = "error"
            errorDict["error"] = "Setup ${e.javaClass.simpleName}: ${e.message}"
            installReferrerData = errorDict
            return errorDict
        }

        val pending = Dictionary()
        pending["status"] = "pending"
        Log.i(pluginName, "[IR] Returning pending (callback will fire later)")
        return pending
    }

    // --- GA4F deferred deep link (issue #2670) ---
    //
    // Google Analytics for Firebase writes the ad group's deep link into a private
    // SharedPreferences file on first launch after an ad-driven install. The write is
    // asynchronous and races app startup, hence both a direct read ("already written") and a
    // change listener ("lands a moment later").

    private val deferredDeepLinkPrefsName = "google.analytics.deferred.deeplink.prefs"

    @Volatile private var deferredDeepLinkData: Dictionary? = null
    private var deferredDeepLinkStarted = false

    // Held in a field on purpose: SharedPreferences keeps only a weak reference to the
    // listener, so a local would be collected and the callback would never fire.
    private var deferredDeepLinkListener:
        android.content.SharedPreferences.OnSharedPreferenceChangeListener? = null

    private fun readDeferredDeepLinkPrefs(
        prefs: android.content.SharedPreferences
    ): Dictionary? {
        val link = prefs.getString("deeplink", null)
        if (link.isNullOrEmpty()) {
            return null
        }
        val result = Dictionary()
        result["status"] = "ok"
        result["deeplink"] = link
        // Stored as Double.doubleToRawLongBits(seconds), NOT as a number (play-services-
        // measurement-impl 22.3.0, zzqd.zzb): read as a plain Long a real click time comes
        // back as ~4.79e15. Decode the bits, then truncate to whole seconds like the referrer.
        val rawBits = prefs.getLong("timestamp", 0L)
        val clickSeconds = if (rawBits == 0L) 0L else Double.fromBits(rawBits).toLong()
        result["click_timestamp"] = clickSeconds
        return result
    }

    /**
     * Deferred deep link written by Google Analytics for Firebase, if any.
     *
     * Mirrors [getInstallReferrer]: the first call starts watching and returns
     * {status: "pending"}; later calls return the cached result. No "not_available" status —
     * GA4F cannot report the absence of a link, so an organic install stays "pending" forever
     * and the engine bounds its own wait (GA4F_WAIT in install_attribution.rs).
     */
    @UsedByGodot
    fun getDeferredDeepLink(): Dictionary {
        deferredDeepLinkData?.let { return it }

        val ctx = activity?.applicationContext
        if (ctx == null) {
            val errorDict = Dictionary()
            errorDict["status"] = "error"
            errorDict["error"] = "Context is null"
            return errorDict
        }

        try {
            val prefs = ctx.getSharedPreferences(
                deferredDeepLinkPrefsName,
                android.content.Context.MODE_PRIVATE
            )

            readDeferredDeepLinkPrefs(prefs)?.let {
                deferredDeepLinkData = it
                Log.i(pluginName, "[DDL] Deferred deep link already present")
                return it
            }

            if (!deferredDeepLinkStarted) {
                deferredDeepLinkStarted = true
                val listener = android.content.SharedPreferences
                    .OnSharedPreferenceChangeListener { changed, _ ->
                        // SharedPreferences dispatches listeners on the main thread, so an
                        // uncaught throw here takes the process down rather than surfacing as
                        // an error dict. The read touches a GMS-written value whose encoding
                        // is already surprising once, so it is not assumed to stay a Long.
                        try {
                            if (deferredDeepLinkData == null) {
                                readDeferredDeepLinkPrefs(changed)?.let {
                                    deferredDeepLinkData = it
                                    Log.i(pluginName, "[DDL] Deferred deep link arrived")
                                }
                            }
                        } catch (e: Throwable) {
                            Log.e(pluginName, "[DDL] Failed to read the deferred deep link", e)
                        }
                    }
                deferredDeepLinkListener = listener
                prefs.registerOnSharedPreferenceChangeListener(listener)
                Log.i(pluginName, "[DDL] Watching $deferredDeepLinkPrefsName for a deferred deep link")
            }
        } catch (e: Throwable) {
            Log.e(pluginName, "[DDL] Failed to read the deferred deep link prefs", e)
            val errorDict = Dictionary()
            errorDict["status"] = "error"
            errorDict["error"] = "${e.javaClass.simpleName}: ${e.message}"
            deferredDeepLinkData = errorDict
            return errorDict
        }

        val pending = Dictionary()
        pending["status"] = "pending"
        return pending
    }

    // --- Play Integrity (platform attestation for /sign-message) ---

    /**
     * Request an integrity token bound to the SHA256 of the request body the
     * caller is about to send. The token is delivered asynchronously via the
     * `play_integrity_token_ready(token, error)` signal — `error` is "" on
     * success, otherwise `token` is "".
     *
     * `requestHashB64` is `base64(SHA256(rawBody))` (standard base64, with or
     * without padding — the backend normalizes). The GDScript side is
     * responsible for hashing the exact bytes the HTTP layer will send.
     */
    @UsedByGodot
    fun requestPlayIntegrityToken(requestHashB64: String) {
        val ctx = activity?.applicationContext ?: run {
            Log.w(pluginName, "[PlayIntegrity] applicationContext null — cannot start")
            emitSignal("play_integrity_token_ready", "", "applicationContext not ready")
            return
        }
        try {
            val manager = IntegrityManagerFactory.create(ctx)
            val request = IntegrityTokenRequest.builder()
                .setNonce(requestHashB64)
                .build()
            val task = manager.requestIntegrityToken(request)
            task.addOnSuccessListener { response ->
                val token = response?.token() ?: ""
                if (token.isEmpty()) {
                    Log.w(pluginName, "[PlayIntegrity] success but empty token")
                    emitSignal("play_integrity_token_ready", "", "empty integrity token")
                } else {
                    Log.i(pluginName, "[PlayIntegrity] token ready (len=${token.length})")
                    emitSignal("play_integrity_token_ready", token, "")
                }
            }
            task.addOnFailureListener { e ->
                Log.w(pluginName, "[PlayIntegrity] failure: ${e.message}", e)
                emitSignal("play_integrity_token_ready", "", "${e.javaClass.simpleName}: ${e.message}")
            }
        } catch (e: Throwable) {
            Log.e(pluginName, "[PlayIntegrity] setup error: ${e.javaClass.name}: ${e.message}", e)
            emitSignal("play_integrity_token_ready", "", "${e.javaClass.simpleName}: ${e.message}")
        }
    }

    // --- Device anchor (Android ID / SSAID) ---

    /**
     * Returns the Android ID (SSAID) for this app on this device. Scoped per
     * (signing key, user, device) since Android O — survives uninstall as
     * long as the APK signature stays stable.
     *
     * Returns `""` when SSAID is unavailable or matches the well-known buggy
     * value `9774d56d682e549c` (some pre-Oreo OEMs hardcoded that for many
     * devices). The caller should fall back to its own UUID storage in that
     * case.
     */
    @UsedByGodot
    fun getDeviceAnchorId(): String {
        val ctx = activity?.applicationContext ?: run {
            Log.w(pluginName, "[DeviceAnchor] applicationContext null — cannot read SSAID")
            return ""
        }
        return try {
            val ssaid = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID) ?: ""
            if (ssaid.isEmpty() || ssaid.equals("9774d56d682e549c", ignoreCase = true)) {
                Log.w(pluginName, "[DeviceAnchor] SSAID unavailable or matches known-bug value")
                ""
            } else {
                Log.i(pluginName, "[DeviceAnchor] SSAID resolved (len=${ssaid.length})")
                ssaid
            }
        } catch (e: Throwable) {
            Log.e(pluginName, "[DeviceAnchor] failed to read SSAID: ${e.message}", e)
            ""
        }
    }


    // --- Play In-App Review (issue #2739) ---
    //
    // Delegated to InAppReview so that NO Play Core type appears in any method signature on this
    // class. GodotPlugin.onRegisterPluginWithGodotNative reflects over getDeclaredMethods() here
    // at registration, which resolves every parameter type; an unresolvable one throws
    // NoClassDefFoundError on the Vulkan thread and kills the app at boot. Keep these two
    // entry points primitive-only.

    private val inAppReview = InAppReview(pluginName)

    /** Warm the review request ahead of the trigger moment. See InAppReview.prewarm. */
    @UsedByGodot
    fun prewarmInAppReview() {
        val act = activity ?: run {
            Log.w(pluginName, "[InAppReview] activity null - cannot prewarm")
            return
        }
        inAppReview.prewarm(act)
    }

    /**
     * Launch the native review card. Always completes with `in_app_review_finished(error)` — ""
     * when the flow ran. Never reports whether the user actually rated; Play does not say.
     */
    @UsedByGodot
    fun launchInAppReview() {
        val act = activity ?: run {
            Log.w(pluginName, "[InAppReview] activity null - cannot launch")
            emitSignal("in_app_review_finished", "activity not ready")
            return
        }
        inAppReview.launch(act) { error -> emitSignal("in_app_review_finished", error) }
    }

}
