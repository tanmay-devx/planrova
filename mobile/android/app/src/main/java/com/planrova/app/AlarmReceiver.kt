package com.planrova.app

import android.app.ActivityOptions
import android.app.NotificationManager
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
        // Cancel the +1.5s direct Activity backup since primary BroadcastReceiver fired on time
        AlarmScheduler.cancelBackupAlarm(context, alarmId)

        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val isInteractive = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) pm.isInteractive else true
        val overlayAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
        val fsiAllowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.canUseFullScreenIntent() ?: true
        } else true

        AlarmPrefs.setActiveAlarm(context, alarmId)
        AlarmPrefs.logEvent(
            context,
            "RECEIVER_FIRED",
            "id=$alarmId proc=:alarm interactive=$isInteractive overlay=$overlayAllowed fsi=$fsiAllowed"
        )

        // Acquire CPU + screen wake locks immediately so device turns on from Doze/lockscreen
        try {
            val cpuWakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Planrova:AlarmReceiverCpuWakeLock"
            )
            cpuWakeLock.acquire(60_000L)

            @Suppress("DEPRECATION")
            val screenWakeLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                    PowerManager.ACQUIRE_CAUSES_WAKEUP or
                    PowerManager.ON_AFTER_RELEASE,
                "Planrova:AlarmReceiverScreenWakeLock"
            )
            screenWakeLock.acquire(30_000L)
        } catch (e: Exception) {
            AlarmPrefs.logEvent(context, "WAKELOCK_ERROR", e.message ?: "unknown")
        }

        // 1. Start Foreground Service immediately (plays audio, vibration, high-priority FSI notification)
        val serviceIntent = Intent(context, AlarmService::class.java).apply {
            putExtra("alarm_id", alarmId)
        }
        try {
            ContextCompat.startForegroundService(context, serviceIntent)
        } catch (e: Exception) {
            AlarmPrefs.logEvent(context, "FGS_START_FAILED", e.message ?: "unknown")
            try {
                val ringtoneUri = android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_ALARM)
                val ringtone = android.media.RingtoneManager.getRingtone(context, ringtoneUri)
                ringtone.play()
            } catch (ex: Exception) {
                Log.e("AlarmReceiver", "Failed to play fallback ringtone in receiver", ex)
            }
        }

        // 2. Launch pure native AlarmActivity directly from receiver (0ms JS overhead)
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
        } catch (e: Exception) {
            AlarmPrefs.logEvent(context, "RECEIVER_ACT_BLOCKED", e.message ?: "unknown")
        }
    }
}
