package com.dclrn.push

import android.content.Context
import org.json.JSONObject

/** Alarms and data pushes can arrive without a running JS session. */
class NotificationPreferences(context: Context) {
  private val prefs = context.getSharedPreferences("notification_settings", Context.MODE_PRIVATE)

  val activeWallet: String? get() = prefs.getString("active", null)

  fun setActiveWallet(wallet: String?) {
    prefs.edit().putString("active", wallet).apply()
  }

  fun read(wallet: String): String? = prefs.getString("prefs:$wallet", null)

  fun save(wallet: String, json: String): Boolean =
      prefs.edit().putString("prefs:$wallet", json).commit()

  // Check at delivery, not scheduling: muting must also silence pending alarms, without deleting them.
  fun allows(id: String? = null): Boolean {
    val event = id?.startsWith("event-") == true
    if (id != null && !event && id != "day1_welcome") return true
    val wallet = activeWallet ?: return false
    if (event && id?.startsWith("event-$wallet:") != true) return false
    val json = read(wallet) ?: return true
    return try {
      val values = JSONObject(json)
      values.getBoolean("master") && (!event || values.getBoolean("scene_reminders"))
    } catch (_: org.json.JSONException) {
      false
    }
  }
}
