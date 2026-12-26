package com.planrova.app

import android.app.ActivityOptions
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Lightweight pure-native foreground keep-alive service running inside `:alarm` process (~10 MB RAM, zero JS/RN).
 * Keeps `:alarm` alive across "Clear from Recents" on aggressive OEM ROMs (ColorOS/Realme UI, MIUI/HyperOS, Vivo, Oppo)
 * and runs a redundant direct timer alongside AlarmManager.setAlarmClock() so cleared alarms fire reliably.
 */
class AlarmKeepAliveService : Service() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var soonWakeLock: PowerManager.WakeLock? = null
    private var lastFiredKey: String? = null
    private var lastLoggedTargetKey: String? = null

    companion object {
        private const val CHANNEL_ID = "planrova_alarm_keepalive"
        private const val NOTIFICATION_ID = 9998

        fun sync(context: Context) {
            try {
                val intent = Intent(context, AlarmKeepAliveService::class.java).apply {
                    action = "com.planrova.app.ACTION_SYNC_KEEPALIVE"
                }
                ContextCompat.startForegroundService(context, intent)
            } catch (e: Exception) {
                AlarmPrefs.logEvent(context, "KEEPALIVE_START_ERR", e.message ?: "unknown")
            }
        }
    }

    private val timeFormat = SimpleDateFormat("EEE, MMM d HH:mm:ss", Locale.getDefault())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createChannel()

        val nextTarget = resolveEarliestAlarm()
        val notifText = if (nextTarget != null) {
            val formatted = synchronized(timeFormat) { timeFormat.format(Date(nextTarget.second)) }
            "Next alarm: $formatted"
        } else {
            "No active alarms"
        }

        // Always promote to foreground immediately so Android 14 never throws ForegroundServiceDidNotStartInTimeException
        if (!promoteForeground(notifText)) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (nextTarget == null) {
            AlarmPrefs.setKeepAliveRunning(this, false)
            releaseSoonWakeLock()
            mainHandler.removeCallbacksAndMessages(null)
            stopSelfGracefully()
            return START_NOT_STICKY
        }

        AlarmPrefs.setKeepAliveRunning(this, true)
        val (alarmId, triggerAtMs) = nextTarget
        val targetKey = "$alarmId@$triggerAtMs"
        if (lastLoggedTargetKey != targetKey) {
            lastLoggedTargetKey = targetKey
            val formatted = synchronized(timeFormat) { timeFormat.format(Date(triggerAtMs)) }
            AlarmPrefs.logEvent(this, "KEEPALIVE_ARMED", "id=$alarmId at=$formatted proc=:alarm")
        }

        armLiveTimer(alarmId, triggerAtMs)
        return START_STICKY
    }

    private fun resolveEarliestAlarm(): Pair<String, Long>? {
        val now = System.currentTimeMillis()
        var best: Pair<String, Long>? = null

        val scheduled = AlarmPrefs.getNextScheduledAlarm(this)
        if (scheduled != null && scheduled.second > now - 10_000L) {
            best = scheduled
        }

        for (test in AlarmPrefs.getPendingTestAlarms(this)) {
            if (best == null || test.second < best.second) {
                best = test
            }
        }
        return best
    }

    private fun armLiveTimer(alarmId: String, triggerAtMs: Long) {
        mainHandler.removeCallbacksAndMessages(null)
        val delayMs = (triggerAtMs - System.currentTimeMillis()).coerceAtLeast(0L)

        // Acquire a short bounded PARTIAL_WAKE_LOCK only when alarm is within 2 minutes (e.g. 10s tests / imminent wake)
        if (delayMs <= 120_000L) {
            acquireSoonWakeLock(delayMs + 15_000L)
        } else {
            releaseSoonWakeLock()
        }

        mainHandler.postDelayed({
            fireAlarmDirectly(alarmId, triggerAtMs)
        }, delayMs)
    }

    private fun fireAlarmDirectly(alarmId: String, triggerAtMs: Long) {
        val fireKey = "$alarmId@$triggerAtMs"
        if (lastFiredKey == fireKey) return
        lastFiredKey = fireKey

        // If AlarmService is already ringing this exact alarm (because AlarmReceiver fired on time), just re-sync next
        if (AlarmService.isRinging && AlarmService.activeAlarmId == alarmId) {
            mainHandler.postDelayed({ sync(this) }, 2500L)
            return
        }

        AlarmPrefs.logEvent(this, "KEEPALIVE_FIRED", "id=$alarmId proc=:alarm")
        AlarmPrefs.setActiveAlarm(this, alarmId)
        AlarmScheduler.cancelBackupAlarm(this, alarmId)

        // 1. Start AlarmService for ringtone + vibration + FSI notification
        try {
            val svcIntent = Intent(this, AlarmService::class.java).apply {
                putExtra("alarm_id", alarmId)
            }
            ContextCompat.startForegroundService(this, svcIntent)
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "KA_FGS_FAILED", e.message ?: "unknown")
        }

        // 2. Directly pop pure native AlarmActivity over lockscreen/unlocked apps
        try {
            val actIntent = Intent(this, AlarmActivity::class.java).apply {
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
                val opts = ActivityOptions.makeBasic()
                    .setPendingIntentCreatorBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    )
                    .toBundle()
                startActivity(actIntent, opts)
            } else {
                startActivity(actIntent)
            }
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "KA_ACT_BLOCKED", e.message ?: "unknown")
        }

        // Re-arm for the next scheduled alarm after this one settles
        mainHandler.postDelayed({
            AlarmScheduler.rescheduleAllAlarms(this)
            sync(this)
        }, 3000L)
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        AlarmPrefs.logEvent(this, "TASK_REMOVED", "App swiped from Recents — re-arming keep-alive & OS alarms")
        try {
            AlarmScheduler.rescheduleAllAlarms(this)
            val restartIntent = Intent(applicationContext, AlarmKeepAliveService::class.java).apply {
                setPackage(packageName)
            }
            val pi = PendingIntent.getService(
                applicationContext,
                77777,
                restartIntent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
            )
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    SystemClock.elapsedRealtime() + 1000L,
                    pi
                )
            } else {
                am.set(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    SystemClock.elapsedRealtime() + 1000L,
                    pi
                )
            }
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "TASK_REMOVED_ERR", e.message ?: "unknown")
        }
    }

    private fun promoteForeground(contentText: String): Boolean {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openAppPi = PendingIntent.getActivity(
            this,
            9998,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val smallIconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
            .takeIf { it != 0 } ?: applicationContext.applicationInfo.icon

        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(smallIconRes)
            .setContentTitle("Planrova Alarm Active")
            .setContentText(contentText)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openAppPi)
            .build()

        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "KEEPALIVE_FGS_ERR", e.message ?: "unknown")
            Log.e("AlarmKeepAliveService", "Failed startForeground", e)
            false
        }
    }

    private fun stopSelfGracefully() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (e: Exception) {
            // ignore
        }
        stopSelf()
    }

    private fun acquireSoonWakeLock(timeoutMs: Long) {
        try {
            releaseSoonWakeLock()
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            soonWakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Planrova:KeepAliveSoonWakeLock"
            ).apply {
                acquire(timeoutMs.coerceAtMost(180_000L))
            }
        } catch (e: Exception) {
            // ignore
        }
    }

    private fun releaseSoonWakeLock() {
        try {
            soonWakeLock?.let { if (it.isHeld) it.release() }
        } catch (e: Exception) {
            // ignore
        }
        soonWakeLock = null
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                CHANNEL_ID,
                "Planrova Alarm Reliability",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Keeps scheduled alarms active when the app is closed from Recents"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            nm.createNotificationChannel(ch)
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        releaseSoonWakeLock()
        AlarmPrefs.setKeepAliveRunning(this, false)
        super.onDestroy()
    }
}
