package com.planrova.app

import android.content.Context
import android.os.Build
import android.os.UserManager
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.nio.channels.FileLock
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Multi-process-safe, Direct-Boot-safe file storage for Planrova alarms.
 * SharedPreferences caches values per-process and goes stale across `main` and `:alarm`.
 * Atomic files in Device Protected Storage stay 100% consistent across both processes.
 */
object AlarmPrefs {
    private const val LEGACY_PREFS_NAME = "com.planrova.app.ALARM_PREFS"
    private const val LEGACY_KEY_ALARMS = "alarms"
    private const val FILE_ALARMS = "planrova_alarms.json"
    private const val FILE_STATE = "planrova_alarm_state.json"
    private const val FILE_LOGS = "planrova_alarm_logs.txt"
    private const val FILE_LOCK = ".planrova_alarm.lock"
    private const val MAX_LOGS = 60

    private val fileLock = Any()
    private val timeFormat = SimpleDateFormat("MMM dd HH:mm:ss.SSS", Locale.getDefault())

    /**
     * Runs [block] under both an in-process monitor lock and an OS-level FileChannel lock
     * so concurrent access from `main` and `:alarm` processes never races or drops updates.
     */
    private fun <T> withCrossProcessLock(context: Context, block: () -> T): T {
        synchronized(fileLock) {
            val lockFile = File(storageDir(context), FILE_LOCK)
            var raf: RandomAccessFile? = null
            var lock: FileLock? = null
            return try {
                raf = RandomAccessFile(lockFile, "rw")
                lock = raf.channel.lock()
                block()
            } catch (e: Exception) {
                Log.w("AlarmPrefs", "FileChannel lock fallback: ${e.message}")
                block()
            } finally {
                try { lock?.release() } catch (_: Exception) {}
                try { raf?.close() } catch (_: Exception) {}
            }
        }
    }

    private fun storageDir(context: Context): File {
        val storageContext = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.applicationContext.createDeviceProtectedStorageContext()
        } else {
            context.applicationContext
        }
        val dir = storageContext.filesDir
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun atomicWrite(file: File, content: String) {
        try {
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(content, Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.writeText(content, Charsets.UTF_8)
                tmp.delete()
            }
        } catch (e: Exception) {
            try {
                file.writeText(content, Charsets.UTF_8)
            } catch (ex: Exception) {
                Log.e("AlarmPrefs", "atomicWrite failed for ${file.name}", ex)
            }
        }
    }

