package com.planrova.app

import android.app.ActivityOptions
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val alarmId = intent.getStringExtra("alarm_id") ?: intent.data?.lastPathSegment ?: return
        Log.d("AlarmReceiver", "Alarm fired! alarm_id=$alarmId")

        // Synchronously store active alarm ID before launching Activity/Service on cold start
        context.getSharedPreferences("com.planrova.app.ALARM_PREFS", Context.MODE_PRIVATE)
            .edit()
            .putString("active_alarm_id", alarmId)
            .putLong("active_alarm_at", System.currentTimeMillis())
            .commit()

        // Acquire CPU + screen wake locks so the device turns on immediately from Doze/lockscreen
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        try {
            val cpuWakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Planrova:AlarmReceiverCpuWakeLock"
            )
            cpuWakeLock.acquire(60_000L)

            @Suppress("DEPRECATION")
            val screenWakeLock = powerManager.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                    PowerManager.ACQUIRE_CAUSES_WAKEUP or
                    PowerManager.ON_AFTER_RELEASE,
                "Planrova:AlarmReceiverScreenWakeLock"
            )
            screenWakeLock.acquire(30_000L)
        } catch (e: Exception) {
            Log.e("AlarmReceiver", "Error acquiring wake locks", e)
        }

        // 1. Start Foreground Service immediately (within system broadcast budget)
        val serviceIntent = Intent(context, AlarmService::class.java).apply {
            putExtra("alarm_id", alarmId)
        }

        try {
            ContextCompat.startForegroundService(context, serviceIntent)
            Log.d("AlarmReceiver", "Foreground AlarmService started successfully")
        } catch (e: Exception) {
            Log.e("AlarmReceiver", "Error starting Foreground AlarmService, playing fallback ringtone", e)
            try {
                val ringtoneUri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM)
                val ringtone = android.media.RingtoneManager.getRingtone(context, ringtoneUri)
                ringtone.play()
            } catch (ex: Exception) {
                Log.e("AlarmReceiver", "Failed to play fallback ringtone in receiver", ex)
            }
        }

        // 2. Attempt direct Activity launch from receiver using AlarmClock BAL exemption & overlay permission
        try {
            val activityIntent = Intent(context, AlarmActivity::class.java).apply {
                data = Uri.parse("planrova://alarm/$alarmId")
                putExtra("alarm_id", alarmId)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP or
                        Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
                )
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val options = ActivityOptions.makeBasic()
                    .setPendingIntentCreatorBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    )
                    .toBundle()
                context.startActivity(activityIntent, options)
            } else {
                context.startActivity(activityIntent)
            }
            Log.d("AlarmReceiver", "AlarmActivity start attempted directly from AlarmReceiver (overlay=${Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)})")
        } catch (e: Exception) {
            Log.w("AlarmReceiver", "Direct AlarmActivity start from receiver blocked/failed, FGS fullScreenIntent + overlay fallback will handle it", e)
        }
    }
}
