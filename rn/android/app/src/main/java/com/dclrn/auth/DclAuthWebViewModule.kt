package com.dclrn.auth

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.util.Log
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.Toast
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * WalletConnect sign-in in a WebView over the activity, as 1.x did: a Custom Tab is closed when the
 * app returns from the wallet, before the page gets the signature. `decentraland:` comes back here.
 */
class DclAuthWebViewModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  private var overlay: FrameLayout? = null
  private var webView: WebView? = null

  override fun getName() = "DclAuthWebView"

  @ReactMethod
  fun open(url: String) {
    val activity =
        context.currentActivity
            ?: run {
              Log.e(TAG, "no activity to open $url")
              return
            }
    activity.runOnUiThread {
      if (overlay != null) return@runOnUiThread
      val toolbarHeight = (56 * activity.resources.displayMetrics.density).toInt()
      val layout = FrameLayout(activity)
      val toolbar = FrameLayout(activity).apply { setBackgroundColor(0xFF1A1A2E.toInt()) }
      val close =
          ImageButton(activity).apply {
            setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
            setColorFilter(0xFFFFFFFF.toInt())
            setBackgroundColor(0x00000000)
            setPadding(32, 16, 32, 16)
            contentDescription = "Close"
            setOnClickListener { close() }
          }
      toolbar.addView(
          close,
          FrameLayout.LayoutParams(
                  FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.MATCH_PARENT)
              .apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL })
      layout.addView(
          toolbar,
          FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, toolbarHeight).apply {
            gravity = Gravity.TOP
          })

      val view =
          WebView(activity).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.loadsImagesAutomatically = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.databaseEnabled = true
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webViewClient =
                object : WebViewClient() {
                  override fun shouldOverrideUrlLoading(
                      view: WebView?,
                      request: WebResourceRequest?
                  ): Boolean {
                    val target = request?.url?.toString() ?: return false
                    if (target.startsWith("decentraland:")) {
                      close()
                      openLink(activity, target, ownApp = true)
                      return true
                    }
                    if (!target.startsWith("http://") && !target.startsWith("https://")) {
                      openLink(activity, target, ownApp = false)
                      return true
                    }
                    return false
                  }

                  override fun onReceivedSslError(
                      view: WebView?,
                      handler: SslErrorHandler?,
                      error: SslError?
                  ) {
                    Log.e(TAG, "SSL error on the sign-in page")
                    handler?.cancel()
                  }

                  override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    Log.d(TAG, "page started: $url")
                    super.onPageStarted(view, url, favicon)
                  }
                }
            // Back walks the page's history, then leaves the sign-in page.
            isFocusableInTouchMode = true
            setOnKeyListener { _, keyCode, event ->
              if (keyCode != KeyEvent.KEYCODE_BACK || event.action != KeyEvent.ACTION_UP) {
                return@setOnKeyListener keyCode == KeyEvent.KEYCODE_BACK
              }
              if (canGoBack()) goBack() else close()
              true
            }
            loadUrl(url)
          }
      layout.addView(
          view,
          FrameLayout.LayoutParams(
                  FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
              .apply { topMargin = toolbarHeight })
      activity.addContentView(
          layout,
          FrameLayout.LayoutParams(
              FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
      view.requestFocus(View.FOCUS_DOWN)
      overlay = layout
      webView = view
    }
  }

  @ReactMethod
  fun close() {
    val activity = context.currentActivity ?: return
    activity.runOnUiThread {
      overlay?.let { (it.parent as? FrameLayout)?.removeView(it) }
      webView?.destroy()
      webView = null
      overlay = null
    }
  }

  private fun openLink(activity: Activity, url: String, ownApp: Boolean) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
    if (ownApp) intent.setPackage(activity.packageName)
    try {
      activity.startActivity(intent)
    } catch (e: ActivityNotFoundException) {
      Log.e(TAG, "no app for $url: $e")
      Toast.makeText(activity, "No application found to handle this link", Toast.LENGTH_LONG)
          .show()
    }
  }

  private companion object {
    const val TAG = "DclAuthWebView"
  }
}
