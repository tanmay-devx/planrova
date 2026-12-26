package com.planrova.app

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.os.UserManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object AlarmPrefs {
    private const val PREFS_NAME = "com.planrova.app.ALARM_PREFS"
    private const val KEY_ALARMS = "alarms"
    private const val KEY_ACTIVE_ID = "active_alarm_id"
    private const val KEY_ACTIVE_AT = "active_alarm_at"
    private const val KEY_TEST_ALARM_PREFIX = "planrova_test_"
    private const val KEY_LOGS = "alarm_debug_logs"
    private const val KEY_PENDING_XP = "pending_xp_delta"
    private const val KEY_LAST_SCHEDULE_SUMMARY = "last_schedule_summary"
    private const val MAX_LOGS = 40

    private val timeFormat = SimpleDateFormat("MMM dd HH:mm:ss.SSS", Locale.getDefault())

    fun getPrefs(context: Context): SharedPreferences {
        val storageContext = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.applicationContext.createDeviceProtectedStorageContext()
        } else {
            context.applicationContext
        }
        return storageContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    }

    private fun isUserUnlocked(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return true
        return try {
            val um = context.getSystemService(Context.USER_SERVICE) as? UserManager
            um?.isUserUnlocked ?: true
        } catch (e: Exception) {
            true
        }
    }

    fun getAlarmsJson(context: Context): String {
        val dePrefs = getPrefs(context)
        val stored = dePrefs.getString(KEY_ALARMS, null)
        if (!stored.isNullOrEmpty()) return stored

        // One-time migration fallback from legacy CE storage when unlocked
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && isUserUnlocked(context)) {
            try {
                val cePrefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                val legacy = cePrefs.getString(KEY_ALARMS, null)
                if (!legacy.isNullOrEmpty()) {
                    dePrefs.edit().putString(KEY_ALARMS, legacy).commit()
                    return legacy
                }
            } catch (e: Exception) {
                Log.w("AlarmPrefs", "Legacy CE prefs read skipped", e)
            }
        }
        return "[]"
    }

    fun saveAlarmsJson(context: Context, alarmsJson: String) {
        getPrefs(context).edit().putString(KEY_ALARMS, alarmsJson).commit()
    }

    fun setActiveAlarm(context: Context, id: String) {
        getPrefs(context).edit()
            .putString(KEY_ACTIVE_ID, id)
            .putLong(KEY_ACTIVE_AT, System.currentTimeMillis())
            .commit()
    }

    fun getActiveAlarmId(context: Context): String? {
        val prefs = getPrefs(context)
        val id = prefs.getString(KEY_ACTIVE_ID, null)
        val at = prefs.getLong(KEY_ACTIVE_AT, 0L)
        if (!id.isNullOrEmpty() && (System.currentTimeMillis() - at) < 10 * 60_000L) {
            return id
        }
        return null
    }

    fun clearActiveAlarm(context: Context) {
        getPrefs(context).edit()
            .remove(KEY_ACTIVE_ID)
            .remove(KEY_ACTIVE_AT)
            .commit()
    }

    fun saveTestAlarm(context: Context, id: String, label: String, mission: String, ringtone: String, snoozeMinutes: Int) {
        val obj = JSONObject().apply {
            put("id", id)
            put("label", label)
            put("mission", mission)
            put("ringtone", ringtone)
            put("snoozeTime", snoozeMinutes)
            put("enabled", true)
        }
        getPrefs(context).edit().putString("$KEY_TEST_ALARM_PREFIX$id", obj.toString()).commit()
    }

    fun getTestAlarm(context: Context, id: String): JSONObject? {
        val raw = getPrefs(context).getString("$KEY_TEST_ALARM_PREFIX$id", null) ?: return null
        return try {
            JSONObject(raw)
        } catch (e: Exception) {
            null
        }
    }

    fun clearTestAlarm(context: Context, id: String) {
        getPrefs(context).edit().remove("$KEY_TEST_ALARM_PREFIX$id").commit()
    }

    fun setLastScheduleSummary(context: Context, summary: String) {
        getPrefs(context).edit().putString(KEY_LAST_SCHEDULE_SUMMARY, summary).commit()
    }

    fun getLastScheduleSummary(context: Context): String {
        return getPrefs(context).getString(KEY_LAST_SCHEDULE_SUMMARY, "No alarm scheduled yet") ?: "No alarm scheduled yet"
    }

    fun addPendingXpDelta(context: Context, delta: Int) {
        val prefs = getPrefs(context)
        val current = prefs.getInt(KEY_PENDING_XP, 0)
        prefs.edit().putInt(KEY_PENDING_XP, current + delta).commit()
    }

    fun consumePendingXpDelta(context: Context): Int {
        val prefs = getPrefs(context)
        val current = prefs.getInt(KEY_PENDING_XP, 0)
        if (current != 0) {
            prefs.edit().putInt(KEY_PENDING_XP, 0).commit()
        }
        return current
    }

    @Synchronized
    fun logEvent(context: Context, stage: String, detail: String) {
        val ts = synchronized(timeFormat) { timeFormat.format(Date()) }
        val entry = "$ts | $stage | $detail"
        Log.d("PlanrovaAlarm", entry)
        try {
            val prefs = getPrefs(context)
            val existingRaw = prefs.getString(KEY_LOGS, "[]") ?: "[]"
            val arr = try { JSONArray(existingRaw) } catch (e: Exception) { JSONArray() }
            val next = JSONArray()
            next.put(entry)
            val limit = minOf(arr.length(), MAX_LOGS - 1)
            for (i in 0 until limit) {
                next.put(arr.getString(i))
            }
            prefs.edit().putString(KEY_LOGS, next.toString()).commit()
        } catch (e: Exception) {
            Log.e("AlarmPrefs", "Failed writing alarm log", e)
        }
    }

    fun getLogs(context: Context): List<String> {
        return try {
            val raw = getPrefs(context).getString(KEY_LOGS, "[]") ?: "[]"
            val arr = JSONArray(raw)
            List(arr.length()) { i -> arr.getString(i) }
        } catch (e: Exception) {
            emptyList()
        }
    }

    fun clearLogs(context: Context) {
        getPrefs(context).edit().remove(KEY_LOGS).commit()
    }
}
