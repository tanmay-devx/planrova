package com.planrova.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class AlarmActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        val alarmId = intent.getStringExtra("alarm_id") ?: return

        if (action == "com.planrova.app.ACTION_DISMISS") {
            AlarmPrefs.logEvent(context, "DISMISSED", "id=$alarmId via=notification")
            AlarmPrefs.clearActiveAlarm(context)
            AlarmPrefs.clearTestAlarm(context, alarmId)
            context.stopService(Intent(context, AlarmService::class.java))
        } else if (action == "com.planrova.app.ACTION_SNOOZE") {
            val alarmDetails = AlarmScheduler.getAlarmDetails(context, alarmId)
            val snoozeMinutes = alarmDetails?.optInt("snoozeTime")?.takeIf { it > 0 } ?: 5
            val snoozeTriggerTime = System.currentTimeMillis() + (snoozeMinutes * 60 * 1000L)
            AlarmScheduler.scheduleAlarm(context, alarmId, snoozeTriggerTime)
            AlarmPrefs.setNextScheduledAlarm(context, alarmId, snoozeTriggerTime)
            AlarmPrefs.addPendingXpDelta(context, -5)
            AlarmPrefs.logEvent(context, "SNOOZED", "id=$alarmId mins=$snoozeMinutes via=notification")
            AlarmPrefs.clearActiveAlarm(context)
            context.stopService(Intent(context, AlarmService::class.java))
            AlarmKeepAliveService.sync(context)
        }
    }
}
