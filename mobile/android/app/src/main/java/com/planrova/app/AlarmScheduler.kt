package com.planrova.app

import android.app.ActivityOptions
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

object AlarmScheduler {
    private val displayFormat = SimpleDateFormat("EEE, MMM d HH:mm:ss", Locale.getDefault())

    fun getAlarmDetails(context: Context, id: String): JSONObject? {
        AlarmPrefs.getTestAlarm(context, id)?.let { return it }

        val alarmsJsonString = AlarmPrefs.getAlarmsJson(context)
        try {
            val alarmsList = mutableListOf<JSONObject>()
            if (alarmsJsonString.trim().startsWith("{")) {
                val rootObj = JSONObject(alarmsJsonString)
                val customArray = rootObj.optJSONArray("alarmsList")
                if (customArray != null) {
                    for (i in 0 until customArray.length()) {
                        alarmsList.add(customArray.getJSONObject(i))
                    }
                }
                val legacyObj = rootObj.optJSONObject("alarms")
                if (legacyObj != null) {
                    val wakeTime = legacyObj.optString("wakeTime", "")
                    if (wakeTime.contains(":")) {
                        val parts = wakeTime.split(":")
                        val hour = parts[0].toIntOrNull() ?: 6
                        val minute = parts[1].toIntOrNull() ?: 30

                        val ringtoneObj = legacyObj.optJSONObject("wakeRingtone")
                        val ringtoneKey = ringtoneObj?.optString("assetKey", "lofi") ?: "lofi"

                        val legacyAlarm = JSONObject().apply {
                            put("id", "legacy-wake")
                            put("hour", hour)
                            put("minute", minute)
                            put("enabled", legacyObj.optBoolean("wakeEnabled", false))
                            put("label", "Wake Up")
                            put("mission", legacyObj.optString("wakeMission", "none"))
                            put("ringtone", ringtoneKey)
                            put("days", JSONArray(listOf(1, 2, 3, 4, 5, 6, 7)))
                            put("snoozeTime", 5)
                        }
                        alarmsList.add(legacyAlarm)
                    }
                }
            } else {
                val alarmsArray = JSONArray(alarmsJsonString)
                for (i in 0 until alarmsArray.length()) {
                    alarmsList.add(alarmsArray.getJSONObject(i))
                }
            }

            for (alarmObj in alarmsList) {
                if (alarmObj.optString("id") == id) {
                    return alarmObj
                }
            }
        } catch (e: Exception) {
            Log.e("AlarmScheduler", "Error reading alarm details for $id", e)
            AlarmPrefs.logEvent(context, "READ_ERROR", "id=$id err=${e.message}")
        }
        return null
    }

    private const val BACKUP_REQUEST_OFFSET = 10000
    private const val BACKUP_DELAY_MS = 1500L

    private fun buildAlarmReceiverIntent(context: Context, id: String): Intent {
        return Intent(context, AlarmReceiver::class.java).apply {
            action = "com.planrova.app.ACTION_ALARM"
            setPackage(context.packageName)
            data = Uri.parse("planrova://alarm/$id")
            putExtra("alarm_id", id)
            addFlags(Intent.FLAG_RECEIVER_FOREGROUND or Intent.FLAG_INCLUDE_STOPPED_PACKAGES)
        }
    }

    private fun buildBackupActivityIntent(context: Context, id: String): Intent {
        return Intent(context, AlarmActivity::class.java).apply {
            action = "com.planrova.app.ACTION_ALARM_BACKUP"
            setPackage(context.packageName)
            data = Uri.parse("planrova://alarm-backup/$id")
            putExtra("alarm_id", id)
            putExtra("from_backup", true)
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
        }
    }

