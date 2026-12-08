package com.dclrn.auth

import android.app.Application
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.reown.android.Core
import com.reown.android.CoreClient
import com.reown.android.relay.ConnectionType
import com.reown.sign.client.Sign
import com.reown.sign.client.SignClient
import java.net.URLEncoder
import org.json.JSONArray

/**
 * MetaMask sign-in over WalletConnect (Reown Sign SDK), as 1.x's Android plugin: no web page. The
 * app pairs with MetaMask, then asks it to `personal_sign` the core's message.
 */
class DclWalletConnectModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context), LifecycleEventListener {

  private var pending: Promise? = null
  private var message = ""
  private var pairingUri = ""
  private var sessionTopic = ""
  private var address = ""
  private var signRequested = false

  init {
    context.addLifecycleEventListener(this)
  }

  override fun getName() = "DclWalletConnect"

  /** Resolves `{address, signature}` once MetaMask signed `message`; rejects with a short code. */
  @ReactMethod
  fun signIn(message: String, promise: Promise) {
    settle { it.reject("cancelled", "Replaced by a new sign-in") }
    synchronized(this) {
      pending = promise
      this.message = message
      pairingUri = ""
      sessionTopic = ""
      address = ""
      signRequested = false
    }
    try {
      startClient()
      val pairing =
          CoreClient.Pairing.create { fail("pairing_failed", it.throwable.message) } ?: return
      SignClient.connect(
          connect =
              Sign.Params.Connect(
                  namespaces = NAMESPACES,
                  optionalNamespaces = null,
                  properties = null,
                  pairing = pairing),
          onSuccess = { uri ->
            pairingUri = uri
            // The relay needs a moment to register the pairing before MetaMask looks it up.
            Handler(Looper.getMainLooper()).postDelayed({ openMetaMask() }, PAIRING_DELAY_MS)
          },
          onError = { fail("connect_failed", it.throwable.message) })
    } catch (e: Exception) {
      fail("init_failed", e.message)
    }
  }

  @ReactMethod
  fun cancel() {
    settle { it.reject("cancelled", "Sign-in cancelled") }
    val topic = sessionTopic
    if (topic.isNotEmpty()) {
      SignClient.disconnect(Sign.Params.Disconnect(sessionTopic = topic)) {
        Log.w(TAG, "disconnect failed: ${it.throwable.message}")
      }
    }
  }

  // The approval can land while the app is in the background and its callback be missed; the
  // session is there on return.
  override fun onHostResume() {
    if (pending == null || sessionTopic.isNotEmpty() || pairingUri.isEmpty()) return
    val session =
        try {
          SignClient.getListOfActiveSessions().firstOrNull()
        } catch (e: Exception) {
          Log.w(TAG, "active sessions unavailable: ${e.message}")
          null
        } ?: return
    val account =
        session.namespaces.values.flatMap { it.accounts }.firstOrNull()?.split(":")?.lastOrNull()
    if (!account.isNullOrEmpty()) approved(session.topic, account)
  }

  override fun onHostPause() {}

  override fun onHostDestroy() {}

  private fun startClient() {
    // The SDK is process-wide; a module made again (a JS reload) only takes over its events.
    if (initialized) {
      SignClient.setDappDelegate(delegate)
      return
    }
    CoreClient.initialize(
        projectId = PROJECT_ID,
        connectionType = ConnectionType.AUTOMATIC,
        application = context.applicationContext as Application,
        metaData =
            Core.Model.AppMetaData(
                name = "Decentraland",
                description = "Decentraland Explorer",
                url = "https://decentraland.org",
                icons = listOf("https://decentraland.org/images/decentraland.png"),
                redirect = "decentraland://walletconnect")) {
          fail("init_failed", it.throwable.message)
        }
    SignClient.initialize(Sign.Params.Init(core = CoreClient)) {
      fail("init_failed", it.throwable.message)
    }
    SignClient.setDappDelegate(delegate)
    initialized = true
  }

