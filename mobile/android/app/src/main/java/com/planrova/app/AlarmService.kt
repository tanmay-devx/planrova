package com.planrova.app

import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class AlarmService : Service() {
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var serviceWakeLock: PowerManager.WakeLock? = null
    private var alarmId: String? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var fallbackOverlayView: View? = null

    companion object {
        private const val CHANNEL_ID = "planrova_alarm_channel_v2"
        private const val NOTIFICATION_ID = 9999

        @Volatile
        var isRinging = false

        @Volatile
        var activeAlarmId: String? = null

        private var instanceRef: WeakReference<AlarmService>? = null

        fun hideFallbackOverlay() {
            instanceRef?.get()?.removeFallbackOverlayOnMainThread()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instanceRef = WeakReference(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val id = intent?.getStringExtra("alarm_id") ?: return START_NOT_STICKY
        if (isRinging && activeAlarmId == id) {
            AlarmPrefs.logEvent(this, "SERVICE_DEDUP", "Already ringing for id=$id")
            return START_STICKY
        }
        alarmId = id
        activeAlarmId = id
        isRinging = true

        AlarmPrefs.setActiveAlarm(this, id)
        acquireServiceWakeLock()
        AlarmScheduler.scheduleNextOccurrenceOfAlarm(this, id)
        createNotificationChannel()

        val fullScreenIntent = buildAlarmActivityIntent(id)
        val fullScreenOptions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ActivityOptions.makeBasic()
                .setPendingIntentCreatorBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
                .toBundle()
        } else {
            null
        }
        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            id.hashCode(),
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            fullScreenOptions
        )

        val dismissIntent = Intent(this, AlarmActionReceiver::class.java).apply {
            action = "com.planrova.app.ACTION_DISMISS"
            data = Uri.parse("planrova://dismiss/$id")
            putExtra("alarm_id", id)
        }
        val dismissPendingIntent = PendingIntent.getBroadcast(
            this,
            id.hashCode() + 1,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val snoozeIntent = Intent(this, AlarmActionReceiver::class.java).apply {
            action = "com.planrova.app.ACTION_SNOOZE"
            data = Uri.parse("planrova://snooze/$id")
            putExtra("alarm_id", id)
        }
        val snoozePendingIntent = PendingIntent.getBroadcast(
            this,
            id.hashCode() + 2,
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val alarmDetails = AlarmScheduler.getAlarmDetails(this, id)
        val alarmLabel = alarmDetails?.optString("label")?.takeIf { it.isNotEmpty() } ?: "Alarm"
        val alarmMission = alarmDetails?.optString("mission")?.takeIf { it.isNotEmpty() } ?: "none"
        val snoozeMinutes = alarmDetails?.optInt("snoozeTime")?.takeIf { it > 0 } ?: 5
        val ringtoneKey = alarmDetails?.optString("ringtone") ?: "default"

        val smallIconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
            .takeIf { it != 0 } ?: applicationContext.applicationInfo.icon

        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(smallIconRes)
            .setContentTitle(alarmLabel)
            .setContentText("Alarm is ringing! Tap to open.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .setContentIntent(fullScreenPendingIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Snooze", snoozePendingIntent)
            .addAction(0, "Dismiss", dismissPendingIntent)
            .build()

        var fgsSuccess = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
                fgsSuccess = true
            } catch (e: Exception) {
                AlarmPrefs.logEvent(this, "FGS_TYPE_RETRY", e.message ?: "unknown")
                try {
                    startForeground(NOTIFICATION_ID, notification)
                    fgsSuccess = true
                } catch (ex: Exception) {
                    AlarmPrefs.logEvent(this, "FGS_FAILED", ex.message ?: "unknown")
                }
            }
        } else {
            try {
                startForeground(NOTIFICATION_ID, notification)
                fgsSuccess = true
            } catch (e: Exception) {
                AlarmPrefs.logEvent(this, "FGS_FAILED", e.message ?: "unknown")
            }
        }

        if (!fgsSuccess) {
            stopSelf()
            return START_NOT_STICKY
        }

        AlarmPrefs.logEvent(this, "SERVICE_STARTED", "id=$id label=$alarmLabel mission=$alarmMission")

        launchAlarmActivity(fullScreenIntent)
        scheduleActivityWatchdog(id, alarmLabel, alarmMission, snoozeMinutes, fullScreenIntent, fullScreenPendingIntent)

        playAlarmSound(ringtoneKey)
        startVibration()

        return START_STICKY
    }

    private fun buildAlarmActivityIntent(id: String): Intent {
        return Intent(this, AlarmActivity::class.java).apply {
            data = Uri.parse("planrova://alarm/$id")
            putExtra("alarm_id", id)
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
        }
    }

    private fun launchAlarmActivity(intent: Intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val options = ActivityOptions.makeBasic()
                    .setPendingIntentCreatorBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    )
                    .toBundle()
                startActivity(intent, options)
            } else {
                startActivity(intent)
            }
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "SERVICE_ACT_BLOCKED", e.message ?: "unknown")
        }
    }

    private fun scheduleActivityWatchdog(
        id: String,
        label: String,
        mission: String,
        snoozeMinutes: Int,
        fullScreenIntent: Intent,
        fullScreenPendingIntent: PendingIntent
    ) {
        mainHandler.removeCallbacksAndMessages(null)

        // Retry at 500ms if pure native AlarmActivity hasn't resumed yet
        mainHandler.postDelayed({
            if (!isRinging || AlarmActivity.isActive) return@postDelayed
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    val sendOpts = ActivityOptions.makeBasic()
                        .setPendingIntentBackgroundActivityStartMode(
                            ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                        )
                        .toBundle()
                    fullScreenPendingIntent.send(this, 0, null, null, null, null, sendOpts)
                } else {
                    fullScreenPendingIntent.send()
                }
            } catch (e: Exception) {
                AlarmPrefs.logEvent(this, "PI_RETRY_FAILED", e.message ?: "unknown")
            }
            launchAlarmActivity(fullScreenIntent)
        }, 500L)

        // At 1200ms, show native full-screen TYPE_APPLICATION_OVERLAY if OEM/unlocked state blocked Activity
        mainHandler.postDelayed({
            if (!isRinging || AlarmActivity.isActive) return@postDelayed
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                showFallbackOverlay(id, label, mission, snoozeMinutes, fullScreenIntent)
            } else {
                AlarmPrefs.logEvent(this, "OVERLAY_DENIED", "AlarmActivity blocked and overlay not granted")
            }
        }, 1200L)
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun showFallbackOverlay(
        id: String,
        label: String,
        mission: String,
        snoozeMinutes: Int,
        fullScreenIntent: Intent
    ) {
        if (fallbackOverlayView != null) return
        val windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return

        val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        @Suppress("DEPRECATION")
        val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            layoutType,
            flags,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.CENTER
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0F1115"))
            setPadding(dp(28), dp(48), dp(28), dp(48))
        }

        val badgeView = TextView(this).apply {
            text = "⏰  ALARM RINGING"
            setTextColor(Color.parseColor("#E11D48"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.14f
            gravity = Gravity.CENTER
        }

        val timeView = TextView(this).apply {
            text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 60f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(8))
        }

        val labelView = TextView(this).apply {
            text = label.uppercase(Locale.getDefault())
            setTextColor(Color.parseColor("#C2A878"))
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }

        val subtitleView = TextView(this).apply {
            text = if (mission != "none") {
                "Wake-up mission active (${mission.uppercase(Locale.getDefault())}). Tap below to complete."
            } else {
                "Tap Dismiss to stop or Snooze to rest."
            }
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(36))
        }

        val primaryBtn = Button(this).apply {
            text = if (mission != "none") "Start Wake-Up Mission" else "Open Full Alarm"
            setTextColor(Color.parseColor("#0F1115"))
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#C2A878"))
                cornerRadius = dp(16).toFloat()
            }
            isAllCaps = false
            setPadding(dp(24), dp(16), dp(24), dp(16))
            setOnClickListener {
                launchAlarmActivity(fullScreenIntent)
                removeFallbackOverlayOnMainThread()
            }
        }
        val primaryParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(14) }

        val snoozeBtn = Button(this).apply {
            text = "Snooze ($snoozeMinutes min)"
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#171B22"))
                setStroke(dp(1), Color.parseColor("#2A303C"))
                cornerRadius = dp(16).toFloat()
            }
            isAllCaps = false
            setPadding(dp(24), dp(14), dp(24), dp(14))
            setOnClickListener {
                val snoozeIntent = Intent(this@AlarmService, AlarmActionReceiver::class.java).apply {
                    action = "com.planrova.app.ACTION_SNOOZE"
                    putExtra("alarm_id", id)
                }
                sendBroadcast(snoozeIntent)
            }
        }
        val snoozeParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(14) }

        container.addView(badgeView)
        container.addView(timeView)
        container.addView(labelView)
        container.addView(subtitleView)
        container.addView(primaryBtn, primaryParams)
        container.addView(snoozeBtn, snoozeParams)

        if (mission == "none") {
            val dismissBtn = Button(this).apply {
                text = "Dismiss Alarm"
                setTextColor(Color.WHITE)
                textSize = 15f
                typeface = Typeface.DEFAULT_BOLD
                background = GradientDrawable().apply {
                    setColor(Color.parseColor("#E11D48"))
                    cornerRadius = dp(16).toFloat()
                }
                isAllCaps = false
                setPadding(dp(24), dp(14), dp(24), dp(14))
                setOnClickListener {
                    AlarmPrefs.logEvent(this@AlarmService, "DISMISSED", "id=$id via=overlay")
                    AlarmPrefs.clearTestAlarm(this@AlarmService, id)
                    stopSelf()
                }
            }
            container.addView(
                dismissBtn,
                LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            )
        }

        try {
            windowManager.addView(container, params)
            fallbackOverlayView = container
            AlarmPrefs.logEvent(this, "OVERLAY_SHOWN", "id=$id")
        } catch (e: Exception) {
            AlarmPrefs.logEvent(this, "OVERLAY_FAILED", e.message ?: "unknown")
        }
    }

    private fun removeFallbackOverlayOnMainThread() {
        mainHandler.post {
            val view = fallbackOverlayView ?: return@post
            fallbackOverlayView = null
            try {
                val windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
                if (view.isAttachedToWindow) {
                    windowManager?.removeViewImmediate(view)
                } else {
                    windowManager?.removeView(view)
                }
            } catch (e: Exception) {
                Log.w("AlarmService", "Error removing fallback overlay view", e)
            }
        }
    }

    private fun acquireServiceWakeLock() {
        try {
            if (serviceWakeLock?.isHeld == true) return
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            serviceWakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Planrova:AlarmServiceWakeLock"
            ).apply {
                acquire(5 * 60_000L)
            }
        } catch (e: Exception) {
            Log.e("AlarmService", "Failed to acquire AlarmService wake lock", e)
        }
    }

    private fun releaseServiceWakeLock() {
        try {
            serviceWakeLock?.let { if (it.isHeld) it.release() }
        } catch (e: Exception) {
            // ignore
        }
        serviceWakeLock = null
    }

    private fun playAlarmSound(ringtoneKey: String) {
        stopAlarmSound()

        val uri = getRingtoneUri(ringtoneKey)
        mediaPlayer = MediaPlayer().apply {
            try {
                setDataSource(this@AlarmService, uri)
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                isLooping = true
                prepare()
                start()
                AlarmPrefs.logEvent(this@AlarmService, "SOUND_PLAYING", "uri=$uri")
            } catch (e: Exception) {
                AlarmPrefs.logEvent(this@AlarmService, "SOUND_FALLBACK", e.message ?: "unknown")
                try {
                    reset()
                    setDataSource(this@AlarmService, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    isLooping = true
                    prepare()
                    start()
                } catch (e2: Exception) {
                    AlarmPrefs.logEvent(this@AlarmService, "SOUND_FAILED", e2.message ?: "unknown")
                }
            }
        }
    }

    private fun getRingtoneUri(ringtoneKey: String): Uri {
        val resName = when (ringtoneKey.lowercase()) {
            "lofi" -> "lofi"
            "rain" -> "rain"
            "sitar" -> "sitar"
            "tapri" -> "tapri"
            else -> null
        }

        if (resName != null) {
            val resId = resources.getIdentifier(resName, "raw", packageName)
            if (resId != 0) {
                return Uri.parse("android.resource://$packageName/$resId")
            }
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    }

    private fun stopAlarmSound() {
        mediaPlayer?.let {
            try {
                if (it.isPlaying) it.stop()
            } catch (e: Exception) {
                // ignore
            }
            it.release()
        }
        mediaPlayer = null
    }

    private fun startVibration() {
        stopVibration()
        val vibratorService = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (e: Exception) {
            null
        }
        vibrator = vibratorService

        if (vibratorService != null && vibratorService.hasVibrator()) {
            val pattern = longArrayOf(0, 500, 500)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibratorService.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                vibratorService.vibrate(pattern, 0)
            }
        }
    }

    private fun stopVibration() {
        vibrator?.cancel()
        vibrator = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Planrova Alarm Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Full-screen wake-up alarm alerts for Planrova"
                enableLights(true)
                enableVibration(false)
                setSound(null, null)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                try {
                    setBypassDnd(true)
                } catch (e: Exception) {
                    // ignore if restricted
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setAllowBubbles(false)
                }
            }
            manager.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        mainHandler.removeCallbacksAndMessages(null)
        removeFallbackOverlayOnMainThread()
        stopAlarmSound()
        stopVibration()
        releaseServiceWakeLock()
        isRinging = false
        activeAlarmId = null
        AlarmPrefs.clearActiveAlarm(this)
        sendBroadcast(Intent("com.planrova.app.ACTION_DISMISS_UI").setPackage(packageName))
        AlarmPrefs.logEvent(this, "SERVICE_DESTROYED", "id=$alarmId")
        AlarmKeepAliveService.sync(this)
    }
}