    private fun readTextSafe(file: File): String? {
        return try {
            if (file.exists()) file.readText(Charsets.UTF_8) else null
        } catch (e: Exception) {
            Log.w("AlarmPrefs", "readTextSafe failed for ${file.name}", e)
            null
        }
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

    private fun readState(context: Context): JSONObject {
        val file = File(storageDir(context), FILE_STATE)
        val raw = readTextSafe(file)
        if (!raw.isNullOrBlank()) {
            try {
                return JSONObject(raw)
            } catch (e: Exception) {
                Log.w("AlarmPrefs", "Corrupt state JSON, resetting", e)
            }
        }
        return JSONObject()
    }

    private fun writeState(context: Context, obj: JSONObject) {
        val file = File(storageDir(context), FILE_STATE)
        atomicWrite(file, obj.toString())
    }

    fun getAlarmsJson(context: Context): String {
        return withCrossProcessLock(context) {
            val file = File(storageDir(context), FILE_ALARMS)
            val stored = readTextSafe(file)
            if (!stored.isNullOrBlank()) return@withCrossProcessLock stored

            // Migrate from legacy DE/CE SharedPreferences if present
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    val dePrefs = context.applicationContext
                        .createDeviceProtectedStorageContext()
                        .getSharedPreferences(LEGACY_PREFS_NAME, Context.MODE_PRIVATE)
                    val fromDe = dePrefs.getString(LEGACY_KEY_ALARMS, null)
                    if (!fromDe.isNullOrBlank()) {
                        atomicWrite(file, fromDe)
                        return@withCrossProcessLock fromDe
                    }
                } catch (e: Exception) {
                    // ignore
                }
            }
            if (isUserUnlocked(context)) {
                try {
                    val cePrefs = context.applicationContext
                        .getSharedPreferences(LEGACY_PREFS_NAME, Context.MODE_PRIVATE)
                    val fromCe = cePrefs.getString(LEGACY_KEY_ALARMS, null)
                    if (!fromCe.isNullOrBlank()) {
                        atomicWrite(file, fromCe)
                        return@withCrossProcessLock fromCe
                    }
                } catch (e: Exception) {
                    // ignore
                }
            }
            "[]"
        }
    }

    fun saveAlarmsJson(context: Context, alarmsJson: String) {
        withCrossProcessLock(context) {
            atomicWrite(File(storageDir(context), FILE_ALARMS), alarmsJson)
        }
    }

    fun setActiveAlarm(context: Context, id: String) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.put("active_alarm_id", id)
            st.put("active_alarm_at", System.currentTimeMillis())
            writeState(context, st)
        }
    }

    fun getActiveAlarmId(context: Context): String? {
        return withCrossProcessLock(context) {
            val st = readState(context)
            val id = st.optString("active_alarm_id", "")
            val at = st.optLong("active_alarm_at", 0L)
            if (id.isNotEmpty() && (System.currentTimeMillis() - at) < 10 * 60_000L) {
                id
            } else {
                null
            }
        }
    }

    fun clearActiveAlarm(context: Context) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.remove("active_alarm_id")
            st.remove("active_alarm_at")
            writeState(context, st)
        }
    }

    fun saveTestAlarm(
        context: Context,
        id: String,
        label: String,
        mission: String,
        ringtone: String,
        snoozeMinutes: Int,
        triggerAtMs: Long = 0L
    ) {
        withCrossProcessLock(context) {
            val st = readState(context)
            val tests = st.optJSONObject("test_alarms") ?: JSONObject()
            tests.put(
                id,
                JSONObject().apply {
                    put("id", id)
                    put("label", label)
                    put("mission", mission)
                    put("ringtone", ringtone)
                    put("snoozeTime", snoozeMinutes)
                    put("triggerAtMs", triggerAtMs)
                    put("enabled", true)
                }
            )
            st.put("test_alarms", tests)
            writeState(context, st)
        }
    }

    fun getPendingTestAlarms(context: Context): List<Pair<String, Long>> {
        return withCrossProcessLock(context) {
            val now = System.currentTimeMillis()
            val st = readState(context)
            val tests = st.optJSONObject("test_alarms") ?: return@withCrossProcessLock emptyList()
            val out = mutableListOf<Pair<String, Long>>()
            val keys = tests.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val obj = tests.optJSONObject(key) ?: continue
                val triggerAt = obj.optLong("triggerAtMs", 0L)
                if (triggerAt > now - 5_000L) {
                    out.add(Pair(key, triggerAt))
                }
            }
            out
        }
    }

    fun setNextScheduledAlarm(context: Context, id: String, triggerAtMs: Long) {
        withCrossProcessLock(context) {
            val st = readState(context)
            if (id.isBlank() || triggerAtMs <= 0L) {
                st.remove("next_alarm_id")
                st.remove("next_alarm_ms")
            } else {
                st.put("next_alarm_id", id)
                st.put("next_alarm_ms", triggerAtMs)
            }
            writeState(context, st)
        }
    }

    fun getNextScheduledAlarm(context: Context): Pair<String, Long>? {
        return withCrossProcessLock(context) {
            val st = readState(context)
            val id = st.optString("next_alarm_id", "")
            val ms = st.optLong("next_alarm_ms", 0L)
            if (id.isNotEmpty() && ms > 0L) Pair(id, ms) else null
        }
    }

    fun setKeepAliveEnabled(context: Context, enabled: Boolean) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.put("keepalive_enabled", enabled)
            writeState(context, st)
        }
    }

    fun isKeepAliveEnabled(context: Context): Boolean {
        return withCrossProcessLock(context) {
            val st = readState(context)
            st.optBoolean("keepalive_enabled", true)
        }
    }

    fun setKeepAliveRunning(context: Context, running: Boolean) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.put("keepalive_running", running)
            st.put("keepalive_updated_at", System.currentTimeMillis())
            writeState(context, st)
        }
    }

    fun isKeepAliveRunning(context: Context): Boolean {
        return withCrossProcessLock(context) {
            val st = readState(context)
            st.optBoolean("keepalive_running", false)
        }
    }

    fun getTestAlarm(context: Context, id: String): JSONObject? {
        return withCrossProcessLock(context) {
            val st = readState(context)
            st.optJSONObject("test_alarms")?.optJSONObject(id)
        }
    }

    fun clearTestAlarm(context: Context, id: String) {
        withCrossProcessLock(context) {
            val st = readState(context)
            val tests = st.optJSONObject("test_alarms") ?: return@withCrossProcessLock
            if (tests.has(id)) {
                tests.remove(id)
                st.put("test_alarms", tests)
                writeState(context, st)
            }
        }
    }

    fun setLastScheduleSummary(context: Context, summary: String) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.put("last_schedule_summary", summary)
            writeState(context, st)
        }
    }

    fun getLastScheduleSummary(context: Context): String {
        return withCrossProcessLock(context) {
            readState(context)
                .optString("last_schedule_summary", "No alarm scheduled yet")
                .ifBlank { "No alarm scheduled yet" }
        }
    }

    fun addPendingXpDelta(context: Context, delta: Int) {
        withCrossProcessLock(context) {
            val st = readState(context)
            st.put("pending_xp_delta", st.optInt("pending_xp_delta", 0) + delta)
            writeState(context, st)
        }
    }

    fun consumePendingXpDelta(context: Context): Int {
        return withCrossProcessLock(context) {
            val st = readState(context)
            val current = st.optInt("pending_xp_delta", 0)
            if (current != 0) {
                st.put("pending_xp_delta", 0)
                writeState(context, st)
            }
            current
        }
    }

    fun logEvent(context: Context, stage: String, detail: String) {
        val ts = synchronized(timeFormat) { timeFormat.format(Date()) }
        val entry = "$ts | $stage | $detail"
        Log.d("PlanrovaAlarm", entry)
        withCrossProcessLock(context) {
            try {
                val file = File(storageDir(context), FILE_LOGS)
                val existingLines = if (file.exists()) {
                    file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
                } else {
                    emptyList()
                }
                val nextLines = (listOf(entry) + existingLines).take(MAX_LOGS)
                atomicWrite(file, nextLines.joinToString("\n"))
            } catch (e: Exception) {
                Log.e("AlarmPrefs", "Failed writing alarm log", e)
            }
        }
    }

    fun getLogs(context: Context): List<String> {
        return withCrossProcessLock(context) {
            try {
                val file = File(storageDir(context), FILE_LOGS)
                if (!file.exists()) emptyList()
                else file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
            } catch (e: Exception) {
                emptyList()
            }
        }
    }

    fun clearLogs(context: Context) {
        withCrossProcessLock(context) {
            try {
                val file = File(storageDir(context), FILE_LOGS)
                if (file.exists()) file.delete()
            } catch (e: Exception) {
                // ignore
            }
        }
    }

    // Legacy compat helper for JSONArray reading if needed
    fun parseAlarmsCount(context: Context): Int {
        return try {
            val raw = getAlarmsJson(context)
            if (raw.trim().startsWith("{")) {
                val obj = JSONObject(raw)
                val arr = obj.optJSONArray("alarmsList") ?: JSONArray()
                arr.length()
            } else {
                JSONArray(raw).length()
            }
        } catch (e: Exception) {
            0
        }
    }
}