  private fun approved(topic: String, account: String) {
    synchronized(this) {
      if (signRequested) return
      signRequested = true
      sessionTopic = topic
      address = account
    }
    // personal_sign takes the message as 0x-prefixed hex of its UTF-8 bytes, then the address.
    val hex = "0x" + message.toByteArray(Charsets.UTF_8).joinToString("") { "%02x".format(it) }
    SignClient.request(
        request =
            Sign.Params.Request(
                sessionTopic = topic,
                method = "personal_sign",
                params = JSONArray(listOf(hex, account)).toString(),
                chainId = CHAIN),
        onError = { fail("sign_failed", it.throwable.message) })
    openMetaMask()
  }

  private fun openMetaMask() {
    val activity = context.currentActivity ?: return fail("no_activity", null)
    val uri = "metamask://wc?uri=" + URLEncoder.encode(pairingUri, "UTF-8")
    try {
      activity.startActivity(
          Intent(Intent.ACTION_VIEW, Uri.parse(uri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (e: ActivityNotFoundException) {
      fail("metamask_missing", "MetaMask is not installed")
    }
  }

  private fun fail(code: String, detail: String?) {
    Log.e(TAG, "$code: $detail")
    settle { it.reject(code, detail ?: code) }
  }

  private fun settle(block: (Promise) -> Unit) {
    val promise = synchronized(this) { pending.also { pending = null } } ?: return
    block(promise)
  }

  private val delegate =
      object : SignClient.DappDelegate {
        override fun onSessionApproved(approvedSession: Sign.Model.ApprovedSession) {
          val account = approvedSession.accounts.firstOrNull()?.split(":")?.lastOrNull()
          if (account.isNullOrEmpty()) fail("no_account", null)
          else approved(approvedSession.topic, account)
        }

        override fun onSessionRejected(rejectedSession: Sign.Model.RejectedSession) =
            fail("rejected", rejectedSession.reason)

        override fun onSessionRequestResponse(response: Sign.Model.SessionRequestResponse) {
          when (val result = response.result) {
            is Sign.Model.JsonRpcResponse.JsonRpcResult ->
                settle {
                  it.resolve(
                      Arguments.createMap().apply {
                        putString("address", address)
                        putString("signature", result.result.toString())
                      })
                }
            is Sign.Model.JsonRpcResponse.JsonRpcError -> fail("rejected", result.message)
          }
        }

        override fun onProposalExpired(proposal: Sign.Model.ExpiredProposal) =
            fail("expired", "Connection proposal expired")

        override fun onRequestExpired(request: Sign.Model.ExpiredRequest) =
            fail("expired", "Sign request expired")

        override fun onSessionUpdate(updatedSession: Sign.Model.UpdatedSession) {}

        override fun onSessionExtend(session: Sign.Model.Session) {}

        override fun onSessionEvent(sessionEvent: Sign.Model.SessionEvent) {}

        override fun onSessionDelete(deletedSession: Sign.Model.DeletedSession) {}

        override fun onConnectionStateChange(state: Sign.Model.ConnectionState) {}

        override fun onError(error: Sign.Model.Error) {
          Log.e(TAG, "WalletConnect error: ${error.throwable.message}")
        }
      }

  private companion object {
    const val TAG = "DclWalletConnect"
    // 1.x's WalletConnect (Reown) project.
    const val PROJECT_ID = "71f57f4190df9de6326bd07de6c40dcc"
    const val CHAIN = "eip155:1"
    const val PAIRING_DELAY_MS = 500L
    val NAMESPACES =
        mapOf(
            "eip155" to
                Sign.Model.Namespace.Proposal(
                    chains = listOf(CHAIN),
                    methods = listOf("personal_sign", "eth_signTypedData", "eth_signTypedData_v4"),
                    events = listOf("chainChanged", "accountsChanged")))
    @Volatile var initialized = false
  }
}