    private fun createBalActivityOptions(): android.os.Bundle? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ActivityOptions.makeBasic()
                .setPendingIntentCreatorBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
                .toBundle()
        } else {
            null
        }
    }

    fun scheduleAlarm(context: Context, id: String, triggerTimeMillis: Long): Boolean {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = buildAlarmReceiverIntent(context, id)

        val requestCode = id.hashCode()
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val formattedTime = synchronized(displayFormat) { displayFormat.format(Date(triggerTimeMillis)) }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms()) {
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    triggerTimeMillis,
                    pendingIntent
                )
                AlarmPrefs.logEvent(context, "SCHEDULED_INEXACT", "id=$id at=$formattedTime (exact alarm denied)")
                return true
            }

            // Status bar / Quick Settings clock icon tap opens MainActivity (never falsely rings a future alarm)
            val showIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val showPendingIntent = PendingIntent.getActivity(
                context,
                requestCode + 99,
                showIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )

            // Primary trigger: foreground broadcast to lightweight :alarm AlarmReceiver at exact time
            val alarmClockInfo = AlarmManager.AlarmClockInfo(triggerTimeMillis, showPendingIntent)
            alarmManager.setAlarmClock(alarmClockInfo, pendingIntent)

            // Backup trigger (+1.5s): direct AlarmActivity launch in case an OEM blocks BroadcastReceiver after clearing Recents
            val backupIntent = buildBackupActivityIntent(context, id)
            val backupPendingIntent = PendingIntent.getActivity(
                context,
                requestCode + BACKUP_REQUEST_OFFSET,
                backupIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                createBalActivityOptions()
            )
            val backupClockInfo = AlarmManager.AlarmClockInfo(triggerTimeMillis + BACKUP_DELAY_MS, showPendingIntent)
            alarmManager.setAlarmClock(backupClockInfo, backupPendingIntent)

            AlarmPrefs.logEvent(context, "SCHEDULED_EXACT", "id=$id at=$formattedTime (setAlarmClock + backup)")
            return true
        } catch (e: SecurityException) {
            Log.e("AlarmScheduler", "SecurityException scheduling exact alarm", e)
            return try {
                alarmManager.setAndAllowWhileIdle(
                    AlarmManager.RTC_WAKEUP,
                    triggerTimeMillis,
                    pendingIntent
                )
                AlarmPrefs.logEvent(context, "SCHEDULED_FALLBACK", "id=$id at=$formattedTime err=${e.message}")
                true
            } catch (ex: Exception) {
                AlarmPrefs.logEvent(context, "SCHEDULE_FAILED", "id=$id err=${ex.message}")
                false
            }
        } catch (e: Exception) {
            Log.e("AlarmScheduler", "Unexpected error scheduling alarm $id", e)
            AlarmPrefs.logEvent(context, "SCHEDULE_FAILED", "id=$id err=${e.message}")
            return false
        }
    }

    fun cancelBackupAlarm(context: Context, id: String) {
        try {
            val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val backupIntent = buildBackupActivityIntent(context, id)
            val backupPendingIntent = PendingIntent.getActivity(
                context,
                id.hashCode() + BACKUP_REQUEST_OFFSET,
                backupIntent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
            )
            if (backupPendingIntent != null) {
                alarmManager.cancel(backupPendingIntent)
                backupPendingIntent.cancel()
            }
        } catch (e: Exception) {
            Log.w("AlarmScheduler", "Failed cancelling backup alarm for $id", e)
        }
    }

    fun cancelAlarm(context: Context, id: String) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = buildAlarmReceiverIntent(context, id)
        val requestCode = id.hashCode()
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pendingIntent != null) {
            alarmManager.cancel(pendingIntent)
            pendingIntent.cancel()
            Log.d("AlarmScheduler", "Cancelled scheduled alarm for $id")
        }
        cancelBackupAlarm(context, id)
    }

    fun calculateNextTriggerTime(hour: Int, minute: Int, days: List<Int>): Long {
        val calendar = Calendar.getInstance()
        val now = System.currentTimeMillis()

        calendar.set(Calendar.HOUR_OF_DAY, hour)
        calendar.set(Calendar.MINUTE, minute)
        calendar.set(Calendar.SECOND, 0)
        calendar.set(Calendar.MILLISECOND, 0)

        if (days.isEmpty()) {
            if (calendar.timeInMillis <= now) {
                calendar.add(Calendar.DAY_OF_YEAR, 1)
            }
            return calendar.timeInMillis
        }

        val currentDayOfWeek = calendar.get(Calendar.DAY_OF_WEEK)
        var minDiff = Int.MAX_VALUE

        for (day in days) {
            var diff = day - currentDayOfWeek
            if (diff < 0) {
                diff += 7
            } else if (diff == 0 && calendar.timeInMillis <= now) {
                diff += 7
            }
            if (diff < minDiff) {
                minDiff = diff
            }
        }

        calendar.add(Calendar.DAY_OF_YEAR, minDiff)
        return calendar.timeInMillis
    }

    fun disableAlarmInPrefs(context: Context, id: String) {
        if (AlarmPrefs.getTestAlarm(context, id) != null) {
            AlarmPrefs.clearTestAlarm(context, id)
            return
        }
        val alarmsJsonString = AlarmPrefs.getAlarmsJson(context)
        try {
            if (alarmsJsonString.trim().startsWith("{")) {
                val rootObj = JSONObject(alarmsJsonString)
                val customArray = rootObj.optJSONArray("alarmsList")
                if (customArray != null) {
                    val updatedCustomArray = JSONArray()
                    for (i in 0 until customArray.length()) {
                        val alarmObj = customArray.getJSONObject(i)
                        if (alarmObj.optString("id") == id) {
                            alarmObj.put("enabled", false)
                        }
                        updatedCustomArray.put(alarmObj)
                    }
                    rootObj.put("alarmsList", updatedCustomArray)
                }

                val legacyObj = rootObj.optJSONObject("alarms")
                if (legacyObj != null && id == "legacy-wake") {
                    legacyObj.put("wakeEnabled", false)
                    rootObj.put("alarms", legacyObj)
                }
                AlarmPrefs.saveAlarmsJson(context, rootObj.toString())
            } else {
                val alarmsArray = JSONArray(alarmsJsonString)
                val updatedArray = JSONArray()
                for (i in 0 until alarmsArray.length()) {
                    val alarmObj = alarmsArray.getJSONObject(i)
                    if (alarmObj.optString("id") == id) {
                        alarmObj.put("enabled", false)
                    }
                    updatedArray.put(alarmObj)
                }
                AlarmPrefs.saveAlarmsJson(context, updatedArray.toString())
            }
        } catch (e: Exception) {
            AlarmPrefs.logEvent(context, "DISABLE_ERROR", "id=$id err=${e.message}")
        }
    }

    fun scheduleNextOccurrenceOfAlarm(context: Context, id: String) {
        val alarmDetails = getAlarmDetails(context, id) ?: return
        val enabled = alarmDetails.optBoolean("enabled", false)
        if (!enabled) return

        // One-time test alarm should never reschedule
        if (AlarmPrefs.getTestAlarm(context, id) != null) {
            return
        }

        val hour = alarmDetails.optInt("hour", 0)
        val minute = alarmDetails.optInt("minute", 0)
        val daysArray = alarmDetails.optJSONArray("days")
        val daysList = mutableListOf<Int>()
        if (daysArray != null) {
            for (i in 0 until daysArray.length()) {
                daysList.add(daysArray.getInt(i))
            }
        }

        if (daysList.isNotEmpty()) {
            val nextTime = calculateNextTriggerTime(hour, minute, daysList)
            scheduleAlarm(context, id, nextTime)
        } else {
            disableAlarmInPrefs(context, id)
        }
    }

    fun cancelAllKnownAlarms(context: Context) {
        try {
            cancelAlarm(context, "legacy-wake")
            val alarmsJsonString = AlarmPrefs.getAlarmsJson(context)
            val ids = mutableSetOf<String>()
            if (alarmsJsonString.trim().startsWith("{")) {
                val rootObj = JSONObject(alarmsJsonString)
                val customArray = rootObj.optJSONArray("alarmsList")
                if (customArray != null) {
                    for (i in 0 until customArray.length()) {
                        val id = customArray.getJSONObject(i).optString("id", "")
                        if (id.isNotEmpty()) ids.add(id)
                    }
                }
            } else {
                val alarmsArray = JSONArray(alarmsJsonString)
                for (i in 0 until alarmsArray.length()) {
                    val id = alarmsArray.getJSONObject(i).optString("id", "")
                    if (id.isNotEmpty()) ids.add(id)
                }
            }
            for (id in ids) {
                cancelAlarm(context, id)
            }
        } catch (e: Exception) {
            Log.w("AlarmScheduler", "Failed cancelling previously known alarms", e)
        }
    }

    fun rescheduleAllAlarms(context: Context): String {
        val alarmsJsonString = AlarmPrefs.getAlarmsJson(context)
        var scheduledCount = 0
        var earliestTime = Long.MAX_VALUE
        var earliestId = ""
        try {
            // Always cancel legacy-wake even when wakeEnabled is toggled off
            cancelAlarm(context, "legacy-wake")
            val alarmsList = mutableListOf<JSONObject>()
            if (alarmsJsonString.trim().startsWith("{")) {
                val rootObj = JSONObject(alarmsJsonString)
                val customArray = rootObj.optJSONArray("alarmsList")
                if (customArray != null) {
                    for (i in 0 until customArray.length()) {
                        alarmsList.add(customArray.getJSONObject(i))
                    }
                }
                val legacyObj = rootObj.optJSONObject("alarms")
                if (legacyObj != null && legacyObj.optBoolean("wakeEnabled", false)) {
                    val wakeTime = legacyObj.optString("wakeTime", "")
                    if (wakeTime.contains(":")) {
                        val parts = wakeTime.split(":")
                        val hour = parts[0].toIntOrNull() ?: 6
                        val minute = parts[1].toIntOrNull() ?: 30

                        val ringtoneObj = legacyObj.optJSONObject("wakeRingtone")
                        val ringtoneKey = ringtoneObj?.optString("assetKey", "lofi") ?: "lofi"

                        val legacyAlarm = JSONObject().apply {
                            put("id", "legacy-wake")
                            put("hour", hour)
                            put("minute", minute)
                            put("enabled", true)
                            put("label", "Wake Up")
                            put("mission", legacyObj.optString("wakeMission", "none"))
                            put("ringtone", ringtoneKey)
                            put("days", JSONArray(listOf(1, 2, 3, 4, 5, 6, 7)))
                            put("snoozeTime", 5)
                        }
                        alarmsList.add(legacyAlarm)
                    }
                }
            } else {
                val alarmsArray = JSONArray(alarmsJsonString)
                for (i in 0 until alarmsArray.length()) {
                    alarmsList.add(alarmsArray.getJSONObject(i))
                }
            }

            for (alarmObj in alarmsList) {
                val id = alarmObj.optString("id", "")
                if (id.isNotEmpty()) {
                    cancelAlarm(context, id)
                }
            }

            for (alarmObj in alarmsList) {
                val id = alarmObj.optString("id", "")
                val enabled = alarmObj.optBoolean("enabled", false)
                if (enabled && id.isNotEmpty()) {
                    val hour = alarmObj.optInt("hour", 0)
                    val minute = alarmObj.optInt("minute", 0)

                    val daysArray = alarmObj.optJSONArray("days")
                    val daysList = mutableListOf<Int>()
                    if (daysArray != null) {
                        for (j in 0 until daysArray.length()) {
                            daysList.add(daysArray.getInt(j))
                        }
                    }

                    val triggerTime = calculateNextTriggerTime(hour, minute, daysList)
                    if (scheduleAlarm(context, id, triggerTime)) {
                        scheduledCount += 1
                        if (triggerTime < earliestTime) {
                            earliestTime = triggerTime
                            earliestId = id
                        }
                    }
                }
            }

            if (scheduledCount > 0 && earliestTime < Long.MAX_VALUE) {
                AlarmPrefs.setNextScheduledAlarm(context, earliestId, earliestTime)
            } else {
                AlarmPrefs.setNextScheduledAlarm(context, "", 0L)
            }

            val summary = if (scheduledCount > 0 && earliestTime < Long.MAX_VALUE) {
                val fmt = synchronized(displayFormat) { displayFormat.format(Date(earliestTime)) }
                "$scheduledCount active alarm(s) scheduled. Next: $fmt"
            } else {
                "0 active alarms scheduled"
            }
            AlarmPrefs.setLastScheduleSummary(context, summary)
            return summary
        } catch (e: Exception) {
            val msg = "Reschedule error: ${e.message}"
            Log.e("AlarmScheduler", msg, e)
            AlarmPrefs.logEvent(context, "RESCHEDULE_ERROR", msg)
            AlarmPrefs.setLastScheduleSummary(context, msg)
            return msg
        }
    }
}
