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

  // Written from the relay's callbacks and the RN thread, read on the main thread.
  @Volatile private var pending: Promise? = null
  @Volatile private var message = ""
  @Volatile private var pairingTopic = ""
  @Volatile private var pairingUri = ""
  @Volatile private var sessionTopic = ""
  @Volatile private var address = ""
  @Volatile private var signRequested = false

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
      pairingTopic = ""
      pairingUri = ""
      sessionTopic = ""
      address = ""
      signRequested = false
    }
    try {
      startClient()
      val pairing =
          CoreClient.Pairing.create { fail("pairing_failed", it.throwable.message) }
              ?: return fail("pairing_failed", null)
      pairingTopic = pairing.topic
      SignClient.connect(
          connect =
              Sign.Params.Connect(
                  namespaces = NAMESPACES,
                  optionalNamespaces = null,
                  properties = null,
                  pairing = pairing),
          onSuccess = { uri ->
            pairingUri = uri
            Log.d(TAG, "paired ${pairing.topic.take(8)}, opening MetaMask")
            // The relay needs a moment to register the pairing before MetaMask looks it up.
            main.postDelayed(
                {
                  if (pending != null && pairingTopic == pairing.topic) {
                    openMetaMask()
                    watchApproval(pairing.topic)
                  }
                },
                PAIRING_DELAY_MS)
          },
          onError = { fail("connect_failed", it.throwable.message) })
    } catch (e: Exception) {
      initialized = false
      fail("init_failed", e.message)
    }
  }

  @ReactMethod
  fun cancel() {
    settle { it.reject("cancelled", "Sign-in cancelled") }
    disconnect(sessionTopic)
  }

  override fun onHostResume() {
    adoptSession()
  }

  // The approval can reach the store while the app is in the background and its callback be
  // missed, so the attempt also looks for its session until it has one, as 1.x polled.
  private fun watchApproval(pairing: String) {
    main.postDelayed(
        {
          if (pending != null && !signRequested && pairingTopic == pairing) {
            adoptSession()
            watchApproval(pairing)
          }
        },
        WATCH_MS)
  }

  /** Only this attempt's pairing counts, never an older session. */
  private fun adoptSession() {
    val pairing = pairingTopic
    if (pending == null || signRequested || pairing.isEmpty()) return
    val session =
        try {
          SignClient.getListOfActiveSessions().firstOrNull { it.pairingTopic == pairing }
        } catch (e: Exception) {
          Log.w(TAG, "active sessions unavailable: ${e.message}")
          null
        } ?: return
    val account =
        session.namespaces.values.flatMap { it.accounts }.firstOrNull()?.split(":")?.lastOrNull()
    Log.d(TAG, "found the session of ${pairing.take(8)}")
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
    initialized = true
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
          initialized = false
          fail("init_failed", it.throwable.message)
        }
    SignClient.initialize(Sign.Params.Init(core = CoreClient)) {
      initialized = false
      fail("init_failed", it.throwable.message)
    }
    SignClient.setDappDelegate(delegate)
  }

  private fun approved(topic: String, account: String) {
    synchronized(this) {
      if (pending == null || signRequested) return
      signRequested = true
      sessionTopic = topic
      address = account
    }
    Log.d(TAG, "approved, requesting the signature")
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
    // Only brings MetaMask to the front for the signature prompt, as 1.x did.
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

  private fun disconnect(topic: String) {
    if (topic.isEmpty()) return
    SignClient.disconnect(Sign.Params.Disconnect(sessionTopic = topic)) {
      Log.w(TAG, "disconnect failed: ${it.throwable.message}")
    }
  }

  private fun fail(code: String, detail: String?) {
    if (code in EXPECTED) Log.w(TAG, "$code: $detail") else Log.e(TAG, "$code: $detail")
    settle { it.reject(code, detail ?: code) }
  }

  private fun settle(block: (Promise) -> Unit) {
    val promise = synchronized(this) { pending.also { pending = null } } ?: return
    block(promise)
  }

  private val main = Handler(Looper.getMainLooper())

  private val delegate =
      object : SignClient.DappDelegate {
        override fun onSessionApproved(approvedSession: Sign.Model.ApprovedSession) {
          // A late approval of a replaced attempt must not sign this one in.
          val pairing = SignClient.getActiveSessionByTopic(approvedSession.topic)?.pairingTopic
          Log.d(TAG, "session approved for ${pairing?.take(8)}, attempt ${pairingTopic.take(8)}")
          if (pairing != null && pairing != pairingTopic) {
            Log.w(TAG, "approval for another pairing ignored")
            return
          }
          val account = approvedSession.accounts.firstOrNull()?.split(":")?.lastOrNull()
          if (account.isNullOrEmpty()) fail("no_account", null)
          else approved(approvedSession.topic, account)
        }

        override fun onSessionRejected(rejectedSession: Sign.Model.RejectedSession) =
            fail("rejected", rejectedSession.reason)

        override fun onSessionRequestResponse(response: Sign.Model.SessionRequestResponse) {
          if (response.topic != sessionTopic) return
          when (val result = response.result) {
            is Sign.Model.JsonRpcResponse.JsonRpcResult -> {
              settle {
                it.resolve(
                    Arguments.createMap().apply {
                      putString("address", address)
                      putString("signature", result.result.toString())
                    })
              }
              // The session was only for this signature; none stays behind for the next sign-in.
              disconnect(response.topic)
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
    const val WATCH_MS = 500L
    /** What the player did or lacks, not a fault. */
    val EXPECTED = setOf("cancelled", "rejected", "expired", "metamask_missing")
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
